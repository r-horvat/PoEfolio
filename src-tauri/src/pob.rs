//! Path of Building 2 export codes: URL-safe base64 of zlib-compressed XML.
//! Codes are pasted by the user and may come from strangers, so they are treated as untrusted.

use std::{
    collections::{HashMap, HashSet},
    io::Read,
};

use base64::{
    Engine,
    alphabet::STANDARD,
    engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig},
};
use roxmltree::{Document, Node};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, Result};

const MAX_CODE_BYTES: usize = 2 * 1024 * 1024;
const MAX_XML_BYTES: u64 = 16 * 1024 * 1024;

const BASE64: GeneralPurpose = GeneralPurpose::new(
    &STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_padding_mode(DecodePaddingMode::Indifferent)
        .with_decode_allow_trailing_bits(true),
);

#[derive(Debug, Clone, PartialEq)]
pub struct PobBuild {
    pub class_name: String,
    pub ascendancy: Option<String>,
    pub level: u32,
    /// Every item that has to be bought, with a key that stays the same for a code. Loadouts share their items, but an
    /// item that one loadout uses in two slots is needed twice.
    pub items: Vec<(String, PobItem)>,
    /// At least one.
    pub loadouts: Vec<PobLoadout>,
    pub active_loadout: usize,
    /// Items stored in the code but not used by any loadout.
    pub unequipped: usize,
}

