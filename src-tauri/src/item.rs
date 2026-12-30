//! Turns imported items into what the UI shows and the trade site can search for.

use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

use crate::{
    data::{GameData, Gem, ItemContext, Skill, SocketableDetails, StatMatch},
    pob::{Defence, ModLine, PobBuild, PobItem},
    tiers::{self, ItemAffixes, Tier},
    tooltip::Tooltip,
    unique_mods::can_differ,
    weapon::{self, WeaponStat},
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    pub class_name: String,
    pub ascendancy: Option<String>,
    pub level: u32,
    /// Everything that has to be bought, once for all loadouts together.
    pub items: Vec<Item>,
    /// At least one.
    pub loadouts: Vec<Loadout>,
    pub active_loadout: usize,
    pub unequipped: usize,
    pub lineage_gems: Vec<LineageGem>,
}

#[derive(Debug, Serialize)]
pub struct Loadout {
    pub name: String,
    /// Slot names with positions in the build's items.
    pub slots: Vec<(String, usize)>,
    pub gems: Vec<GemUse>,
}

/// A lineage gem in one loadout.
#[derive(Debug, PartialEq, Serialize)]
pub struct GemUse {
    /// Position in the build's lineage gems.
    pub gem: usize,
    /// How often the loadout uses it.
    pub count: u32,
    /// The skill it is linked to, in the active skill set if it is used there.
    pub supports: Option<Skill>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LineageGem {
    /// The game's ID, which the currency feed uses too.
    pub id: String,
    #[serde(flatten)]
    pub gem: Gem,
    /// The most copies that any loadout needs. Going from one loadout to the next, the gems are kept.
    pub count: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// Tells it apart from the other items of the same code.
    pub key: String,
    pub rarity: String,
    pub name: String,
    pub base: Option<String>,
    pub category: Option<String>,
    pub trade_category: Option<&'static str>,
    pub icon: Option<String>,
    /// Inventory cells, width and height.
    pub size: Option<[u8; 2]>,
    pub item_level: Option<u32>,
    pub quality: Option<u32>,
    /// Sockets for runes and the like.
    pub sockets: u32,
    pub jewel_sockets: u32,
    /// One entry per socket, `None` for empty ones.
    pub runes: Vec<Option<Socketable>>,
    pub corrupted: bool,
    pub twice_corrupted: bool,
    pub fractured: bool,
    pub desecrated: bool,
    /// Set for magic and rare armour only.
    pub defences: Vec<ItemDefence>,
    /// Set for weapons that can attack.
    pub weapon_stats: Vec<WeaponStat>,
    /// Set for magic and rare items only.
    pub pseudo: Vec<PseudoTotal>,
    pub mirrored: bool,
    pub sanctified: bool,
    pub mods: Vec<ItemMod>,
    pub tooltip: Tooltip,
}

/// A rune, soul core or similar in a socket.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Socketable {
    pub name: String,
    pub icon: Option<String>,
    /// Unknown for those that are newer than the bundled data.
    pub details: Option<SocketableDetails>,
}

/// A defence of the whole item, for searching by the total instead of by the mods behind it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemDefence {
    pub kind: Defence,
    /// The value the trade site compares, which assumes full quality.
    pub value: u32,
    /// Starting value for the search range.
    pub min: f64,
}

/// A sum the trade site can search for, whichever mods it is made of.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PseudoTotal {
    pub trade_id: &'static str,
    pub text: String,
    /// Sum of the item's affixes and implicits, without runes and corruption enchantments.
    pub value: f64,
    /// Starting value for the search range.
    pub min: f64,
    /// Positions of the item's mods that it adds up.
    pub mods: Vec<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ModKind {
    Explicit,
    Fractured,
    Desecrated,
    Crafted,
    Implicit,
    Skill,
    Corruption,
    Anointment,
    Rune,
}

impl ModKind {
    pub fn of(line: &ModLine) -> Self {
        let has = |tag: &str| line.tags.iter().any(|t| t == tag);
        if has("rune") {
            Self::Rune
        } else if has("enchant") {
            // Both use the same tag; anointments are the only ones that allocate passives.
            if line.template.starts_with("Allocates ") {
                Self::Anointment
            } else {
                Self::Corruption
            }
        } else if line.template.starts_with("Grants Skill:") {
            Self::Skill
        } else if line.in_implicit_block {
            Self::Implicit
        } else if has("fractured") {
            Self::Fractured
        } else if has("desecrated") {
            Self::Desecrated
        } else if has("crafted") {
            Self::Crafted
        } else {
            Self::Explicit
        }
    }

    /// Prefix of the trade site's stat IDs.
    ///
    /// The site's `explicit` stats include fractured, desecrated and crafted mods and add them up (tested 2026-12-26),
    /// so searching by them finds every comparable item, not only those with the same mix of sources.
    fn trade_type(self) -> &'static str {
        match self {
            Self::Explicit | Self::Fractured | Self::Desecrated | Self::Crafted => "explicit",
            Self::Implicit => "implicit",
            Self::Skill => "skill",
            Self::Corruption | Self::Anointment => "enchant",
            Self::Rune => "rune",
        }
    }

    pub fn is_affix(self) -> bool {
        matches!(
            self,
            Self::Explicit | Self::Fractured | Self::Desecrated | Self::Crafted
        )
    }
}

/// Lines that are searched as one can come from different mods.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineDetails {
    pub kind: ModKind,
    /// 1 is the best. Only prefixes and suffixes have tiers, and not those of jewels.
    pub tier: Option<u32>,
    /// What the numbers can roll, e.g. "20-30".
    pub roll: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemMod {
    /// Usually one line. More when the game splits a mod, or when lines share one stat.
    pub lines: Vec<String>,
    /// Same order as the lines.
    pub details: Vec<LineDetails>,
    pub kind: ModKind,
    /// `None` means the trade site cannot search for it.
    pub trade_id: Option<String>,
    pub value: Option<f64>,
    /// Starting values for the search range.
    pub min: Option<f64>,
    pub max: Option<f64>,
    /// The trade site stores this stat with the opposite sign.
    pub inverted: bool,
    /// The mod is already part of the item's defences.
    pub in_defences: bool,
    /// The mod is already part of the item's weapon stats.
    pub in_weapon_stats: bool,
    /// Whether the mod starts out checked in the search.
    pub selected: bool,
    #[serde(skip)]
    lower_is_better: bool,
    /// The value is an ID, so nearby values mean something else.
    #[serde(skip)]
    is_id: bool,
    /// The worst value that the tiers of its lines allow. `None` when no line has a tier.
    #[serde(skip)]
    tier_limit: Option<f64>,
}

/// How far below the item's own roll a search starts, so near-identical items count too.
const ROLL_SLACK: f64 = 0.1;

/// Starting minimum for a value of the whole item.
pub fn slightly_below(value: f64, decimals: i32) -> f64 {
    round(value * (1.0 - ROLL_SLACK), decimals)
}

pub fn prepare(build: PobBuild, data: &GameData) -> Build {
    let mut lineage_gems = Vec::new();
    let loadouts = build
        .loadouts
        .into_iter()
        .map(|loadout| Loadout {
            gems: gem_uses(&loadout.gem_groups, &mut lineage_gems, data),
            name: loadout.name,
            slots: loadout.slots,
        })
        .collect();
    Build {
        class_name: build.class_name,
        ascendancy: build.ascendancy,
        level: build.level,
        unequipped: build.unequipped,
        loadouts,
        active_loadout: build.active_loadout,
        lineage_gems,
        items: build
            .items
            .into_iter()
            .map(|(key, item)| prepare_item(key, item, data))
            .collect(),
    }
}

