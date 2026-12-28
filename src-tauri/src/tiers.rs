//! Tiers of prefixes and suffixes. Tier 1 is the best one that can roll on the item.

use std::{collections::HashMap, sync::LazyLock};

use serde::Deserialize;

use crate::item::{Number, RolledText};

static AFFIXES: LazyLock<Affixes> = LazyLock::new(Affixes::load);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Affix {
    id: String,
    lines: Vec<String>,
    #[serde(default)]
    suffix: bool,
    /// Affixes that differ only in their tier share a family.
    family: String,
    level: u32,
    /// Item tags it can roll on. The first one the item has decides, and "-" means that it cannot.
    #[serde(default)]
    on: Vec<String>,
    /// Tier for items it cannot normally roll on, e.g. for mods from essences.
    series_tier: u32,
}

struct Affixes {
    all: Vec<Affix>,
    /// Text with `#` for numbers, to the affixes with such a line and the numbers in it.
    by_text: HashMap<String, Vec<(usize, Vec<Number>)>>,
    by_family: HashMap<String, Vec<usize>>,
}

/// The affixes an item can have.
#[derive(Clone, Copy)]
pub struct ItemAffixes<'a> {
    /// IDs of the item's own affixes, as far as the build code has them.
    pub named: &'a [String],
    /// Tags of the item's base.
    pub tags: &'a [String],
}

#[derive(Debug, Clone, PartialEq)]
pub struct Tier {
    pub tier: u32,
    /// Lowest and highest roll of every number in the line.
    pub rolls: Vec<(f64, f64)>,
}

impl Affixes {
    fn load() -> Self {
        let all: Vec<Affix> =
            serde_json::from_str(include_str!("../data/affixes.json")).expect("bundled affixes.json is valid");
        let mut by_text: HashMap<String, Vec<(usize, Vec<Number>)>> = HashMap::new();
        let mut by_family: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, affix) in all.iter().enumerate() {
            by_family.entry(affix.family.clone()).or_default().push(i);
            for line in &affix.lines {
                let text = RolledText::new(line, &[]);
                by_text.entry(text.key()).or_default().push((i, text.numbers));
            }
        }
        Self {
            all,
            by_text,
            by_family,
        }
    }

    fn tier(&self, affix: &Affix, tags: &[String]) -> u32 {
        if !affix.rolls_on(tags) {
            return affix.series_tier;
        }
        let better = |other: &Affix| other.suffix == affix.suffix && other.level > affix.level && other.rolls_on(tags);
        let family = &self.by_family[&affix.family];
        1 + family.iter().filter(|&&i| better(&self.all[i])).count() as u32
    }
}

impl Affix {
    fn rolls_on(&self, tags: &[String]) -> bool {
        self.on
            .iter()
            .find_map(|on| {
                let tag = on.strip_prefix('-').unwrap_or(on);
                (tag == "default" || tags.iter().any(|t| t == tag)).then_some(!on.starts_with('-'))
            })
            .unwrap_or(false)
    }
}

/// `None` for lines that are not a known prefix or suffix of such an item.
pub fn find(line: &RolledText, suffix: bool, item: ItemAffixes) -> Option<Tier> {
    let affixes = &*AFFIXES;
    let same_text: Vec<(&Affix, &[Number])> = affixes
        .by_text
        .get(&line.key())?
        .iter()
        .map(|(i, numbers)| (&affixes.all[*i], numbers.as_slice()))
        .filter(|(affix, _)| affix.suffix == suffix)
        .collect();
    let candidates: Vec<_> = same_text
        .iter()
        .filter(|(_, numbers)| contains(numbers, &line.numbers))
        .copied()
        .collect();
    // Two affixes can allow the same roll. The same range is a safer sign than an affix with just this line.
    let best = |allowed: &dyn Fn(&Affix) -> bool| {
        candidates
            .iter()
            .filter(|(affix, _)| allowed(affix))
            .min_by_key(|(affix, numbers)| (!contains(&line.numbers, numbers), affix.lines.len()))
    };
    let (affix, numbers) = best(&|a| item.named.contains(&a.id))
        .or_else(|| best(&|a| a.rolls_on(item.tags)))
        // Mods from essences and the like never roll on their own.
        .or_else(|| best(&|a| a.on.is_empty()))
        // Corruption can push a roll out of its range.
        .or_else(|| same_text.iter().find(|(a, _)| item.named.contains(&a.id)))?;
    Some(Tier {
        tier: affixes.tier(affix, item.tags),
        rolls: numbers.iter().map(Number::range).collect(),
    })
}

/// Whether every range includes the matching one of `inner`.
pub fn contains(outer: &[Number], inner: &[Number]) -> bool {
    outer.iter().zip(inner).all(|(outer, inner)| {
        let ((low, high), (inner_low, inner_high)) = (outer.range(), inner.range());
        low <= inner_low && inner_high <= high
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::DATA;

    fn tier(base: &str, named: &[&str], line: &str) -> Option<u32> {
        let named: Vec<String> = named.iter().map(|n| (*n).to_owned()).collect();
        let suffix = line.starts_with("{suffix}");
        let line = line.trim_start_matches("{suffix}");
        let item = ItemAffixes {
            named: &named,
            tags: DATA.base_tags(base),
        };
        find(&RolledText::new(line, &[]), suffix, item).map(|t| t.tier)
    }

    #[test]
    fn counts_only_tiers_that_roll_on_the_item() {
        let life = "+(120-139) to maximum Life";
        assert_eq!(tier("Gold Ring", &["IncreasedLife8"], life), Some(1));
        assert_eq!(tier("Conqueror Plate", &["IncreasedLife8"], life), Some(6));
        let shield = "+(61-73) to maximum Energy Shield";
        assert_eq!(
            tier("Ancestral Tiara", &["LocalIncreasedEnergyShield8"], shield),
            Some(1)
        );
        assert_eq!(
            tier("Sacramental Robe", &["LocalIncreasedEnergyShield8"], shield),
            Some(4)
        );
    }

    #[test]
    fn works_without_the_name_of_the_affix() {
        assert_eq!(tier("Gold Ring", &[], "{suffix}+43% to Fire Resistance"), Some(1));
        assert_eq!(tier("Gold Ring", &[], "{suffix}+12% to Fire Resistance"), Some(7));
        assert_eq!(
            tier("Gold Ring", &[], "{suffix}+(9-15) to Strength and Dexterity"),
            Some(1)
        );
        assert_eq!(tier("Gold Ring", &[], "+43% to Fire Resistance"), None);
        assert_eq!(tier("Gold Amulet", &[], "20% to Maximum Quality"), Some(1));
    }

    /// All elemental damage of these weapons was turned into chaos damage, tier by tier.
    #[test]
    fn keeps_the_tier_of_converted_damage() {
        let named = ["ConvertedLocalAddedChaosDamage7", "ConvertedLocalAddedChaosDamage9"];
        let tier = |line| tier("Honed Dagger", &named, line);
        assert_eq!(tier("Adds 32 to 66 Chaos damage"), Some(4));
        assert_eq!(tier("Adds 61 to 110 Chaos damage"), Some(2));
    }

    #[test]
    fn reads_both_lines_of_a_double_affix() {
        let named = ["LocalIncreasedEnergyShieldAndBase5"];
        assert_eq!(tier("Vile Robe", &named, "+(21-25) to maximum Energy Shield"), Some(2));
        assert_eq!(tier("Vile Robe", &named, "(33-38)% increased Energy Shield"), Some(2));
    }
}