/// One of the setups of a build that PoB2 can switch between.
#[derive(Debug, Clone, PartialEq)]
pub struct PobLoadout {
    pub name: String,
    /// Equipped items and socketed jewels in slot order, as positions in the build's items.
    pub slots: Vec<(String, usize)>,
    /// Game IDs of the skill and support gems, by the group they are linked in.
    pub gem_groups: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Defence {
    Armour,
    Evasion,
    EnergyShield,
    RunicWard,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct PobItem {
    pub id: u32,
    pub rarity: String,
    /// First line after the rarity: the item name, or name and base in one for normal and magic items.
    pub name: String,
    /// Base type line, only written for rare and unique items.
    pub base: Option<String>,
    /// The game's ID of the base, only written when several bases share the name.
    pub base_id: Option<String>,
    pub item_level: Option<u32>,
    pub level_required: Option<u32>,
    pub quality: Option<u32>,
    /// Other lines of the header worth showing, such as "Limited to" and "1".
    pub facts: Vec<(String, String)>,
    /// Sockets for runes and the like.
    pub sockets: u32,
    /// What is in them is an item of its own, in a slot such as "Gloves Jewel Socket 1".
    pub jewel_sockets: u32,
    /// What is in the sockets for runes, in their order. `None` is an empty one.
    pub runes: Vec<Option<String>>,
    /// Internal IDs of its prefixes and suffixes, e.g. "FireResist8". Some items have none.
    pub affixes: Vec<String>,
    /// Final values as shown on the item: base, its own mods, runes and quality together.
    pub defences: Vec<(Defence, u32)>,
    pub corrupted: bool,
    pub twice_corrupted: bool,
    pub mirrored: bool,
    pub sanctified: bool,
    pub lines: Vec<ModLine>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ModLine {
    /// Text with roll ranges still in place, e.g. `+(31-35)% to Fire Resistance`.
    pub template: String,
    pub tags: Vec<String>,
    /// One of the first N lines, where N is the `Implicits:` count.
    pub in_implicit_block: bool,
}

pub fn import(code: &str) -> Result<PobBuild> {
    parse_xml(&decode(code)?)
}

pub fn decode(code: &str) -> Result<String> {
    let trimmed = code.trim();
    if trimmed.is_empty() {
        return Err(AppError::input("Paste a Path of Building 2 code first"));
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Err(AppError::input(
            "That is a link. Paste the export code itself (in Path of Building 2: Import/Export Build, Generate, Copy)",
        ));
    }
    if trimmed.len() > MAX_CODE_BYTES {
        return Err(AppError::input("The code is too long to be a build"));
    }
    let base64: String = trimmed
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '-' => '+',
            '_' => '/',
            c => c,
        })
        .collect();
    let not_a_code = || AppError::input("This is not a valid Path of Building 2 code");
    let bytes = BASE64.decode(base64).map_err(|_| not_a_code())?;

    let mut xml = Vec::new();
    flate2::read::ZlibDecoder::new(bytes.as_slice())
        .take(MAX_XML_BYTES + 1)
        .read_to_end(&mut xml)
        .map_err(|_| not_a_code())?;
    if xml.len() as u64 > MAX_XML_BYTES {
        return Err(AppError::input("The build data is too large"));
    }
    String::from_utf8(xml).map_err(|_| not_a_code())
}

pub fn parse_xml(xml: &str) -> Result<PobBuild> {
    // roxmltree refuses DTDs by default, which rules out entity tricks.
    let doc = Document::parse(xml).map_err(|_| AppError::input("The code does not contain a readable build"))?;
    let root = doc.root_element();
    match root.tag_name().name() {
        "PathOfBuilding2" => {}
        "PathOfBuilding" => {
            return Err(AppError::input(
                "This is a Path of Exile 1 build. Only Path of Building 2 codes work",
            ));
        }
        _ => return Err(AppError::input("The code does not contain a Path of Building 2 build")),
    }

    let build = child(root, "Build").ok_or_else(|| AppError::input("The build has no character data"))?;
    let items_node = child(root, "Items").ok_or_else(|| AppError::input("The build has no items"))?;

    let stored = StoredItems::read(items_node);
    let (sources, active_loadout) = loadouts(root, items_node);
    let mut items: Vec<(String, PobItem)> = Vec::new();
    let mut positions = HashMap::new();
    let mut used = HashSet::new();
    let mut loadouts: Vec<PobLoadout> = Vec::new();
    for source in sources {
        let mut copies: HashMap<u32, u32> = HashMap::new();
        let mut slots = Vec::new();
        for (slot, id) in source.slots() {
            let Some(item) = stored.get(id) else { continue };
            used.insert(id);
            let copy = copies.entry(item.id).or_default();
            *copy += 1;
            let position = *positions.entry((item.id, *copy)).or_insert_with(|| {
                items.push((format!("{}/{copy}", item.id), item.clone()));
                items.len() - 1
            });
            slots.push((slot, position));
        }
        loadouts.push(PobLoadout {
            gem_groups: gem_groups(root, source.skills),
            name: source.name,
            slots,
        });
    }
    if items.is_empty() {
        return Err(AppError::input("The build has no equipped items"));
    }
    let unequipped = stored.numbers.keys().filter(|id| !used.contains(id)).count();

    // Trees often differ only in their passives, which cost nothing.
    let same = |l: &PobLoadout| (&l.slots, &l.gem_groups) == (&loadouts[0].slots, &loadouts[0].gem_groups);
    let (loadouts, active_loadout) = if loadouts.iter().all(same) {
        (vec![loadouts.swap_remove(active_loadout)], 0)
    } else {
        (loadouts, active_loadout)
    };

    Ok(PobBuild {
        class_name: build.attribute("className").unwrap_or("Unknown class").to_owned(),
        ascendancy: build
            .attribute("ascendClassName")
            .filter(|a| !a.is_empty() && *a != "None")
            .map(str::to_owned),
        level: attr_u32(build, "level").unwrap_or(0),
        items,
        loadouts,
        active_loadout,
        unequipped,
    })
}

/// The items in a code by their number, which the slots refer to.
struct StoredItems {
    items: HashMap<u32, PobItem>,
    /// The number of the first item with the same text. The same item may have been pasted once per loadout.
    numbers: HashMap<u32, u32>,
}

impl StoredItems {
    fn read(items_node: Node) -> Self {
        let mut texts: HashMap<String, u32> = HashMap::new();
        let mut stored = Self {
            items: HashMap::new(),
            numbers: HashMap::new(),
        };
        for node in children(items_node, "Item") {
            let text = node
                .children()
                .filter(Node::is_text)
                .filter_map(|t| t.text())
                .flat_map(str::lines)
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            let Some(id) = attr_u32(node, "id") else { continue };
            let Some(item) = parse_item(id, &text) else { continue };
            let first = *texts.entry(text).or_insert(id);
            stored.numbers.entry(id).or_insert(first);
            stored.items.entry(id).or_insert(item);
        }
        stored
    }