/// The lineage gems of one loadout. Those that no earlier loadout used are added to `known`.
fn gem_uses(groups: &[Vec<String>], known: &mut Vec<LineageGem>, data: &GameData) -> Vec<GemUse> {
    let mut uses: Vec<GemUse> = Vec::new();
    for group in groups {
        for id in group {
            let Some(gem) = data.lineage_gem(id) else { continue };
            let gem = known.iter().position(|g| g.id == *id).unwrap_or_else(|| {
                known.push(LineageGem {
                    id: id.clone(),
                    gem: gem.clone(),
                    count: 0,
                });
                known.len() - 1
            });
            let at = uses.iter().position(|u| u.gem == gem).unwrap_or_else(|| {
                uses.push(GemUse {
                    gem,
                    count: 0,
                    supports: None,
                });
                uses.len() - 1
            });
            uses[at].count += 1;
            if uses[at].supports.is_none() {
                // A group starts with its skill gem.
                uses[at].supports = group.iter().find_map(|id| data.skill(id)).cloned();
            }
        }
    }
    for used in &uses {
        known[used.gem].count = known[used.gem].count.max(used.count);
    }
    uses
}

fn prepare_item(key: String, item: PobItem, data: &GameData) -> Item {
    let base = item
        .base
        .clone()
        .or_else(|| data.base_in_name(&item.name).map(str::to_owned));
    let category = base.as_deref().and_then(|b| data.base_category(b)).map(str::to_owned);
    let unique = item.rarity == "UNIQUE";
    let context = ItemContext {
        category: category.as_deref(),
        rarity: &item.rarity,
        name: &item.name,
        corrupted: item.corrupted,
    };
    let has_tiers = matches!(item.rarity.as_str(), "MAGIC" | "RARE") && category.as_deref() != Some("Jewel");
    let affixes = has_tiers.then(|| ItemAffixes {
        named: &item.affixes,
        tags: data.base_tags(base.as_deref().unwrap_or(&item.name)),
    });
    let mut mods = build_mods(&item.lines, context, affixes, data);
    let trade_category = trade_category(category.as_deref());
    let defences = item_defences(&item, trade_category);
    if !defences.is_empty() {
        for m in mods
            .iter_mut()
            .filter(|m| m.kind.is_affix() && raises_defences(&m.lines))
        {
            m.in_defences = true;
            m.selected = false;
        }
    }
    let weapon_stats = data
        .base_weapon(base.as_deref().unwrap_or(&item.name))
        .map_or_else(Vec::new, |base| {
            weapon::stats(base, searched_quality(&item), !unique, &mut mods)
        });
    let pseudo = if matches!(item.rarity.as_str(), "MAGIC" | "RARE") {
        take_pseudo_totals(&mut mods)
    } else {
        Vec::new()
    };
    // Not from the finished mods: one that is added up from several sources no longer names them.
    let has = |kind| item.lines.iter().any(|l| ModKind::of(l) == kind);
    Item {
        tooltip: Tooltip::new(&item, base.as_deref(), context, affixes, data),
        icon: data
            .icon(
                unique.then_some(item.name.as_str()),
                base.as_deref().unwrap_or(&item.name),
                item.base_id.as_deref(),
            )
            .map(str::to_owned),
        size: data.base_size(base.as_deref().unwrap_or(&item.name)),
        trade_category,
        defences,
        weapon_stats,
        pseudo,
        key,
        rarity: item.rarity,
        name: item.name,
        base,
        category,
        item_level: item.item_level,
        quality: item.quality,
        sockets: item.sockets,
        jewel_sockets: item.jewel_sockets,
        runes: socketables(item.runes, item.sockets, data),
        corrupted: item.corrupted,
        twice_corrupted: item.twice_corrupted,
        fractured: has(ModKind::Fractured),
        desecrated: has(ModKind::Desecrated),
        mirrored: item.mirrored,
        sanctified: item.sanctified,
        mods,
    }
}

fn socketables(runes: Vec<Option<String>>, sockets: u32, data: &GameData) -> Vec<Option<Socketable>> {
    // Not every empty socket is listed.
    let empty = (sockets as usize).saturating_sub(runes.len());
    runes
        .into_iter()
        .map(|rune| {
            rune.map(|name| {
                let known = data.socketable(&name);
                Socketable {
                    icon: known.map(|s| s.icon.clone()),
                    details: known.map(|s| s.details.clone()),
                    name,
                }
            })
        })
        .chain(std::iter::repeat_n(None, empty))
        .collect()
}

/// Quality an item can be brought to with common currency.
const FULL_QUALITY: u32 = 20;

/// The quality the trade site assumes when it compares totals: at least full, unless the item cannot be changed any more.
fn searched_quality(item: &PobItem) -> u32 {
    let quality = item.quality.unwrap_or(0);
    if item.corrupted || item.mirrored || item.sanctified {
        quality
    } else {
        quality.max(FULL_QUALITY)
    }
}

/// Only for magic and rare armour: uniques are found by name, and normal items have no mods to replace.
fn item_defences(item: &PobItem, trade_category: Option<&str>) -> Vec<ItemDefence> {
    let is_armour = trade_category.is_some_and(|c| c.starts_with("armour.") && c != "armour.quiver");
    if !is_armour || !matches!(item.rarity.as_str(), "MAGIC" | "RARE") {
        return Vec::new();
    }
    let scale = f64::from(100 + searched_quality(item)) / f64::from(100 + item.quality.unwrap_or(0));
    item.defences
        .iter()
        .map(|&(kind, value)| {
            let value = round(f64::from(value) * scale, 0);
            ItemDefence {
                kind,
                value: value as u32,
                min: slightly_below(value, 0),
            }
        })
        .collect()
}

/// Flat and increased defences of the item itself. "Maximum" with a percentage is about the character instead.
static RAISES_DEFENCES: LazyLock<Regex> = LazyLock::new(|| {
    let increased = "(Armour|Evasion( Rating)?|Energy Shield|Runic Ward)";
    let flat = "(Armour|Evasion Rating|maximum Energy Shield|maximum Runic Ward)";
    Regex::new(&format!(
        r"^[+-]?[\d.]+(% (increased|reduced) {increased}((, | and ){increased})*| to {flat}((, | and ){flat})*)$"
    ))
    .expect("valid pattern")
});

fn raises_defences(lines: &[String]) -> bool {
    lines.iter().all(|l| RAISES_DEFENCES.is_match(l))
}

#[derive(Clone, Copy, PartialEq)]
enum Pseudo {
    Attributes,
    ElementalResistance,
    ChaosResistance,
}

/// `+12% to Fire and Chaos Resistances` or `+12 to Strength`, split into percent sign and targets.
static PSEUDO_PART: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[+-]?[\d.]+(%?) to (.+?)( Resistances?)?$").expect("valid pattern"));

/// Which totals a mod counts toward, once per attribute or resistance it gives. Empty for all other mods.
fn pseudo_parts(line: &str) -> Vec<Pseudo> {
    let Some(m) = PSEUDO_PART.captures(line) else {
        return Vec::new();
    };
    let resistance = m.get(3).is_some();
    if resistance == m[1].is_empty() {
        return Vec::new();
    }
    let parts: Option<Vec<_>> = m[2]
        .split(" and ")
        .map(|target| match (resistance, target) {
            (true, "all Elemental") => Some(vec![Pseudo::ElementalResistance; 3]),
            (true, "Fire" | "Cold" | "Lightning") => Some(vec![Pseudo::ElementalResistance]),
            (true, "Chaos") => Some(vec![Pseudo::ChaosResistance]),
            (false, "all Attributes") => Some(vec![Pseudo::Attributes; 3]),
            (false, "Strength" | "Dexterity" | "Intelligence") => Some(vec![Pseudo::Attributes]),
            _ => None,
        })
        .collect();
    parts.unwrap_or_default().concat()
}

