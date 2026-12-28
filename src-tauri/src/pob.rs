//! Path of Building 2 export codes: URL-safe base64 of zlib-compressed XML.
//! Codes are pasted by the user and may come from strangers, so they are treated as untrusted.

use std::io::Read;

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
    /// Equipped items and socketed jewels, in slot order.
    pub equipped: Vec<(String, PobItem)>,
    /// Items stored in the code but not used by the active set.
    pub unequipped: usize,
    /// Game IDs of the skill and support gems in all skill sets, by the group they are linked in.
    /// The active skill set comes first.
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
    pub sockets: u32,
    /// What is in the sockets, in their order. `None` is an empty one.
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

    let items: Vec<PobItem> = children(items_node, "Item")
        .filter_map(|n| {
            let id = attr_u32(n, "id")?;
            let text: String = n
                .children()
                .filter(Node::is_text)
                .filter_map(|t| t.text())
                .collect::<Vec<_>>()
                .join("\n");
            parse_item(id, &text)
        })
        .collect();

    let mut slots: Vec<(String, u32)> = Vec::new();
    let active_set = items_node.attribute("activeItemSet");
    let item_set = children(items_node, "ItemSet")
        .find(|s| s.attribute("id") == active_set)
        .or_else(|| child(items_node, "ItemSet"));
    if let Some(set) = item_set {
        for slot in children(set, "Slot") {
            if let (Some(name), Some(id)) = (slot.attribute("name"), attr_u32(slot, "itemId")) {
                slots.push((name.to_owned(), id));
            }
        }
    }
    if let Some(tree) = child(root, "Tree") {
        let active = attr_u32(tree, "activeSpec").unwrap_or(1).max(1) as usize;
        let spec = children(tree, "Spec").nth(active - 1).or_else(|| child(tree, "Spec"));
        if let Some(sockets) = spec.and_then(|s| child(s, "Sockets")) {
            for socket in children(sockets, "Socket") {
                if let (Some(node), Some(id)) = (socket.attribute("nodeId"), attr_u32(socket, "itemId")) {
                    slots.push((format!("Jewel {node}"), id));
                }
            }
        }
    }

    let equipped: Vec<(String, PobItem)> = slots
        .into_iter()
        .filter(|(_, id)| *id != 0)
        .filter_map(|(slot, id)| items.iter().find(|i| i.id == id).map(|i| (slot, i.clone())))
        .collect();
    if equipped.is_empty() {
        return Err(AppError::input("The build has no equipped items"));
    }
    let unequipped = items
        .iter()
        .filter(|i| !equipped.iter().any(|(_, e)| e.id == i.id))
        .count();

    let skills = child(root, "Skills");
    let active_set = skills.and_then(|s| s.attribute("activeSkillSet"));
    let mut groups: Vec<Node> = skills
        .iter()
        .flat_map(Node::descendants)
        .filter(|n| n.has_tag_name("Skill"))
        .collect();
    groups.sort_by_key(|group| group.parent().and_then(|set| set.attribute("id")) != active_set);
    let gem_groups = groups
        .into_iter()
        .map(|group| {
            children(group, "Gem")
                .filter_map(|gem| gem.attribute("gemId"))
                .map(str::to_owned)
                .collect()
        })
        .collect();

    Ok(PobBuild {
        class_name: build.attribute("className").unwrap_or("Unknown class").to_owned(),
        ascendancy: build
            .attribute("ascendClassName")
            .filter(|a| !a.is_empty() && *a != "None")
            .map(str::to_owned),
        level: attr_u32(build, "level").unwrap_or(0),
        equipped,
        unequipped,
        gem_groups,
    })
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
            "Sockets" => item.sockets = value.chars().filter(|c| c.is_ascii_alphabetic()).count() as u32,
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
    fn imports_active_item_set() {
        let b = import(&encode(SAMPLE)).unwrap();
        assert_eq!(
            (b.class_name.as_str(), b.ascendancy.as_deref(), b.level),
            ("Monk", Some("Invoker"), 91)
        );
        assert_eq!(
            b.equipped.iter().map(|(s, i)| (s.as_str(), i.id)).collect::<Vec<_>>(),
            [("Ring 1", 1), ("Belt", 2)]
        );
        assert_eq!(b.unequipped, 1);
    }

    #[test]
    fn reads_item_details() {
        let b = import(&encode(SAMPLE)).unwrap();
        let belt = &b.equipped[1].1;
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