    fn get(&self, id: u32) -> Option<&PobItem> {
        self.items.get(self.numbers.get(&id)?)
    }
}

/// Where the contents of a loadout are in the code.
struct Source<'a, 'i> {
    name: String,
    tree: Option<Node<'a, 'i>>,
    items: Option<Node<'a, 'i>>,
    /// All skill sets if there is no certain one.
    skills: Option<Node<'a, 'i>>,
}

impl Source<'_, '_> {
    /// The items of the set and the jewels of the tree, by their number.
    fn slots(&self) -> Vec<(String, u32)> {
        let items = self.items.iter().flat_map(|set| children(*set, "Slot"));
        let items = items.filter_map(|slot| Some((slot.attribute("name")?.to_owned(), attr_u32(slot, "itemId")?)));
        let sockets = self.tree.and_then(|tree| child(tree, "Sockets"));
        let jewels = sockets.iter().flat_map(|sockets| children(*sockets, "Socket"));
        let jewels = jewels.filter_map(|socket| {
            let node = socket.attribute("nodeId")?;
            Some((format!("Jewel {node}"), attr_u32(socket, "itemId")?))
        });
        items.chain(jewels).filter(|(_, id)| *id != 0).collect()
    }
}

/// All loadouts, at least one, and which of them is active. PoB2 does not store them: a loadout is a tree with the sets
/// of the same title, or with the same tag in the title, such as "{1}".
fn loadouts<'a, 'i>(root: Node<'a, 'i>, items_node: Node<'a, 'i>) -> (Vec<Source<'a, 'i>>, usize) {
    let sets = |parent: Option<Node<'a, 'i>>, name: &'static str| -> Vec<Node<'a, 'i>> {
        parent.map_or_else(Vec::new, |p| children(p, name).collect())
    };
    let tree = child(root, "Tree");
    let trees = sets(tree, "Spec");
    let item_sets = sets(Some(items_node), "ItemSet");
    let skill_sets = sets(child(root, "Skills"), "SkillSet");
    let config_sets = sets(child(root, "Config"), "ConfigSet");

    let active_tree = tree.and_then(|t| attr_u32(t, "activeSpec")).unwrap_or(1).max(1) as usize;
    let active_tree = trees.get(active_tree - 1).or(trees.first()).copied();
    let active_items = items_node.attribute("activeItemSet");
    let active_items = item_sets.iter().find(|s| s.attribute("id") == active_items);
    let active_items = active_items.or(item_sets.first()).copied();