/// Adds up attributes and resistances, and unchecks the mods behind each total.
/// The site counts implicits too, but they are the same on every copy of a base, so they need an affix next to them.
fn take_pseudo_totals(mods: &mut [ItemMod]) -> Vec<PseudoTotal> {
    // Lines of one mod share a stat, so the first one speaks for all.
    let parts: Vec<Vec<Pseudo>> = mods
        .iter()
        .map(|m| {
            if m.kind.is_affix() || m.kind == ModKind::Implicit {
                pseudo_parts(&m.lines[0])
            } else {
                Vec::new()
            }
        })
        .collect();
    let mut totals = Vec::new();
    for (pseudo, trade_id, unit, name) in [
        (
            Pseudo::Attributes,
            "pseudo.pseudo_total_attributes",
            "",
            "total to Attributes",
        ),
        (
            Pseudo::ElementalResistance,
            "pseudo.pseudo_total_elemental_resistance",
            "%",
            "total Elemental Resistance",
        ),
        (
            Pseudo::ChaosResistance,
            "pseudo.pseudo_total_chaos_resistance",
            "%",
            "total to Chaos Resistance",
        ),
    ] {
        let count = |parts: &[Pseudo]| parts.iter().filter(|p| **p == pseudo).count();
        let value: f64 = mods
            .iter()
            .zip(&parts)
            .map(|(m, p)| m.value.unwrap_or(0.0) * count(p) as f64)
            .sum();
        let has_affix = mods.iter().zip(&parts).any(|(m, p)| m.kind.is_affix() && count(p) > 0);
        if !has_affix || value <= 0.0 {
            continue;
        }
        // Like for single mods, the search must not reach down to lower tiers.
        let limit: f64 = mods
            .iter()
            .zip(&parts)
            .filter_map(|(m, p)| {
                let limit = m.tier_limit.or(m.value.map(|v| v * (1.0 - ROLL_SLACK)))?;
                Some(limit * count(p) as f64)
            })
            .sum();
        let used: Vec<usize> = (0..mods.len()).filter(|&i| count(&parts[i]) > 0).collect();
        for &i in &used {
            mods[i].selected = false;
        }
        totals.push(PseudoTotal {
            trade_id,
            text: format!("+{value}{unit} {name}"),
            value,
            min: round(limit, 0).max(slightly_below(value, 0)),
            mods: used,
        });
    }
    totals
}

pub fn line_tier(line: &ModLine, text: &RolledText, affixes: Option<ItemAffixes>) -> Option<Tier> {
    let suffix = line.tags.iter().any(|t| t == "suffix");
    affixes
        .filter(|_| ModKind::of(line).is_affix())
        .and_then(|item| tiers::find(text, suffix, item))
}

/// Lowest and highest value of every number in the line, as far as known.
pub fn line_ranges(text: &RolledText, tier: Option<&Tier>) -> Vec<(f64, f64)> {
    let own: Vec<_> = text.numbers.iter().map(Number::range).collect();
    match tier {
        // Lines with two rolls come without their ranges.
        Some(tier) if own.iter().all(|(low, high)| low == high) => tier.rolls.clone(),
        _ => own,
    }
}

/// Also returns what every number in the line can be within its tier.
fn line_details(
    line: &ModLine,
    text: &RolledText,
    affixes: Option<ItemAffixes>,
) -> (LineDetails, Option<Vec<(f64, f64)>>) {
    let kind = ModKind::of(line);
    let tier = line_tier(line, text, affixes);
    let rolls: Vec<String> = line_ranges(text, tier.as_ref())
        .iter()
        .filter(|(low, high)| low != high)
        .map(|(low, high)| {
            if *low < 0.0 {
                format!("{low} to {high}")
            } else {
                format!("{low}-{high}")
            }
        })
        .collect();
    let details = LineDetails {
        kind,
        tier: tier.as_ref().map(|t| t.tier),
        roll: (!rolls.is_empty()).then(|| rolls.join(", ")),
    };
    (details, tier.map(|t| t.rolls))
}

fn build_mods(lines: &[ModLine], item: ItemContext, affixes: Option<ItemAffixes>, data: &GameData) -> Vec<ItemMod> {
    let mut mods: Vec<ItemMod> = Vec::new();
    let mut at = 0;
    while at < lines.len() {
        let line = &lines[at];
        let kind = ModKind::of(line);
        let (text, mut found) = read_line(line, item, data);
        let mut texts = vec![text];
        // A few mods are written over two lines, e.g. From Nothing.
        if found.is_none()
            && let Some(next) = lines.get(at + 1).filter(|n| ModKind::of(n) == kind)
        {
            let joined = RolledText::new(&format!("{} {}", line.template, next.template), &line.tags);
            found = find(&joined, kind, item, data);
            if found.is_some() {
                texts.push(RolledText::new(&next.template, &next.tags));
            }
        }
        let (details, rolls): (Vec<LineDetails>, Vec<_>) = texts
            .iter()
            .zip(&lines[at..])
            .map(|(text, line)| line_details(line, text, affixes))
            .unzip();
        let rolls: Option<Vec<_>> = rolls.into_iter().collect();
        let tier_limit = found
            .as_ref()
            .zip(rolls)
            .and_then(|(found, rolls)| found.tier_limit(&rolls.concat()));
        at += texts.len();
        let shown: Vec<String> = texts.iter().map(RolledText::display).collect();
        // The standard mods say nothing about what corruption or an anointment added.
        let added = matches!(kind, ModKind::Corruption | ModKind::Anointment);
        let is_id = found.as_ref().is_some_and(|f| f.stat.id_of.is_some());
        let varies =
            |text: &RolledText| is_id || text.varies() || (!added && can_differ(item.name, text, item.corrupted));

        let selected = found.is_some()
            && if item.rarity == "UNIQUE" {
                // Uniques are found by name. A filter is only worth it for what can be better or worse on another copy.
                kind != ModKind::Rune && texts.iter().any(varies)
            } else {
                kind.is_affix()
            };
        // The site adds up equal stats, so the search has to as well.
        if let Some(Found { stat, value, .. }) = &found
            && !is_id
            && let Some(value) = *value
            && let Some(existing) = mods
                .iter_mut()
                .find(|m| m.trade_id.as_ref() == Some(&stat.trade_id) && m.value.is_some())
            && let Some(sum) = existing.value
        {
            existing.lines.extend(shown);
            existing.details.extend(details);
            existing.value = Some(sum + value);
            if existing.tier_limit.is_some() || tier_limit.is_some() {
                let limit = |tier: Option<f64>, value| tier.unwrap_or(with_slack(value, stat.lower_is_better));
                existing.tier_limit = Some(limit(existing.tier_limit, sum) + limit(tier_limit, value));
            }
            existing.selected |= selected;
            if existing.kind != kind {
                existing.kind = ModKind::Explicit;
            }
            continue;
        }

        let (stat, value) = found.map_or((None, None), |f| (Some(f.stat), f.value));
        mods.push(ItemMod {
            lines: shown,
            details,
            kind,
            value,
            min: None,
            max: None,
            inverted: stat.as_ref().is_some_and(|s| s.inverted),
            lower_is_better: stat.as_ref().is_some_and(|s| s.lower_is_better),
            trade_id: stat.map(|s| s.trade_id),
            is_id,
            tier_limit,
            in_defences: false,
            in_weapon_stats: false,
            selected,
        });
    }
    for m in &mut mods {
        if m.is_id {
            (m.min, m.max) = (m.value, m.value);
        } else if let Some(value) = m.value {
            // Corruption can push a roll out of its tier. The item itself must still be found.
            let within = |limit: f64| {
                if m.lower_is_better {
                    limit.max(value)
                } else {
                    limit.min(value)
                }
            };
            // As many as the value has. With fewer, 0.17 would start at 0.2 and miss the item itself.
            let decimals = (0..2).find(|&d| round(value, d) == value).unwrap_or(2);
            let start = round(with_slack(value, m.lower_is_better), decimals);
            // Beyond the tier, the search would be for worse mods.
            let limit = m.tier_limit.map_or(start, |limit| round(within(limit), 2));
            if m.lower_is_better {
                m.max = Some(start.min(limit));
            } else {
                m.min = Some(start.max(limit));
            }
        }
    }
    mods
}

