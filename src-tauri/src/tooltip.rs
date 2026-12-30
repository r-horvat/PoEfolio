//! What the mouseover of an item shows: the item as it is, not what a search for it would use.

use serde::Serialize;

use crate::{
    data::{Damage, GameData, ItemContext},
    item::{ModKind, RolledText, line_ranges, line_tier, read_line},
    pob::{Defence, PobItem},
    tiers::ItemAffixes,
    unique_mods::standard_ranges,
    weapon::Totals,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tooltip {
    pub facts: Vec<(String, String)>,
    pub defences: Vec<(Defence, u32)>,
    pub weapon: Option<WeaponValues>,
    pub level: Option<u32>,
    /// Strength, dexterity and intelligence needed.
    pub attributes: [u32; 3],
    pub lines: Vec<Line>,
    pub flavour: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeaponValues {
    pub damage: Damage,
    pub crit: f64,
    pub speed: f64,
    pub physical_dps: f64,
    pub elemental_dps: f64,
    pub chaos_dps: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Affix {
    Prefix,
    Suffix,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub text: String,
    pub kind: ModKind,
    pub affix: Option<Affix>,
    pub tier: Option<u32>,
    /// How good every variable number is, from 0 to 1.
    pub rolls: Vec<f64>,
    /// What the mod comes from, as far as known.
    pub icon: Option<String>,
}

const CURRENCY: &str = "https://repoe-fork.github.io/poe2/Art/2DItems/Currency/";

impl Tooltip {
    pub fn new(
        item: &PobItem,
        base: Option<&str>,
        context: ItemContext,
        affixes: Option<ItemAffixes>,
        data: &GameData,
    ) -> Self {
        let base = base.unwrap_or(&item.name);
        let lines = lines(item, context, affixes, data);
        let weapon = data.base_weapon(base).map(|weapon| {
            let totals = Totals::new(weapon, item.quality.unwrap_or(0), lines.iter().map(|l| l.text.as_str()));
            WeaponValues {
                crit: totals.crit,
                speed: totals.speed,
                physical_dps: totals.physical_dps(),
                elemental_dps: totals.elemental_dps(),
                chaos_dps: totals.chaos_dps(),
                damage: totals.damage,
            }
        });
        Self {
            facts: item.facts.clone(),
            defences: item.defences.clone(),
            weapon,
            level: item.level_required,
            attributes: data.base_attributes(base),
            lines,
            flavour: (item.rarity == "UNIQUE")
                .then(|| data.flavour(&item.name))
                .flatten()
                .map(str::to_owned),
        }
    }
}

fn lines(item: &PobItem, context: ItemContext, affixes: Option<ItemAffixes>, data: &GameData) -> Vec<Line> {
    let mut lines: Vec<(RolledText, Line)> = Vec::new();
    for line in &item.lines {
        // Only characters with a certain passive get these effects of runes.
        if line.template.starts_with("Bonded:") {
            continue;
        }
        let (text, _) = read_line(line, context, data);
        let kind = ModKind::of(line);
        let has = |tag: &str| line.tags.iter().any(|t| t == tag);
        let affix = if has("prefix") {
            Some(Affix::Prefix)
        } else {
            has("suffix").then_some(Affix::Suffix)
        };
        // Like in the game, equal mods show as one.
        if let Some((sum, shown)) = lines
            .iter_mut()
            .find(|(t, l)| affix.is_some() && l.affix == affix && l.kind == kind && can_add_up(t, &text))
        {
            sum.add(&text);
            shown.text = sum.display();
            shown.tier = None;
            shown.rolls.clear();
            continue;
        }
        let tier = line_tier(line, &text, affixes);
        let ranges = (item.rarity == "UNIQUE")
            .then(|| standard_ranges(&item.name, &text))
            .flatten()
            .unwrap_or_else(|| line_ranges(&text, tier.as_ref()));
        let shown = Line {
            text: text.display(),
            kind,
            affix,
            tier: tier.map(|t| t.tier),
            rolls: rolls(&text, &ranges),
            icon: source_icon(kind, &text, item, context.category, data),
        };
        lines.push((text, shown));
    }
    let mut lines: Vec<Line> = lines.into_iter().map(|(_, line)| line).collect();
    // Prefixes first, then suffixes. Uniques have neither and stay in their order.
    lines.sort_by_key(|l| l.affix);
    lines
}

/// Other texts with several numbers can contain one that is no roll, e.g. "per 20 Intelligence".
fn can_add_up(a: &RolledText, b: &RolledText) -> bool {
    let key = a.key();
    key == b.key() && (a.numbers.len() == 1 || (a.numbers.len() == 2 && key.starts_with("adds # to # ")))
}

fn rolls(text: &RolledText, ranges: &[(f64, f64)]) -> Vec<f64> {
    text.numbers
        .iter()
        .zip(ranges)
        .filter(|(_, (low, high))| low != high)
        .map(|(number, &(low, high))| {
            let share = (number.value - low) / (high - low);
            // "-20 to Strength" is the largest roll of -(20-10).
            let share = if high <= 0.0 { 1.0 - share } else { share };
            // Corruption can push a roll out of its range.
            share.clamp(0.0, 1.0)
        })
        .collect()
}

fn source_icon(
    kind: ModKind,
    text: &RolledText,
    item: &PobItem,
    category: Option<&str>,
    data: &GameData,
) -> Option<String> {
    let currency = |file: &str| Some(format!("{CURRENCY}{file}.png"));
    match kind {
        ModKind::Rune => {
            let runes = item.runes.iter().flatten().filter_map(|name| data.socketable(name));
            // Several copies of a rune show as one line with their sum, so the numbers can differ.
            let key = text.key();
            runes
                .into_iter()
                .find(|rune| {
                    let mut lines = rune.details.effects.iter().flat_map(|(_, lines)| lines);
                    lines.any(|l| RolledText::new(l, &[]).key() == key)
                })
                .map(|rune| rune.icon.clone())
        }
        ModKind::Corruption => currency("CurrencyVaal"),
        // Every kind of equipment is desecrated with its own bone.
        ModKind::Desecrated => currency(match category? {
            "Ring" | "Amulet" | "Belt" => "Abyss/PreservedCalvicle",
            "Jewel" => "Abyss/PreservedCranium",
            "Body Armour" | "Boots" | "Gloves" | "Helmet" | "Focus" | "Buckler" | "Shield" | "Targe"
            | "CrestShield" => "Abyss/PreservedRibs",
            _ => "Abyss/PreservedJawbone",
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{data::DATA, item::prepare, pob};

    fn tooltip(item: &str) -> Tooltip {
        let xml = format!(
            r#"<PathOfBuilding2><Build/><Items><Item id="1">{item}</Item><ItemSet id="1"><Slot name="X" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
        );
        prepare(pob::parse_xml(&xml).unwrap(), &DATA).items.remove(0).tooltip
    }

    #[test]
    fn shows_a_weapon_as_it_is() {
        let t = tooltip(
            "Rarity: RARE
Pain Fang
Storm Dagger
Prefix: {fractured}{range:0,0.95122}LocalAddedLightningDamage8
Quality: 20
Rune: Betrayal of Aldur
LevelReq: 77
Implicits: 3
{enchant}{rune}Bonded: 25% increased Chaos Damage
{enchant}{rune}Transforms all Fire, Cold and Lightning modifiers on the item into equivalent Chaos modifiers
Grants Skill: Level 18 Poison Pustule
{suffix}{crafted}+2 to Level of all Attack Skills
{prefix}{fractured}Adds 1 to 150 Lightning Damage
{prefix}Adds 73 to 119 Chaos damage
{prefix}Adds 69 to 114 Chaos damage
{suffix}{desecrated}{custom}{range:0.7}(10-20)% chance to create an additional Remnant",
        );
        let w = t.weapon.unwrap();
        assert_eq!(
            (w.damage.physical, w.damage.lightning, w.damage.chaos),
            ([12.0, 72.0], [5.0, 175.0], [142.0, 233.0])
        );
        assert_eq!((w.crit, w.speed), (15.0, 1.7));
        let dps = [w.physical_dps, w.elemental_dps, w.chaos_dps].map(|v| v.round());
        assert_eq!(dps, [71.0, 153.0, 319.0]);
        assert_eq!((t.level, t.attributes), (Some(77), [0, 98, 78]));

        let lines: Vec<_> = t.lines.iter().map(|l| (l.text.as_str(), l.affix, l.tier)).collect();
        assert_eq!(
            lines,
            [
                (
                    "Transforms all Fire, Cold and Lightning modifiers on the item into equivalent Chaos modifiers",
                    None,
                    None
                ),
                ("Grants Skill: Level 18 Poison Pustule", None, None),
                ("Adds 1 to 150 Lightning Damage", Some(Affix::Prefix), Some(3)),
                ("Adds 142 to 233 Chaos damage", Some(Affix::Prefix), None),
                ("+2 to Level of all Attack Skills", Some(Affix::Suffix), Some(1)),
                (
                    "17% chance to create an additional Remnant",
                    Some(Affix::Suffix),
                    Some(1)
                ),
            ]
        );
        assert_eq!(t.lines[5].rolls, [0.7]);
        assert!(t.lines[0].icon.as_ref().unwrap().contains("Rune"));
        assert!(t.lines[5].icon.as_ref().unwrap().ends_with("PreservedJawbone.png"));
    }

    #[test]
    fn shows_a_unique_with_its_rolls_and_flavour() {
        let t = tooltip(
            "Rarity: UNIQUE
Coward's Legacy
Mail Belt
LevelReq: 40
Implicits: 2
{enchant}{range:0.2}(15-25)% increased maximum Energy Shield
{range:0}(10-15)% reduced Flask Charges used
-19 to Strength
5% increased Movement Speed
Twice Corrupted",
        );
        let rolls: Vec<_> = t.lines.iter().map(|l| l.rolls.as_slice()).collect();
        assert_eq!(rolls, [&[0.2][..], &[0.0], &[0.9], &[]]);
        assert!(t.lines[0].icon.as_ref().unwrap().ends_with("CurrencyVaal.png"));
        assert!(t.flavour.unwrap().starts_with("Death is your most important duty.\n"));
        assert!(t.weapon.is_none());
    }

    #[test]
    fn shows_ids_without_a_roll() {
        let t = tooltip(
            "Rarity: UNIQUE
Headhunter
Heavy Belt
Implicits: 1
{enchant}{range:0.944444}When stealing (1-73), instead gain a random Shrine buff for 20 seconds
Corrupted",
        );
        assert!(
            t.lines[0]
                .text
                .starts_with("When stealing monster modifier #69, instead")
        );
        assert!(t.lines[0].rolls.is_empty());
    }

    #[test]
    fn keeps_the_catalyst_with_its_quality() {
        let t = tooltip("Rarity: RARE\nA\nSolar Amulet\nCatalyst: Carapace\nCatalystQuality: 20\nImplicits: 0");
        assert_eq!(t.facts, [("Catalyst".to_owned(), "Carapace +20%".to_owned())]);
    }
}