    let mut sources = Vec::new();
    for tree in &trees {
        let title = title(*tree);
        let mut tags: Vec<Option<&str>> = tags(title).map(Some).collect();
        if tags.is_empty() {
            tags.push(None);
        }
        for tag in tags {
            let linked = |sets| linked(sets, title, tag);
            if let (Some(items), Some(skills), Some(_)) =
                (linked(&item_sets), linked(&skill_sets), linked(&config_sets))
            {
                sources.push(Source {
                    name: tag.map_or_else(
                        || title.to_owned(),
                        |tag| format!("{} {{{tag}}}", title.split('{').next().unwrap_or_default().trim()),
                    ),
                    tree: Some(*tree),
                    items,
                    skills,
                });
            }
        }
    }
    // Without loadouts, or when the active items are in none of them, every item set counts as one.
    if sources.len() < 2 || !sources.iter().any(|s| s.items == active_items) {
        sources = item_sets
            .iter()
            .map(|set| {
                let same_title = trees.iter().find(|t| title(**t) == title(*set)).copied();
                let is_active = Some(*set) == active_items;
                Source {
                    name: title(*set).to_owned(),
                    tree: same_title.filter(|_| !is_active).or(active_tree),
                    items: Some(*set),
                    skills: None,
                }
            })
            .collect();
    }
    if sources.is_empty() {
        sources.push(Source {
            name: "Default".to_owned(),
            tree: active_tree,
            items: None,
            skills: None,
        });
    }
    let active = sources
        .iter()
        .position(|s| (s.items, s.tree) == (active_items, active_tree))
        .or_else(|| sources.iter().position(|s| s.items == active_items))
        .unwrap_or(0);
    (sources, active)
}

/// The set that belongs to a tree, or nothing if there is none. A set without alternatives belongs to every tree, and so
/// does a missing one.
fn linked<'a, 'i>(sets: &[Node<'a, 'i>], tree_title: &str, tag: Option<&str>) -> Option<Option<Node<'a, 'i>>> {
    if sets.len() < 2 {
        return Some(sets.first().copied());
    }
    let found = match tag {
        Some(tag) => sets.iter().rev().find(|s| tags(title(**s)).any(|t| t == tag)),
        None => sets.iter().find(|s| title(**s) == tree_title),
    };
    found.map(|set| Some(*set))
}

fn title<'a>(set: Node<'a, '_>) -> &'a str {
    set.attribute("title").filter(|t| !t.is_empty()).unwrap_or("Default")
}

/// "1" and "2" for the title "Early {1,2}".
fn tags(title: &str) -> impl Iterator<Item = &str> {
    let inside = title.split_once('{').and_then(|(_, rest)| rest.split_once('}'));
    inside
        .map(|(inside, _)| inside)
        .filter(|inside| inside.chars().all(|c| c.is_ascii_alphanumeric() || c == ','))
        .unwrap_or_default()
        .split(',')
        .filter(|tag| !tag.is_empty())
}

/// The linked gems of one skill set, or of all of them with the active one first.
fn gem_groups(root: Node, set: Option<Node>) -> Vec<Vec<String>> {
    let skills = child(root, "Skills");
    let active_set = skills.and_then(|s| s.attribute("activeSkillSet"));
    let mut groups: Vec<Node> = set
        .or(skills)
        .iter()
        .flat_map(Node::descendants)
        .filter(|n| n.has_tag_name("Skill"))
        .collect();
    groups.sort_by_key(|group| group.parent().and_then(|set| set.attribute("id")) != active_set);
    groups
        .into_iter()
        .map(|group| {
            children(group, "Gem")
                .filter_map(|gem| gem.attribute("gemId"))
                .map(str::to_owned)
                .collect()
        })
        .collect()
}

fn child<'a, 'i>(node: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    node.children().find(|c| c.has_tag_name(name))
}

fn children<'a, 'i>(node: Node<'a, 'i>, name: &'static str) -> impl Iterator<Item = Node<'a, 'i>> {
    node.children().filter(move |c| c.has_tag_name(name))
}

fn attr_u32(node: Node, name: &str) -> Option<u32> {
    node.attribute(name)?.parse().ok()
}

/// Header keys PoB2 writes between the item name and its mods.
const HEADERS: &[&str] = &[
    "Base Type Id",
    "Unique ID",
    "Item Level",
    "LevelReq",
    "Limited to",
    "Crafted",
    "Prefix",
    "Suffix",
    "Quality",
    "Sockets",
    "Rune",
    "Armour",
    "Evasion",
    "Evasion Rating",
    "Energy Shield",
    "Ward",
    "Runic Ward",
    "Spirit",
    "Charm Slots",
    "Radius",
    "Catalyst",
    "CatalystQuality",
    "Variant",
    "Selected Variant",
    "Has Alt Variant",
    "Selected Alt Variant",
    "League",
    "Source",
    "Implicits",
    "Talisman Tier",
    "Item Class",
    "Note",
];