/// A slightly worse value.
fn with_slack(value: f64, lower_is_better: bool) -> f64 {
    let slack = value.abs() * ROLL_SLACK;
    if lower_is_better { value + slack } else { value - slack }
}

pub struct Found {
    stat: StatMatch,
    /// Positions of the numbers that make up the value.
    rolled: Vec<usize>,
    value: Option<f64>,
}

impl Found {
    /// The worst value within a tier, given what every number of the text can be in it.
    fn tier_limit(&self, rolls: &[(f64, f64)]) -> Option<f64> {
        let rolled: Option<Vec<_>> = self.rolled.iter().map(|&i| rolls.get(i).copied()).collect();
        let (lows, highs): (Vec<f64>, Vec<f64>) = rolled?.into_iter().unzip();
        let (a, b) = (self.stat_value(&lows)?, self.stat_value(&highs)?);
        Some(if self.stat.lower_is_better { a.max(b) } else { a.min(b) })
    }

    /// "Adds 5 to 9" is one stat; the site compares the average.
    fn stat_value(&self, numbers: &[f64]) -> Option<f64> {
        let sign = if self.stat.negate { -1.0 } else { 1.0 };
        (!numbers.is_empty()).then(|| sign * numbers.iter().sum::<f64>() / numbers.len() as f64)
    }
}

/// Splits a line at its numbers and looks up its stat.
pub fn read_line(line: &ModLine, item: ItemContext, data: &GameData) -> (RolledText, Option<Found>) {
    let mut text = RolledText::new(&line.template, &line.tags);
    let found = find(&text, ModKind::of(line), item, data);
    if let Some(Found { stat, rolled, .. }) = &found
        && let Some(what) = &stat.id_of
    {
        for &i in rolled {
            text.numbers[i].set_id_of(what);
        }
    }
    (text, found)
}

fn find(text: &RolledText, kind: ModKind, item: ItemContext, data: &GameData) -> Option<Found> {
    let mod_type = kind.trade_type();
    let lookup = |f: &dyn Fn(&str) -> Option<StatMatch>| {
        text.patterns()
            .into_iter()
            .find_map(|(pattern, open)| f(&pattern).map(|stat| (stat, open)))
    };
    let (stat, rolled) =
        lookup(&|p| data.find_stat(p, mod_type, item)).or_else(|| lookup(&|p| data.find_trade_text(p, mod_type)))?;

    let mut found = Found {
        stat,
        rolled,
        value: None,
    };
    let numbers: Vec<f64> = found.rolled.iter().map(|&i| text.numbers[i].value).collect();
    found.value = found
        .stat_value(&numbers)
        .or(found.stat.implied_value.and_then(|v| found.stat_value(&[v])));
    Some(found)
}

#[derive(Debug, Clone, PartialEq)]
pub struct Number {
    pub value: f64,
    low: f64,
    high: f64,
    text: String,
}

impl Number {
    /// Some ranges are written with the higher number first.
    pub fn range(&self) -> (f64, f64) {
        (self.low.min(self.high), self.low.max(self.high))
    }

    /// An ID has no range that would say how good it is.
    fn set_id_of(&mut self, what: &str) {
        (self.low, self.high) = (self.value, self.value);
        self.text = format!("{what} #{}", self.value);
    }
}

/// Mod text split at its numbers: `parts[0] numbers[0] parts[1] ...`.
#[derive(Debug)]
pub struct RolledText {
    parts: Vec<String>,
    pub numbers: Vec<Number>,
}

static NUMBER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"([+-]?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)|[+-]?\d+(?:\.\d+)?").expect("valid pattern")
});

/// More numbers than this only happens in texts without a searchable stat.
const MAX_NUMBERS: usize = 6;

impl RolledText {
    pub fn new(template: &str, tags: &[String]) -> Self {
        let rolls: Vec<f64> = tags
            .iter()
            .find_map(|t| t.strip_prefix("range:"))
            .map(|r| r.split(',').filter_map(|x| x.trim().parse().ok()).collect())
            .unwrap_or_default();
        let template = template.split_whitespace().collect::<Vec<_>>().join(" ");
        let (mut parts, mut numbers, mut end, mut range_index) = (Vec::new(), Vec::new(), 0, 0);
        for m in NUMBER.captures_iter(&template) {
            let whole = m.get(0).expect("group 0 always exists");
            parts.push(template[end..whole.start()].to_owned());
            end = whole.end();
            let parse = |i: usize| m.get(i).and_then(|x| x.as_str().parse::<f64>().ok());
            if let (Some(low), Some(high)) = (parse(2), parse(3)) {
                let at = rolls
                    .get(range_index)
                    .or(rolls.first())
                    .copied()
                    .unwrap_or(0.5)
                    .clamp(0.0, 1.0);
                range_index += 1;
                let decimals = [&m[2], &m[3]]
                    .iter()
                    .map(|s| s.split_once('.').map_or(0, |(_, d)| d.len()))
                    .max();
                let decimals = decimals.unwrap_or(0);
                let sign = &m[1];
                let factor = if sign == "-" { -1.0 } else { 1.0 };
                let value = round(low + at * (high - low), decimals as i32);
                let number = format!("{value:.decimals$}");
                numbers.push(Number {
                    value: value * factor,
                    low: low * factor,
                    high: high * factor,
                    text: if value < 0.0 { number } else { format!("{sign}{number}") },
                });
            } else {
                let value: f64 = whole.as_str().parse().unwrap_or(0.0);
                numbers.push(Number {
                    value,
                    low: value,
                    high: value,
                    text: whole.as_str().to_owned(),
                });
            }
        }
        parts.push(template[end..].to_owned());
        Self { parts, numbers }
    }

    /// Whether the text itself has a range.
    pub fn varies(&self) -> bool {
        self.numbers.iter().any(|n| n.low != n.high)
    }

    /// The same for all rolls and tiers of a mod.
    pub fn key(&self) -> String {
        self.render(|_| "#".into()).to_lowercase()
    }

    /// Adds up the numbers of two lines with the same text.
    pub fn add(&mut self, other: &Self) {
        for (sum, number) in self.numbers.iter_mut().zip(&other.numbers) {
            let value = round(sum.value + number.value, 2);
            let sign = if sum.text.starts_with('+') && value >= 0.0 {
                "+"
            } else {
                ""
            };
            *sum = Number {
                value,
                low: value,
                high: value,
                text: format!("{sign}{value}"),
            };
        }
    }

    pub fn display(&self) -> String {
        self.render(|i| self.numbers[i].text.clone())
    }

    fn render(&self, number: impl Fn(usize) -> String) -> String {
        let mut out = self.parts[0].clone();
        for (i, part) in self.parts.iter().enumerate().skip(1) {
            out += &number(i - 1);
            out += part;
        }
        out
    }

