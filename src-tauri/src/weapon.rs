//! Damage per second, attack speed and critical hit chance of a weapon, computed like on the trade site.
//! Build codes contain none of them. Compared with 30 listings on 2026-12-27.

use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::{
    data::{Damage, Weapon},
    item::{ItemMod, round, slightly_below},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WeaponStatKind {
    TotalDps,
    PhysicalDps,
    ElementalDps,
    AttacksPerSecond,
    CritChance,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeaponStat {
    pub kind: WeaponStatKind,
    pub value: f64,
    /// Starting value for the search range.
    pub min: f64,
    /// Whether it starts out checked in the search.
    pub selected: bool,
}

/// From this share of the total damage on, elemental or physical damage is what the weapon is bought for.
const ELEMENTAL_SHARE: f64 = 0.15;
const PHYSICAL_SHARE: f64 = 0.67;

static ADDED_DAMAGE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^Adds ([\d.]+) to ([\d.]+) (Physical|Fire|Cold|Lightning|Chaos) [Dd]amage$").expect("valid pattern")
});
static INCREASED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([\d.]+)% (increased|reduced) (Physical Damage|Attack Speed|Critical Hit Chance)$")
        .expect("valid pattern")
});
static ADDED_CRIT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([+-][\d.]+)% to Critical Hit Chance$").expect("valid pattern"));

/// What the mods change on the weapon itself.
#[derive(Default)]
struct LocalMods {
    damage: Damage,
    crit: f64,
    increased_damage: f64,
    increased_speed: f64,
    increased_crit: f64,
    no_physical: bool,
    /// Quality of some uniques does something else.
    no_quality: bool,
}

impl LocalMods {
    /// Returns whether the line changes the weapon.
    fn add(&mut self, line: &str) -> bool {
        let number = |text: &str| text.parse::<f64>().unwrap_or(0.0);
        if let Some(m) = ADDED_DAMAGE.captures(line) {
            let range = match &m[3] {
                "Physical" => &mut self.damage.physical,
                "Fire" => &mut self.damage.fire,
                "Cold" => &mut self.damage.cold,
                "Lightning" => &mut self.damage.lightning,
                _ => &mut self.damage.chaos,
            };
            range[0] += number(&m[1]);
            range[1] += number(&m[2]);
        } else if let Some(m) = INCREASED.captures(line) {
            let sum = match &m[3] {
                "Physical Damage" => &mut self.increased_damage,
                "Attack Speed" => &mut self.increased_speed,
                _ => &mut self.increased_crit,
            };
            *sum += if &m[2] == "reduced" {
                -number(&m[1])
            } else {
                number(&m[1])
            };
        } else if let Some(m) = ADDED_CRIT.captures(line) {
            self.crit += number(&m[1]);
        } else if line == "No Physical Damage" {
            self.no_physical = true;
        } else if line == "Quality does not increase Damage" {
            self.no_quality = true;
        } else {
            return false;
        }
        true
    }
}

impl LocalMods {
    fn apply_to(&self, base: &Weapon, quality: u32) -> Totals {
        // The game rounds the time of one attack down to milliseconds.
        let attack_time = (base.attack_time / (1.0 + self.increased_speed / 100.0) + 1e-9).floor();
        let quality = if self.no_quality { 0.0 } else { f64::from(quality) };
        let physical_factor = if self.no_physical {
            0.0
        } else {
            (1.0 + self.increased_damage / 100.0) * (1.0 + quality / 100.0)
        };
        let hit =
            |base: [f64; 2], added: [f64; 2], factor: f64| [0, 1].map(|i| round((base[i] + added[i]) * factor, 0));
        Totals {
            damage: Damage {
                physical: hit(base.damage.physical, self.damage.physical, physical_factor),
                fire: hit(base.damage.fire, self.damage.fire, 1.0),
                cold: hit(base.damage.cold, self.damage.cold, 1.0),
                lightning: hit(base.damage.lightning, self.damage.lightning, 1.0),
                chaos: hit(base.damage.chaos, self.damage.chaos, 1.0),
            },
            speed: round(1000.0 / attack_time, 2),
            crit: round((base.crit_chance + self.crit) * (1.0 + self.increased_crit / 100.0), 2),
        }
    }
}