fn parse_item(id: u32, text: &str) -> Option<PobItem> {
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let rarity_at = lines.iter().position(|l| l.starts_with("Rarity: "))?;
    let mut item = PobItem {
        id,
        rarity: lines[rarity_at]["Rarity: ".len()..].trim().to_uppercase(),
        name: (*lines.get(rarity_at + 1)?).to_owned(),
        ..Default::default()
    };
    // Unique variants PoB2 tracks separately ("RELIC") trade like any other unique.
    if item.rarity == "RELIC" {
        item.rarity = "UNIQUE".into();
    }
    let mut at = rarity_at + 2;
    if matches!(item.rarity.as_str(), "RARE" | "UNIQUE") {
        item.base = lines.get(at).map(|l| (*l).to_owned());
        at += 1;
    }

    let mut selected_variant = None;
    let mut implicit_count = 0;
    while let Some((key, value)) = lines.get(at).and_then(|l| header(l)) {
        at += 1;
        match key {
            "Base Type Id" => item.base_id = Some(value.to_owned()),
            "Item Level" => item.item_level = value.parse().ok(),
            "LevelReq" => item.level_required = value.parse().ok().filter(|v| *v > 0),
            "Limited to" | "Radius" | "Spirit" | "Catalyst" => item.facts.push((key.to_owned(), value.to_owned())),
            // Belongs to the catalyst in the line before.
            "CatalystQuality" => {
                if let Some((_, catalyst)) = item.facts.last_mut().filter(|(key, _)| key == "Catalyst") {
                    *catalyst += &format!(" +{value}%");
                }
            }
            "Quality" => item.quality = value.trim_start_matches('+').trim_end_matches('%').parse().ok(),
            // Each kind has a line of its own.
            "Sockets" => {
                item.sockets += value.matches('S').count() as u32;
                item.jewel_sockets += value.matches('J').count() as u32;
            }
            "Prefix" | "Suffix" if value != "None" => item.affixes.push(split_tags(value).1),
            "Rune" => item.runes.push((value != "None").then(|| value.to_owned())),
            "Armour" | "Evasion" | "Evasion Rating" | "Energy Shield" | "Ward" | "Runic Ward" => {
                let kind = match key {
                    "Armour" => Defence::Armour,
                    "Energy Shield" => Defence::EnergyShield,
                    "Ward" | "Runic Ward" => Defence::RunicWard,
                    _ => Defence::Evasion,
                };
                if let Some(value) = value.parse().ok().filter(|v| *v > 0) {
                    item.defences.push((kind, value));
                }
            }
            "Selected Variant" => selected_variant = Some(value.to_owned()),
            "Implicits" => {
                implicit_count = value.parse().unwrap_or(0);
                break;
            }
            _ => {}
        }
    }

    for (index, line) in lines.iter().skip(at).enumerate() {
        match *line {
            "Corrupted" => item.corrupted = true,
            "Twice Corrupted" => {
                item.corrupted = true;
                item.twice_corrupted = true;
            }
            "Mirrored" => item.mirrored = true,
            "Sanctified" => item.sanctified = true,
            "Split" | "Unidentified" => {}
            line => {
                let (tags, template) = split_tags(line);
                let other_variant = tags
                    .iter()
                    .find_map(|t| t.strip_prefix("variant:"))
                    .is_some_and(|allowed| {
                        selected_variant
                            .as_deref()
                            .is_some_and(|s| !allowed.split(',').any(|v| v.trim() == s))
                    });
                if !template.is_empty() && !other_variant {
                    item.lines.push(ModLine {
                        template,
                        tags,
                        in_implicit_block: index < implicit_count,
                    });
                }
            }
        }
    }
    Some(item)
}