    /// Every way to replace numbers with `#`, most general first, with the replaced indexes.
    /// Some stats contain fixed numbers, so all combinations have to be tried.
    fn patterns(&self) -> Vec<(String, Vec<usize>)> {
        let n = self.numbers.len();
        let masks: Vec<u32> = if n <= MAX_NUMBERS {
            let mut all: Vec<u32> = (0..1u32 << n).collect();
            all.sort_by_key(|m| std::cmp::Reverse((m.count_ones(), *m)));
            all
        } else {
            vec![0]
        };
        masks
            .into_iter()
            .map(|mask| {
                let open: Vec<usize> = (0..n).filter(|i| mask >> i & 1 == 1).collect();
                let text = self.render(|i| {
                    if open.contains(&i) {
                        "#".into()
                    } else {
                        self.numbers[i].text.clone()
                    }
                });
                (text, open)
            })
            .collect()
    }
}

pub fn round(value: f64, decimals: i32) -> f64 {
    let scale = 10f64.powi(decimals);
    // Rounds half up like PoB2. The tiny offset hides binary noise such as 16.499999999.
    (value * scale + 0.5 + 1e-9).floor() / scale
}

fn trade_category(category: Option<&str>) -> Option<&'static str> {
    Some(match category? {
        "Amulet" => "accessory.amulet",
        "Belt" => "accessory.belt",
        "Ring" => "accessory.ring",
        "Body Armour" => "armour.chest",
        "Boots" => "armour.boots",
        "Gloves" => "armour.gloves",
        "Helmet" => "armour.helmet",
        "Quiver" => "armour.quiver",
        "Shield" => "armour.towershield",
        "Targe" => "armour.targe",
        "CrestShield" => "armour.crestshield",
        "Buckler" => "armour.buckler",
        "Focus" => "armour.focus",
        "Bow" => "weapon.bow",
        "Crossbow" => "weapon.crossbow",
        "Dagger" => "weapon.dagger",
        "Flail" => "weapon.flail",
        "One Hand Axe" => "weapon.oneaxe",
        "One Hand Mace" => "weapon.onemace",
        "One Hand Sword" => "weapon.onesword",
        "Sceptre" => "weapon.sceptre",
        "Spear" => "weapon.spear",
        "Staff" => "weapon.staff",
        "Talisman" => "weapon.talisman",
        "TrapTool" => "weapon.trap",
        "Two Hand Axe" => "weapon.twoaxe",
        "Two Hand Mace" => "weapon.twomace",
        "Two Hand Sword" => "weapon.twosword",
        "Wand" => "weapon.wand",
        "Warstaff" => "weapon.warstaff",
        "Jewel" => "jewel",
        "Charm" => "flask.charm",
        "Life Flask" => "flask.life",
        "Mana Flask" => "flask.mana",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{data::DATA, pob};

    fn mods(category: &str, rarity: &str, lines: &[&str]) -> Vec<ItemMod> {
        let text = format!("Rarity: RARE\nA\nB\nImplicits: 0\n{}", lines.join("\n"));
        let xml = format!(
            r#"<PathOfBuilding2><Build/><Items><Item id="1">{text}</Item><ItemSet id="1"><Slot name="X" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
        );
        let build = pob::parse_xml(&xml).unwrap();
        build_mods(
            &build.items[0].1.lines,
            ItemContext {
                category: Some(category),
                rarity,
                name: "A",
                corrupted: false,
            },
            None,
            &DATA,
        )
    }

    fn one(category: &str, line: &str) -> ItemMod {
        mods(category, "RARE", &[line]).remove(0)
    }

    fn id(m: &ItemMod) -> &str {
        m.trade_id.as_deref().unwrap_or("none")
    }

    #[test]
    fn computes_rolls_like_the_game() {
        // Confirmed in game: this belt shows 17%.
        let m = one("Belt", "{enchant}{range:0.2}(15-25)% increased maximum Energy Shield");
        assert_eq!(
            (m.lines[0].as_str(), m.value),
            ("17% increased maximum Energy Shield", Some(17.0))
        );
        assert_eq!(
            (m.details[0].roll.as_deref(), m.kind),
            (Some("15-25"), ModKind::Corruption)
        );
        assert!(id(&m).starts_with("enchant."));
        assert!(!m.selected);
    }

    #[test]
    fn keeps_decimals_and_signs() {
        assert_eq!(
            one(
                "Ring",
                "{range:0.633333}Leech (7-7.9)% of Physical Attack Damage as Life"
            )
            .value,
            Some(7.6)
        );
        assert_eq!(
            one("Ring", "{range:0.5}+(10-20) to Strength").lines[0],
            "+15 to Strength"
        );
        assert_eq!(one("Belt", "-10 to Strength").value, Some(-10.0));
    }

    #[test]
    fn averages_added_damage() {
        let m = one("Ring", "Adds 10 to 20 Physical Damage to Attacks");
        assert_eq!((m.value, m.min), (Some(15.0), Some(14.0)));
    }

    #[test]
    fn reduced_becomes_a_negative_increase() {
        let m = one("Charm", "{range:1}(15-17)% reduced Charges per use");
        assert_eq!((m.value, m.details[0].roll.as_deref()), (Some(-17.0), Some("15-17")));
        assert_eq!((m.min, m.max), (None, Some(-15.0)));
    }

    #[test]
    fn picks_local_or_global_by_category() {
        let line = "20% increased Evasion Rating";
        assert_eq!(id(&one("Gloves", line)), "explicit.stat_124859000");
        assert_eq!(id(&one("Ring", line)), "explicit.stat_2106365538");
    }

    #[test]
    fn picks_the_stat_made_for_one_unique() {
        let found = |name| {
            let item = ItemContext {
                category: Some("Helmet"),
                rarity: "UNIQUE",
                name,
                corrupted: false,
            };
            DATA.find_stat("Enemies in your Presence are Blinded", "explicit", item)
                .unwrap()
                .trade_id
        };
        assert_eq!(found("Vestige of Darkness"), "explicit.stat_2080373320");
        assert_eq!(found("Sandstorm Visage"), "explicit.stat_1464727508");
    }

    #[test]
    fn option_mods_carry_their_option() {
        assert_eq!(
            id(&one("Jewel", "Grants Lesser Entropy Affinity")),
            "explicit.stat_1867001943|4"
        );
        let m = one("Helmet", "{enchant}Allocates Honed Blade");
        assert_eq!((id(&m), m.kind), ("enchant.stat_2954116742|53150", ModKind::Anointment));
        assert_eq!((m.value, m.min), (None, None));
    }

    #[test]
    fn joins_mods_split_over_two_lines() {
        let found = mods(
            "Jewel",
            "UNIQUE",
            &[
                "Passives in Radius of Withering Disintegration can be Allocated",
                "without being connected to your tree",
                "+5 to Strength",
            ],
        );
        assert_eq!(found.len(), 2);
        assert_eq!(id(&found[0]), "explicit.stat_2422708892|59451");
        assert_eq!(found[0].lines.len(), 2);
    }

    #[test]
    fn shows_tiers_and_rolls_of_affixes() {
        let details = |base: &str, lines: &str| -> Vec<_> {
            let xml = format!(
                r#"<PathOfBuilding2><Build/><Items><Item id="1">Rarity: RARE
A
{base}
Prefix: {{range:0.5,0.5}}AddedPhysicalDamage8
Suffix: {{fractured}}{{range:0}}FireResist8
Suffix: None
Implicits: 1
{{range:1}}+(20-30)% to Lightning Resistance
{lines}</Item><ItemSet id="1"><Slot name="X" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
            );
            let item = prepare(pob::parse_xml(&xml).unwrap(), &DATA).items.remove(0);
            let details = item.mods.into_iter().flat_map(|m| m.details);
            details.map(|d| (d.kind, d.tier, d.roll.unwrap_or_default())).collect()
        };
        assert_eq!(
            details(
                "Topaz Ring",
                "{prefix}Adds 12 to 25 Physical Damage to Attacks\n{suffix}{fractured}{range:0}+(41-45)% to Fire Resistance",
            ),
            [
                (ModKind::Implicit, None, "20-30".into()),
                (ModKind::Explicit, Some(2), "10-15, 18-26".into()),
                (ModKind::Fractured, Some(1), "41-45".into()),
            ]
        );
        // Jewels have no tiers.
        let jewel = details(
            "Emerald",
            "{prefix}{range:0.75}(8-12)% increased Magnitude of Poison you inflict",
        );
        assert_eq!(jewel[1], (ModKind::Explicit, None, "8-12".into()));
    }

    #[test]
    fn sums_lines_that_share_a_stat() {
        let found = mods(
            "Helmet",
            "RARE",
            &[
                "{range:0}(92-100)% increased Armour",
                "{range:1}(33-38)% increased Armour",
            ],
        );
        assert_eq!(found.len(), 1);
        assert_eq!(
            found[0].details.iter().map(|d| d.roll.as_deref()).collect::<Vec<_>>(),
            [Some("92-100"), Some("33-38")]
        );
        assert_eq!((found[0].value, found[0].min), (Some(130.0), Some(117.0)));
        // Like on the site, the source of an affix does not matter, but runes are counted on their own.
        let mixed = mods(
            "Helmet",
            "RARE",
            &[
                "{enchant}{rune}+9% to Fire Resistance",
                "+9% to Fire Resistance",
                "{fractured}+8% to Fire Resistance",
            ],
        );
        assert_eq!(
            mixed.iter().map(|m| (m.value, m.kind)).collect::<Vec<_>>(),
            [(Some(9.0), ModKind::Rune), (Some(17.0), ModKind::Explicit)]
        );
    }

    #[test]
    fn selects_only_variable_mods_on_uniques() {
        let lines = [
            "{enchant}{range:0.2}(15-25)% increased maximum Energy Shield",
            "{enchant}{rune}+9% to Fire Resistance",
            "{range:0.5}(10-20)% increased Attack Speed",
            "{desecrated}{range:0.5}+(10-20) to Intelligence",
            "{desecrated}+1% to Maximum Cold Resistance",
            "+10 to Dexterity",
        ];
        let picked = |c, r| mods(c, r, &lines).iter().map(|m| m.selected).collect::<Vec<_>>();
        let variable = [true, false, true, true, false, false];
        assert_eq!(picked("Belt", "UNIQUE"), variable);
        assert_eq!(picked("Jewel", "UNIQUE"), variable);
        assert_eq!(picked("Belt", "RARE"), [false, false, true, true, true, true]);
    }

    #[test]
    fn selects_fixed_mods_that_corruption_changed() {
        let picked = |speed: u32, last_line: &str| -> Vec<bool> {
            let xml = format!(
                r#"<PathOfBuilding2><Build/><Items><Item id="1">Rarity: UNIQUE
Coward's Legacy
Mail Belt
Implicits: 1
{{enchant}}8% increased Movement Speed
-19 to Strength
{speed}% increased Movement Speed
{last_line}</Item><ItemSet id="1"><Slot name="Belt" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
            );
            let item = prepare(pob::parse_xml(&xml).unwrap(), &DATA).items.remove(0);
            item.mods.iter().map(|m| m.selected).collect()
        };
        // The strength varies between copies, which the code does not say.
        assert_eq!(picked(5, "Corrupted"), [false, true, false]);
        assert_eq!(picked(6, "Corrupted"), [false, true, true]);
        assert_eq!(picked(6, ""), [false, true, false]);
    }

    #[test]
    fn searches_for_exactly_the_same_id() {
        let line = "{unscalable}{enchant}{range:0.944444}When stealing (1-73), instead gain a random Shrine buff for 20 seconds";
        let found = &mods("Belt", "UNIQUE", &[line])[0];
        assert_eq!(
            found.lines,
            ["When stealing monster modifier #69, instead gain a random Shrine buff for 20 seconds"]
        );
        assert_eq!((found.min, found.max), (Some(69.0), Some(69.0)));
        assert_eq!(found.trade_id.as_deref(), Some("enchant.stat_1263439668"));
        assert!(found.selected && found.details[0].roll.is_none());

        // Other IDs are other mods, so they do not add up.
        let other = line.replace("0.944444", "0");
        let both = mods("Belt", "UNIQUE", &[line, &other]);
        assert_eq!(both.iter().map(|m| m.min).collect::<Vec<_>>(), [Some(69.0), Some(1.0)]);
    }

    #[test]
    fn small_rolls_stay_within_their_own_search() {
        let min = |line| one("Life Flask", line).min;
        assert_eq!(min("{range:0.2}Gains (0.15-0.25) Charges per Second"), Some(0.15));
    }

    #[test]
    fn unknown_text_is_kept_but_not_searchable() {
        let m = one("Ring", "Does something nobody has heard of");
        assert!(m.trade_id.is_none() && !m.selected);
    }

    #[test]
    fn knows_fractured_and_desecrated_items() {
        let sources = |line: &str| {
            let xml = format!(
                r#"<PathOfBuilding2><Build/><Items><Item id="1">Rarity: RARE
A
Sekhema Sandals
Implicits: 0
{line}
+5% to Fire Resistance</Item><ItemSet id="1"><Slot name="Boots" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
            );
            let item = prepare(pob::parse_xml(&xml).unwrap(), &DATA).items.remove(0);
            (item.fractured, item.desecrated)
        };
        assert_eq!(sources("{fractured}+41% to Fire Resistance"), (true, false));
        assert_eq!(sources("{desecrated}+50 to maximum Energy Shield"), (false, true));
        assert_eq!(sources("+41% to Fire Resistance"), (false, false));
    }

    fn boots(rarity: &str, header: &str, footer: &str) -> Item {
        let xml = format!(
            r#"<PathOfBuilding2><Build/><Items><Item id="1">Rarity: {rarity}
A
Sekhema Sandals
{header}
Implicits: 0
+50 to maximum Energy Shield
{{fractured}}77% increased Energy Shield
{{desecrated}}12% increased Evasion and Energy Shield
18% increased Energy Shield Recharge Rate
5% increased maximum Energy Shield
+120 to maximum Life
{footer}</Item><ItemSet id="1"><Slot name="Boots" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
        );
        prepare(pob::parse_xml(&xml).unwrap(), &DATA).items.remove(0)
    }

    #[test]
    fn searches_rare_armour_by_its_defences_instead_of_the_mods_behind_them() {
        let item = boots("RARE", "Energy Shield: 311\nRunic Ward: 40\nQuality: 20", "");
        let found = |kind, value, min| ItemDefence { kind, value, min };
        assert_eq!(
            item.defences,
            [
                found(Defence::EnergyShield, 311, 280.0),
                found(Defence::RunicWard, 40, 36.0)
            ]
        );
        let flags: Vec<_> = item.mods.iter().map(|m| (m.in_defences, m.selected)).collect();
        assert_eq!(flags[..3], [(true, false); 3]);
        assert_eq!(flags[3..], [(false, true); 3]);
    }

    #[test]
    fn leaves_other_items_to_their_mods() {
        for item in [
            boots("UNIQUE", "Energy Shield: 311\nQuality: 20", ""),
            boots("RARE", "Quality: 20", ""),
        ] {
            assert!(item.defences.is_empty());
            assert!(item.mods.iter().all(|m| !m.in_defences));
        }
    }

    #[test]
    fn defences_assume_full_quality_like_the_site() {
        let value = |header: &str, footer: &str| boots("RARE", header, footer).defences[0].value;
        assert_eq!(value("Energy Shield: 100", ""), 120);
        assert_eq!(value("Energy Shield: 110\nQuality: 10", ""), 120);
        assert_eq!(value("Energy Shield: 127\nQuality: 27", ""), 127);
        // Its quality cannot be raised any more.
        assert_eq!(value("Energy Shield: 100", "Corrupted"), 100);
    }

    #[test]
    fn searches_never_start_below_the_tier() {
        let ring = |lines: &str| {
            let xml = format!(
                r#"<PathOfBuilding2><Build/><Items><Item id="1">Rarity: RARE
A
Gold Ring
Prefix: {{range:0,0.125}}AddedPhysicalDamage8
Implicits: 0
{lines}</Item><ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
            );
            prepare(pob::parse_xml(&xml).unwrap(), &DATA).items.remove(0)
        };
        let min = |line: &str| ring(line).mods[0].min;
        // 10% below would be 38, which the next tier (36-40) has too.
        assert_eq!(min("{suffix}{range:0.25}+(41-45)% to Fire Resistance"), Some(41.0));
        // 10% below is still in the same tier.
        assert_eq!(min("{prefix}{range:1}+(120-139) to maximum Life"), Some(125.0));
        // The average of the lowest rolls, 10 and 18.
        assert_eq!(min("{prefix}Adds 10 to 19 Physical Damage to Attacks"), Some(14.0));

        // Sums start at the sum of the tiers.
        let item = ring(
            "{suffix}{range:0}+(41-45)% to Fire Resistance\n{suffix}{fractured}{range:0}+(41-45)% to Cold Resistance",
        );
        assert_eq!((item.pseudo[0].value, item.pseudo[0].min), (82.0, 82.0));
    }

    fn ring(rarity: &str, lines: &str) -> (Vec<(String, f64)>, Vec<bool>) {
        let xml = format!(
            r#"<PathOfBuilding2><Build/><Items><Item id="1">Rarity: {rarity}
A
Gold Ring
Implicits: 1
+7% to all Elemental Resistances
{lines}</Item><ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
        );
        let item = prepare(pob::parse_xml(&xml).unwrap(), &DATA).items.remove(0);
        let used: Vec<bool> = (0..item.mods.len())
            .map(|i| item.pseudo.iter().any(|p| p.mods.contains(&i)))
            .collect();
        assert!(item.mods.iter().zip(&used).all(|(m, used)| !(*used && m.selected)));
        (item.pseudo.into_iter().map(|p| (p.text, p.min)).collect(), used)
    }

    #[test]
    fn adds_up_resistances_and_attributes() {
        let (totals, used) = ring(
            "RARE",
            "+10% to Fire and Chaos Resistances\n{fractured}+32% to Cold Resistance\n+50 to maximum Life",
        );
        assert_eq!(
            totals,
            [
                ("+63% total Elemental Resistance".into(), 57.0),
                ("+10% total to Chaos Resistance".into(), 9.0)
            ]
        );
        // The implicit counts too: 3 * 7 + 10 + 32.
        assert_eq!(used, [true, true, true, false]);

        // The site counts every attribute and resistance on its own.
        let (totals, _) = ring(
            "RARE",
            "+18 to Strength\n{desecrated}+9 to Dexterity and Intelligence\n+5 to all Attributes\n+15% to all Elemental Resistances",
        );
        assert_eq!(
            totals,
            [
                ("+51 total to Attributes".into(), 46.0),
                ("+66% total Elemental Resistance".into(), 59.0)
            ]
        );
    }

    #[test]
    fn has_no_totals_without_matching_affixes() {
        for (rarity, line) in [
            ("UNIQUE", "+32% to Cold Resistance"),
            ("RARE", "+1% to Maximum Fire Resistance"),
            ("RARE", "+1% to all Maximum Elemental Resistances"),
            ("RARE", "+50 to maximum Life"),
            ("RARE", "{rune}+12% to Fire Resistance"),
        ] {
            assert_eq!(ring(rarity, line), (vec![], vec![false, false]), "{line}");
        }
    }

    #[test]
    fn counts_lineage_gems_in_all_skill_sets() {
        let xml = r#"<PathOfBuilding2><Build/><Items><Item id="1">Rarity: NORMAL
Gold Ring</Item><ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet></Items>
<Skills activeSkillSet="2">
  <SkillSet id="1"><Skill>
    <Gem gemId="Metadata/Items/Gems/SkillGemWhirlingBlades"><StatSetIndex/></Gem>
    <Gem gemId="Metadata/Items/Gem/SupportGemVoranasSiege"/><Gem nameSpec=""/>
  </Skill></SkillSet>
  <SkillSet id="2">
    <Skill><Gem gemId="Metadata/Items/Gem/SupportGemPietysMercy"/></Skill>
    <Skill>
      <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfAsh"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemVoranasSiege"/>
    </Skill>
  </SkillSet>
</Skills></PathOfBuilding2>"#;
        let build = prepare(pob::parse_xml(xml).unwrap(), &DATA);
        let gems = &build.lineage_gems;
        let found: Vec<_> = gems.iter().map(|g| (g.gem.name.as_str(), g.count)).collect();
        assert_eq!(found, [("Dominus' Grasp", 1), ("Vorana's Siege", 2)]);
        assert!(gems[1].gem.icon.ends_with("/Lineage/VoranasSiege.png"));
        let [loadout] = &build.loadouts[..] else {
            panic!("one loadout")
        };
        let uses = &loadout.gems;
        assert_eq!((uses[0].count, &uses[0].supports, uses[1].count), (1, &None, 2));
        // Not Whirling Blades, which is from a skill set that is not active.
        let skill = uses[1].supports.as_ref().unwrap();
        assert_eq!(skill.name, "Herald of Ash");
        assert!(skill.icon.as_ref().unwrap().ends_with("/HeraldOfAshSkill.png"));
    }

    #[test]
    fn needs_as_many_lineage_gems_as_the_most_demanding_loadout() {
        let siege = r#"<Gem gemId="Metadata/Items/Gem/SupportGemVoranasSiege"/>"#;
        let mercy = r#"<Gem gemId="Metadata/Items/Gem/SupportGemPietysMercy"/>"#;
        let ash = r#"<Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfAsh"/>"#;
        let xml = format!(
            r#"<PathOfBuilding2><Build/><Items activeItemSet="1"><Item id="1">Rarity: NORMAL
Gold Ring</Item><ItemSet id="1" title="A"><Slot name="Ring 1" itemId="1"/></ItemSet><ItemSet id="2" title="B"/></Items>
<Tree><Spec title="A"/><Spec title="B"/></Tree><Skills activeSkillSet="1">
<SkillSet id="1" title="A"><Skill>{siege}</Skill><Skill>{siege}{mercy}</Skill></SkillSet>
<SkillSet id="2" title="B"><Skill>{ash}{siege}</Skill></SkillSet></Skills></PathOfBuilding2>"#
        );
        let build = prepare(pob::parse_xml(&xml).unwrap(), &DATA);
        let counts: Vec<_> = build.lineage_gems.iter().map(|g| g.count).collect();
        assert_eq!(counts, [2, 1]);
        let uses = |at: usize| -> Vec<_> {
            let skill = |u: &GemUse| u.supports.as_ref().map(|s| s.name.clone());
            build.loadouts[at]
                .gems
                .iter()
                .map(|u| (u.gem, u.count, skill(u)))
                .collect()
        };
        assert_eq!(uses(0), [(0, 2, None), (1, 1, None)]);
        assert_eq!(uses(1), [(0, 1, Some("Herald of Ash".to_owned()))]);
    }

    #[test]
    fn knows_what_is_in_every_socket() {
        let found = socketables(vec![Some("Ox Idol".into()), None, Some("New Rune".into())], 4, &DATA);
        let icon = |i: usize| found[i].as_ref().and_then(|s| s.icon.as_deref());
        assert!(icon(0).unwrap().ends_with("/AzmeriSocketableOx.png"));
        assert_eq!(found[2].as_ref().unwrap().name, "New Rune");
        assert_eq!((found.len(), &found[1], icon(2), &found[3]), (4, &None, None, &None));
        assert_eq!(found[2].as_ref().unwrap().details, None);

        let details = |name: &str| &DATA.socketable(name).unwrap().details;
        let idol = details("Primate Idol");
        assert_eq!((idol.kind.as_str(), idol.stack_size), ("Idol", Some(10)));
        let effect = |on: &str, line: &str| (on.to_owned(), vec![line.to_owned()]);
        assert_eq!(
            idol.effects,
            [
                effect("Helmets", "Minions have 15% increased maximum Life"),
                effect("Sceptres", "Allies in your Presence deal 40% increased Damage"),
            ]
        );
        assert!(
            idol.text
                .starts_with("Place into an empty Augment Socket in a Helmet or Sceptre to")
        );
        // The game data has no description for this one.
        assert_eq!(
            details("Soul Core of Tacati").text,
            "Place into an empty Augment Socket in a Martial Weapon or Armour to apply its effect to that item."
        );
        assert_eq!(details("Cadigan's Epiphany").limit.as_deref(), Some("1"));
    }

    #[test]
    fn finds_bases_and_categories() {
        assert_eq!(
            DATA.base_in_name("Potent Ultimate Life Flask of the Brewer"),
            Some("Ultimate Life Flask")
        );
        assert_eq!(
            DATA.base_in_name("Thawing Charm of the Apprentice"),
            Some("Thawing Charm")
        );
        assert_eq!(
            trade_category(DATA.base_category("Ultimate Life Flask")),
            Some("flask.life")
        );
        assert_eq!(DATA.base_size("Honed Dagger"), Some([1, 3]));
        assert_eq!(DATA.base_size("Sacramental Robe"), Some([2, 3]));
        // Every bundled base must have a trade category.
        assert!(trade_category(DATA.base_category("Commander Sword")).is_some());
    }

    #[test]
    fn prepares_coins() {
        let coin = |text: &str| {
            let xml = format!(
                r#"<PathOfBuilding2><Build/><Items><Item id="1">{text}</Item><ItemSet id="1"><Slot name="Prospero's Coin 1" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
            );
            prepare(pob::parse_xml(&xml).unwrap(), &DATA).items.remove(0)
        };
        let item = coin(
            "Rarity: MAGIC
Prospero's Coin - Back Stab
Base Type Id: Metadata/Items/AssassinCoins/AssassinCoin1
Prefix: {range:0.8}AssassinCoinPrefixAttackDamage1
Suffix: {range:-0.1}AssassinCoinBackStabs1
Implicits: 0
{prefix}{range:0.8}(15-20)% increased Attack Damage
{suffix}Hits have 39% chance to ignore Enemy Monster Physical Damage Reduction
Corrupted",
        );
        assert_eq!(
            (item.base.as_deref(), item.trade_category, item.corrupted),
            (Some("Prospero's Coin"), None, true)
        );
        assert!(item.icon.unwrap().ends_with("ShadowProsperosCoin1.png"));
        let [damage, ignore] = &item.mods[..] else {
            panic!("two mods")
        };
        assert!(damage.selected && ignore.selected);
        assert_eq!((damage.details[0].tier, damage.min), (Some(2), Some(17.0)));
        // Corruption pushed it below its only tier, 40-50%.
        assert_eq!((ignore.details[0].tier, ignore.min), (Some(1), Some(39.0)));

        // Written with a minus, but the site wants the number without it.
        let delay = coin(
            "Rarity: MAGIC\nProspero's Coin - The Fourth Teaching\nImplicits: 0\n{suffix}-0.3 seconds to base Energy Shield Recharge delay",
        );
        assert_eq!(
            (delay.mods[0].trade_id.as_deref(), delay.mods[0].min),
            (Some("explicit.stat_4231559485"), Some(0.3))
        );

        let other = coin(
            "Rarity: MAGIC\nProspero's Coin - X\nBase Type Id: Metadata/Items/AssassinCoins/AssassinCoin2\nImplicits: 0\nY",
        );
        assert!(other.icon.unwrap().ends_with("ShadowProsperosCoin2.png"));
    }

    /// Prints how well real export codes are understood. Codes are personal, so they are not in the repository:
    /// `POEFOLIO_SAMPLES=<folder with .txt codes> cargo test samples -- --ignored --nocapture`
    #[test]
    #[ignore = "needs export codes on disk"]
    fn samples() {
        let folder = std::env::var("POEFOLIO_SAMPLES").expect("POEFOLIO_SAMPLES is set");
        let (mut lines, mut matched) = (0, 0);
        for file in std::fs::read_dir(folder).unwrap().map(|f| f.unwrap().path()) {
            let Ok(build) = pob::import(&std::fs::read_to_string(&file).unwrap()) else {
                continue;
            };
            let build = prepare(build, &DATA);
            println!(
                "\n{}: level {} {}, {} items",
                file.display(),
                build.level,
                build.class_name,
                build.items.len()
            );
            for loadout in &build.loadouts {
                println!("  loadout: {}, {} items", loadout.name, loadout.slots.len());
                for used in &loadout.gems {
                    let skill = used.supports.as_ref().map(|s| &s.name);
                    let name = &build.lineage_gems[used.gem].gem.name;
                    println!("    gem: {name} x{} supports {skill:?}", used.count);
                }
            }
            for item in &build.items {
                let icon = if item.icon.is_some() { "" } else { " [no icon]" };
                println!(
                    "  {} | {} | {:?} | {:?}{icon}",
                    item.key, item.name, item.base, item.trade_category
                );
                for rune in item.runes.iter().flatten().filter(|r| r.icon.is_none()) {
                    println!("      no icon: {}", rune.name);
                }
                for d in &item.defences {
                    println!("      {:?} {} (from {})", d.kind, d.value, d.min);
                }
                for s in &item.weapon_stats {
                    let mark = if s.selected { "*" } else { " " };
                    println!("     {mark}{:?} {} (from {})", s.kind, s.value, s.min);
                }
                for p in &item.pseudo {
                    println!("      {} (from {}, mods {:?})", p.text, p.min, p.mods);
                }
                for m in item.mods.iter().filter(|m| m.in_defences) {
                    println!("      in defences: {}", m.lines.join(" / "));
                }
                for m in &item.mods {
                    println!(
                        "        {:?}",
                        m.details
                            .iter()
                            .map(|d| (d.tier, d.roll.as_deref()))
                            .collect::<Vec<_>>()
                    );
                    lines += m.lines.len();
                    matched += if m.trade_id.is_some() { m.lines.len() } else { 0 };
                    println!(
                        "      {}{:?} {:?} {:?} (from {:?} to {:?}) -> {}",
                        if m.selected { "*" } else { " " },
                        m.kind,
                        m.lines,
                        m.value,
                        m.min,
                        m.max,
                        id(m)
                    );
                }
            }
        }
        println!("\nmatched {matched} of {lines} lines");
        assert!(lines > 0 && matched * 100 >= lines * 95);
    }
}