/// The weapon with its mods and quality.
pub struct Totals {
    pub damage: Damage,
    /// Attacks per second.
    pub speed: f64,
    pub crit: f64,
}

impl Totals {
    pub fn new<'a>(base: &Weapon, quality: u32, lines: impl Iterator<Item = &'a str>) -> Self {
        let mut local = LocalMods::default();
        for line in lines {
            local.add(line);
        }
        local.apply_to(base, quality)
    }

    fn per_second(&self, [low, high]: [f64; 2]) -> f64 {
        (low + high) / 2.0 * self.speed
    }

    pub fn physical_dps(&self) -> f64 {
        self.per_second(self.damage.physical)
    }

    pub fn elemental_dps(&self) -> f64 {
        [self.damage.fire, self.damage.cold, self.damage.lightning]
            .map(|hit| self.per_second(hit))
            .iter()
            .sum()
    }

    pub fn chaos_dps(&self) -> f64 {
        self.per_second(self.damage.chaos)
    }

    pub fn dps(&self) -> f64 {
        self.physical_dps() + self.elemental_dps() + self.chaos_dps()
    }
}

/// `search` is false for uniques. They are found by name, so nothing starts checked, and their mods stay as they are.
/// Otherwise the mods behind the stats start unchecked.
pub fn stats(base: &Weapon, quality: u32, search: bool, mods: &mut [ItemMod]) -> Vec<WeaponStat> {
    let mut local = LocalMods::default();
    let mut has_crit_affix = false;
    for m in mods {
        let mut changes = false;
        for line in &m.lines {
            changes |= local.add(line);
        }
        if changes && search && m.kind.is_affix() {
            m.in_weapon_stats = true;
            m.selected = false;
            has_crit_affix |= m.lines[0].contains("Critical Hit Chance");
        }
    }

    let weapon = local.apply_to(base, quality);
    let Totals { speed, crit, .. } = weapon;
    let (physical, elemental, total) = (weapon.physical_dps(), weapon.elemental_dps(), weapon.dps());

    [
        (WeaponStatKind::TotalDps, total, 0, true),
        (
            WeaponStatKind::PhysicalDps,
            physical,
            0,
            physical >= total * PHYSICAL_SHARE,
        ),
        (
            WeaponStatKind::ElementalDps,
            elemental,
            0,
            elemental >= total * ELEMENTAL_SHARE,
        ),
        // Already part of the damage per second.
        (WeaponStatKind::AttacksPerSecond, speed, 2, false),
        (WeaponStatKind::CritChance, crit, 2, has_crit_affix),
    ]
    .into_iter()
    .filter(|(_, value, ..)| *value > 0.0)
    .map(|(kind, value, decimals, selected)| WeaponStat {
        kind,
        value: round(value, decimals),
        min: slightly_below(value, decimals),
        selected: search && selected,
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        data::DATA,
        item::{Item, prepare},
        pob,
    };
    use WeaponStatKind::*;

    fn weapon(rarity: &str, base: &str, lines: &str) -> Item {
        let xml = format!(
            r#"<PathOfBuilding2><Build/><Items><Item id="1">Rarity: {rarity}
A
{base}
{lines}</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items></PathOfBuilding2>"#
        );
        prepare(pob::parse_xml(&xml).unwrap(), &DATA).items.remove(0)
    }

    fn values(item: &Item) -> Vec<(WeaponStatKind, f64)> {
        item.weapon_stats.iter().map(|s| (s.kind, s.value)).collect()
    }

    /// Total, physical, elemental, speed and critical chance as the trade site showed them.
    #[test]
    fn matches_the_trade_site() {
        for (base, lines, expected) in [
            (
                "Storm Dagger",
                "Implicits: 0\nAdds 101 to 166 Chaos damage\n26% increased Critical Hit Chance\n24% increased Attack Speed",
                [400.9, 88.62, 30.6, 2.11, 18.9],
            ),
            (
                "Storm Dagger",
                "Quality: 20\nImplicits: 0\n23% increased Physical Damage\n8% increased Attack Speed\nAdds 82 to 121 Chaos damage\n31% increased Critical Hit Chance\nAdds 21 to 39 Physical Damage",
                [390.08, 176.64, 26.68, 1.84, 19.65],
            ),
            (
                "Storm Dagger",
                "Quality: 20\nImplicits: 0\nAdds 20 to 29 Cold Damage\nAdds 87 to 146 Chaos damage",
                [335.75, 71.4, 66.3, 1.7, 15.0],
            ),
            (
                "Ironwood Greathammer",
                "Implicits: 0\n51% increased Physical Damage\nAdds 2 to 5 Physical Damage\nAdds 21 to 32 Cold Damage\n16% increased Attack Speed",
                [325.13, 292.8, 32.33, 1.22, 5.0],
            ),
            // Corrupted, so its quality of 10% cannot be raised.
            (
                "Ironwood Greathammer",
                "Quality: 10\nImplicits: 0\n66% increased Physical Damage\nAdds 13 to 34 Physical Damage\nAdds 19 to 33 Fire Damage\nCorrupted",
                [319.73, 292.43, 27.3, 1.05, 5.0],
            ),
            // Converted damage still counts as what it was.
            (
                "Fanatic Bow",
                "Quality: 8\nImplicits: 0\nAdds 1 to 360 Lightning Damage\n100% of Lightning Damage Converted to Chaos Damage\n14% increased Attack Speed",
                [408.95, 98.64, 247.29, 1.37, 6.5],
            ),
        ] {
            let kinds = [TotalDps, PhysicalDps, ElementalDps, AttacksPerSecond, CritChance];
            let expected: Vec<_> = kinds
                .into_iter()
                .zip(expected)
                .map(|(kind, v)| (kind, if v > 25.0 { round(v, 0) } else { v }))
                .collect();
            assert_eq!(values(&weapon("RARE", base, lines)), expected, "{base}: {lines}");
        }
    }

    const PAIN_FANG: &str = "Quality: 20
Implicits: 1
Impales inflicted with this Weapon are Electrified
{prefix}{fractured}Adds 1 to 150 Lightning Damage
{prefix}Adds 73 to 119 Chaos damage
{prefix}Adds 69 to 114 Chaos damage
{suffix}{crafted}+2 to Level of all Attack Skills";

    #[test]
    fn replaces_the_mods_behind_the_stats() {
        let item = weapon("RARE", "Storm Dagger", PAIN_FANG);
        let stats: Vec<_> = item.weapon_stats.iter().map(|s| (s.value, s.min, s.selected)).collect();
        assert_eq!(
            stats,
            [
                (543.0, 489.0, true),
                (71.0, 64.0, false),
                (153.0, 138.0, true),
                (1.7, 1.53, false),
                (15.0, 13.5, false)
            ]
        );
        let flags: Vec<_> = item.mods.iter().map(|m| (m.in_weapon_stats, m.selected)).collect();
        assert_eq!(flags, [(false, false), (true, false), (true, false), (false, true)]);
    }

    #[test]
    fn searches_by_critical_chance_only_if_a_mod_raises_it() {
        let item = weapon("RARE", "Honed Dagger", "Implicits: 0\n+3.5% to Critical Hit Chance");
        let crit = item.weapon_stats.last().unwrap();
        assert_eq!((crit.kind, crit.value, crit.selected), (CritChance, 18.5, true));
        assert!(!item.mods[0].selected);
    }

    #[test]
    fn leaves_the_search_for_uniques_alone() {
        let item = weapon("UNIQUE", "Storm Dagger", PAIN_FANG);
        assert_eq!(item.weapon_stats.len(), 5);
        assert!(item.weapon_stats.iter().all(|s| !s.selected));
        assert!(item.mods.iter().all(|m| !m.in_weapon_stats));
    }

    #[test]
    fn shows_only_what_the_weapon_has() {
        let kinds = |base, lines| -> Vec<_> { values(&weapon("RARE", base, lines)).iter().map(|v| v.0).collect() };
        assert_eq!(
            kinds("Honed Dagger", "Implicits: 0"),
            [TotalDps, PhysicalDps, AttacksPerSecond, CritChance]
        );
        assert_eq!(
            kinds(
                "Honed Dagger",
                "Implicits: 0\nNo Physical Damage\nAdds 1 to 9 Fire Damage"
            ),
            [TotalDps, ElementalDps, AttacksPerSecond, CritChance]
        );
        assert_eq!(kinds("Gold Ring", "Implicits: 0\nAdds 1 to 9 Fire Damage"), []);
    }
}