fn header(line: &str) -> Option<(&str, &str)> {
    let (key, value) = line.split_once(':')?;
    HEADERS.contains(&key).then_some((key, value.trim()))
}

/// Splits the leading `{tag}{range:0.5}` groups from the mod text.
fn split_tags(line: &str) -> (Vec<String>, String) {
    let mut tags = Vec::new();
    let mut rest = line;
    while let Some((tag, tail)) = rest.strip_prefix('{').and_then(|r| r.split_once('}')) {
        tags.push(tag.to_owned());
        rest = tail;
    }
    (tags, rest.trim().to_owned())
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::Write;

    pub fn encode(xml: &str) -> String {
        let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        z.write_all(xml.as_bytes()).unwrap();
        base64::engine::general_purpose::URL_SAFE.encode(z.finish().unwrap())
    }

    /// A made-up build that covers the format's special cases.
    pub const SAMPLE: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build className="Monk" ascendClassName="Invoker" level="91"/>
  <Items activeItemSet="2">
    <Item id="1">
      Rarity: RARE
Test Hold
Gold Ring
Item Level: 80
LevelReq: 60
Implicits: 1
{tags:drop}{range:1}(6-15)% increased Rarity of Items found
{tags:drop}{prefix}{fractured}{range:1}(16-19)% increased Rarity of Items found
{prefix}{range:0.5}+(120-139) to maximum Life
{suffix}{desecrated}{range:1}(15-18)% increased Rarity of Items found
      <ModRange id="1" range="1"/>
    </Item>
    <Item id="2">
      Rarity: UNIQUE
Coward&apos;s Legacy
Mail Belt
Quality: 0
Sockets: S S
Rune: Test Rune
Rune: None
Implicits: 1
{enchant}{range:0.2}(15-25)% increased maximum Energy Shield
You count as on Low Life
Twice Corrupted
    </Item>
    <Item id="3">
      Rarity: MAGIC
Thawing Charm of the Apprentice
Implicits: 0
{range:1}(15-17)% reduced Charges per use
    </Item>
    <ItemSet id="1"><Slot name="Belt" itemId="3"/></ItemSet>
    <ItemSet id="2">
      <Slot name="Ring 1" itemId="1"/><Slot name="Ring 2" itemId="0"/><Slot name="Belt" itemId="2"/>
    </ItemSet>
  </Items>
  <Tree activeSpec="1"><Spec><Sockets><Socket nodeId="5" itemId="0"/></Sockets></Spec></Tree>
</PathOfBuilding2>"#;

    #[test]
    fn reads_every_item_set() {
        let b = import(&encode(SAMPLE)).unwrap();
        assert_eq!(
            (b.class_name.as_str(), b.ascendancy.as_deref(), b.level),
            ("Monk", Some("Invoker"), 91)
        );
        assert_eq!(
            worn(&b),
            [
                ("Default", vec![("Belt", "3/1")]),
                ("Default", vec![("Ring 1", "1/1"), ("Belt", "2/1")]),
            ]
        );
        assert_eq!((b.active_loadout, b.unequipped), (1, 0));
    }

    /// The items of every loadout by their key.
    fn worn(build: &PobBuild) -> Vec<(&str, Vec<(&str, &str)>)> {
        let slots = build.loadouts.iter().map(|l| {
            let keys = l
                .slots
                .iter()
                .map(|(slot, at)| (slot.as_str(), build.items[*at].0.as_str()));
            (l.name.as_str(), keys.collect())
        });
        slots.collect()
    }

    /// Items 1 to 3, where 3 has the same text as 2, and whatever else a test needs.
    fn with_sets(sets: &str, rest: &str) -> PobBuild {
        let item = |id: u32, name: &str| format!("<Item id=\"{id}\">Rarity: UNIQUE\n{name}\nGold Ring</Item>");
        parse_xml(&format!(
            r#"<PathOfBuilding2><Build/><Items activeItemSet="2">{}{}{}{sets}</Items>{rest}</PathOfBuilding2>"#,
            item(1, "A"),
            item(2, "B"),
            item(3, "B"),
        ))
        .unwrap()
    }

    #[test]
    fn loadouts_share_their_items() {
        let b = with_sets(
            r#"<ItemSet id="1" title="Early"><Slot name="Ring 1" itemId="1"/><Slot name="Ring 2" itemId="1"/></ItemSet>
            <ItemSet id="2" title="Late"><Slot name="Ring 1" itemId="2"/><Slot name="Ring 2" itemId="1"/></ItemSet>
            <ItemSet id="3" title="Unused"><Slot name="Belt" itemId="1"/></ItemSet>"#,
            r#"<Tree activeSpec="2">
                <Spec title="Early"><Sockets><Socket nodeId="5" itemId="3"/></Sockets></Spec><Spec title="Late"/>
                <Spec title="No items"/>
            </Tree>
            <Skills activeSkillSet="2">
                <SkillSet id="1" title="Early"><Skill><Gem gemId="x"/></Skill></SkillSet>
                <SkillSet id="2" title="Late"><Skill><Gem gemId="y"/></Skill></SkillSet>
            </Skills>"#,
        );
        assert_eq!(
            worn(&b),
            [
                // The same ring twice has to be bought twice.
                ("Early", vec![("Ring 1", "1/1"), ("Ring 2", "1/2"), ("Jewel 5", "2/1")]),
                ("Late", vec![("Ring 1", "2/1"), ("Ring 2", "1/1")]),
            ]
        );
        assert_eq!((b.items.len(), b.active_loadout, b.unequipped), (3, 1, 0));
        assert_eq!(b.loadouts[0].gem_groups, [["x"]]);
        assert_eq!(b.loadouts[1].gem_groups, [["y"]]);
    }

    #[test]
    fn links_loadouts_by_tag() {
        let b = with_sets(
            r#"<ItemSet id="1" title="Cheap {a,b}"><Slot name="Belt" itemId="1"/></ItemSet>
            <ItemSet id="2" title="{c}"><Slot name="Belt" itemId="2"/></ItemSet>"#,
            r#"<Tree activeSpec="3"><Spec title="Levels {a}"/><Spec title="Maps {b,c}"/></Tree>"#,
        );
        assert_eq!(
            worn(&b),
            [
                ("Levels {a}", vec![("Belt", "1/1")]),
                ("Maps {b}", vec![("Belt", "1/1")]),
                ("Maps {c}", vec![("Belt", "2/1")]),
            ]
        );
        assert_eq!(b.active_loadout, 2);
    }

    #[test]
    fn shows_item_sets_that_belong_to_no_loadout() {
        let sets = r#"<ItemSet id="1" title="Early"><Slot name="Belt" itemId="1"/></ItemSet>
            <ItemSet id="2" title="Tests"><Slot name="Belt" itemId="2"/></ItemSet>
            <ItemSet id="3" title="Late"><Slot name="Belt" itemId="2"/></ItemSet>"#;
        let skills = r#"<Skills activeSkillSet="2"><SkillSet id="1"><Skill><Gem gemId="x"/></Skill></SkillSet>
            <SkillSet id="2"><Skill><Gem gemId="y"/></Skill></SkillSet></Skills>"#;
        let b = with_sets(
            sets,
            &format!(r#"<Tree activeSpec="1"><Spec title="Early"/><Spec title="Late"/></Tree>{skills}"#),
        );
        let names: Vec<_> = b.loadouts.iter().map(|l| l.name.as_str()).collect();
        assert_eq!((names, b.active_loadout), (vec!["Early", "Tests", "Late"], 1));
        // No skill set belongs to them for certain, so all count, the active one first.
        assert_eq!(b.loadouts[0].gem_groups, [["y"], ["x"]]);
    }

    #[test]
    fn trees_with_the_same_items_are_one_loadout() {
        let set = r#"<ItemSet id="2"><Slot name="Belt" itemId="1"/></ItemSet>"#;
        let tree = |jewel: u32| {
            format!(
                r#"<Tree activeSpec="2"><Spec title="Level 50"/><Spec title="Level 90">
                <Sockets><Socket nodeId="5" itemId="{jewel}"/></Sockets></Spec></Tree>"#
            )
        };
        let b = with_sets(set, &tree(0));
        assert_eq!(worn(&b), [("Level 90", vec![("Belt", "1/1")])]);
        assert_eq!((b.active_loadout, b.unequipped), (0, 2));
        let b = with_sets(set, &tree(2));
        assert_eq!((b.loadouts.len(), b.active_loadout), (2, 1));
    }

    #[test]
    fn reads_item_details() {
        let b = import(&encode(SAMPLE)).unwrap();
        let (_, belt) = b.items.iter().find(|(key, _)| key == "2/1").unwrap();
        assert_eq!(
            (belt.name.as_str(), belt.base.as_deref()),
            ("Coward's Legacy", Some("Mail Belt"))
        );
        assert_eq!(
            (belt.sockets, belt.runes.as_slice()),
            (2, [Some("Test Rune".to_owned()), None].as_slice())
        );
        assert!(belt.corrupted && belt.twice_corrupted);
        assert_eq!(belt.lines.len(), 2);
        assert!(belt.lines[0].in_implicit_block && !belt.lines[1].in_implicit_block);
        assert_eq!(belt.lines[0].tags, ["enchant", "range:0.2"]);
        assert_eq!(belt.lines[0].template, "(15-25)% increased maximum Energy Shield");
    }

    #[test]
    fn reads_on_after_the_id_of_the_base() {
        let item = parse_item(
            1,
            "Rarity: MAGIC\nX\nBase Type Id: Metadata/Items/A1\nItem Level: 25\nImplicits: 0\none\nCorrupted",
        )
        .unwrap();
        assert_eq!(
            (
                item.base_id.as_deref(),
                item.item_level,
                item.lines.len(),
                item.corrupted
            ),
            (Some("Metadata/Items/A1"), Some(25), 1, true)
        );
    }

    #[test]
    fn tells_jewel_sockets_from_rune_sockets() {
        let item = parse_item(
            1,
            "Rarity: RARE\nX\nY\nSockets: S S\nRune: A\nSockets: J\nImplicits: 0\none",
        )
        .unwrap();
        assert_eq!((item.sockets, item.jewel_sockets, item.runes.len()), (2, 1, 1));
    }

    #[test]
    fn keeps_only_the_selected_variant() {
        let item = parse_item(1, "Rarity: UNIQUE\nX\nY\nVariant: A\nVariant: B\nSelected Variant: 2\nImplicits: 0\n{variant:1}one\n{variant:2}two\nboth").unwrap();
        assert_eq!(
            item.lines.iter().map(|l| l.template.as_str()).collect::<Vec<_>>(),
            ["two", "both"]
        );
    }

    #[test]
    fn rejects_bad_input() {
        for bad in ["", "   ", "https://pobb.in/abc", "not base64 !!", "aGVsbG8="] {
            assert!(decode(bad).is_err(), "{bad:?}");
        }
        assert!(
            import(&encode("<PathOfBuilding/>"))
                .unwrap_err()
                .message
                .contains("Path of Exile 1")
        );
        let dtd = r#"<!DOCTYPE x [<!ENTITY a "b">]><PathOfBuilding2><Build/><Items/></PathOfBuilding2>"#;
        assert!(import(&encode(dtd)).is_err());
    }

    #[test]
    fn caps_inflated_size() {
        let bomb = encode(&" ".repeat(MAX_XML_BYTES as usize + 10));
        assert!(bomb.len() < 100_000);
        assert!(decode(&bomb).unwrap_err().message.contains("too large"));
    }
}
