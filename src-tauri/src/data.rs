//! Game data bundled with the app. Built by `tools/update-data.mjs`.

use std::{collections::HashMap, sync::LazyLock};

use serde::Deserialize;

pub static DATA: LazyLock<GameData> = LazyLock::new(GameData::load);

#[derive(Deserialize)]
struct Matcher {
    text: String,
    /// The number a wording without digits stands for ("an additional" = 1).
    value: Option<f64>,
    /// The wording is the opposite of the stat ("reduced" for an "increased" stat).
    #[serde(default)]
    negate: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stat {
    matchers: Vec<Matcher>,
    /// Mod type ("explicit", "rune", ...) to trade stat ID.
    ids: HashMap<String, String>,
    #[serde(default)]
    lower_is_better: bool,
    #[serde(default)]
    inverted: bool,
    /// Item categories or unique names. Set when another stat with the same text applies to all other items.
    on: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct ItemEntry {
    name: String,
    #[serde(default)]
    unique: bool,
    category: Option<String>,
    /// Inventory cells, width and height. Set for bases only.
    size: Option<[u8; 2]>,
    /// What decides which affixes can roll on it. Set for bases only.
    #[serde(default)]
    tags: Vec<String>,
    /// Set for bases that can attack, so not for wands, staves and sceptres.
    weapon: Option<Weapon>,
    icon: Option<String>,
    /// By the game's ID, for bases that share their name but look different.
    #[serde(default)]
    icons: HashMap<String, String>,
}

/// A weapon base without any mods.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Weapon {
    /// Milliseconds.
    pub attack_time: f64,
    pub crit_chance: f64,
    pub damage: Damage,
}

/// Lowest and highest hit by damage type.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Damage {
    pub physical: [f64; 2],
    pub fire: [f64; 2],
    pub cold: [f64; 2],
    pub lightning: [f64; 2],
    pub chaos: [f64; 2],
}

pub struct GameData {
    stats: Vec<Stat>,
    stats_by_text: HashMap<String, Vec<usize>>,
    trade_ids_by_text: HashMap<String, Vec<String>>,
    bases: HashMap<String, ItemEntry>,
    unique_icons: HashMap<String, String>,
    /// Runes, soul cores and everything else that fits into sockets.
    socketable_icons: HashMap<String, String>,
    /// By the game's ID, which build codes and the currency feed use too.
    lineage_gems: HashMap<String, Gem>,
}

#[derive(Debug)]
pub struct Gem {
    pub name: String,
    pub icon: String,
}

/// What the lookup needs to know about the item to tell local from global stats.
#[derive(Debug, Clone, Copy)]
pub struct ItemContext<'a> {
    pub category: Option<&'a str>,
    pub rarity: &'a str,
    pub name: &'a str,
}

#[derive(Debug, Clone, PartialEq)]
pub struct StatMatch {
    pub trade_id: String,
    pub negate: bool,
    pub inverted: bool,
    pub lower_is_better: bool,
    /// Value for wordings that contain no number themselves.
    pub implied_value: Option<f64>,
}

impl GameData {
    fn load() -> Self {
        let stats: Vec<Stat> =
            serde_json::from_str(include_str!("../data/stats.json")).expect("bundled stats.json is valid");
        let trade: Vec<(String, String)> =
            serde_json::from_str(include_str!("../data/trade-stats.json")).expect("bundled trade-stats.json is valid");
        let items: Vec<ItemEntry> =
            serde_json::from_str(include_str!("../data/items.json")).expect("bundled items.json is valid");
        let socketables: Vec<(String, String)> =
            serde_json::from_str(include_str!("../data/socketables.json")).expect("bundled socketables.json is valid");
        let gems: Vec<(String, String, String)> = serde_json::from_str(include_str!("../data/lineage-gems.json"))
            .expect("bundled lineage-gems.json is valid");

        let mut stats_by_text: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, stat) in stats.iter().enumerate() {
            for matcher in &stat.matchers {
                stats_by_text.entry(matcher.text.to_lowercase()).or_default().push(i);
            }
        }
        let mut trade_ids_by_text: HashMap<String, Vec<String>> = HashMap::new();
        for (id, text) in trade {
            trade_ids_by_text.entry(text.to_lowercase()).or_default().push(id);
        }
        let mut bases = HashMap::new();
        let mut unique_icons = HashMap::new();
        for item in items {
            if !item.unique {
                bases.entry(item.name.to_lowercase()).or_insert(item);
            } else if let Some(icon) = item.icon {
                unique_icons.entry(item.name.to_lowercase()).or_insert(icon);
            }
        }
        Self {
            stats,
            stats_by_text,
            trade_ids_by_text,
            bases,
            unique_icons,
            socketable_icons: socketables
                .into_iter()
                .map(|(name, icon)| (name.to_lowercase(), icon))
                .collect(),
            lineage_gems: gems
                .into_iter()
                .map(|(id, name, icon)| (id, Gem { name, icon }))
                .collect(),
        }
    }

    /// Finds the trade stat for text whose rolled numbers are replaced by `#`.
    pub fn find_stat(&self, text: &str, mod_type: &str, item: ItemContext) -> Option<StatMatch> {
        let key = text.to_lowercase();
        let candidates: Vec<&Stat> = self
            .stats_by_text
            .get(&key)?
            .iter()
            .map(|&i| &self.stats[i])
            .filter(|s| s.ids.contains_key(mod_type))
            .collect();
        let meant_for_item = |s: &&&Stat| {
            s.on.as_ref()
                .is_some_and(|on| on.iter().any(|o| Some(o.as_str()) == item.category || o == item.name))
        };
        let stat = candidates
            .iter()
            .find(meant_for_item)
            .or_else(|| candidates.iter().find(|s| s.on.is_none()))
            .or(candidates.first())?;
        let matcher = stat.matchers.iter().find(|m| m.text.to_lowercase() == key)?;
        Some(StatMatch {
            trade_id: stat.ids.get(mod_type)?.clone(),
            negate: matcher.negate,
            inverted: stat.inverted,
            lower_is_better: stat.lower_is_better,
            implied_value: matcher.value,
        })
    }

    /// Fallback: the trade site's own list, by exact text and mod type.
    pub fn find_trade_text(&self, text: &str, mod_type: &str) -> Option<StatMatch> {
        let id = self
            .trade_ids_by_text
            .get(&text.to_lowercase())?
            .iter()
            .find(|id| id.split('.').next() == Some(mod_type))?;
        Some(StatMatch {
            trade_id: id.clone(),
            negate: false,
            inverted: false,
            lower_is_better: false,
            implied_value: None,
        })
    }

    pub fn base_category(&self, base: &str) -> Option<&str> {
        self.bases.get(&base.to_lowercase())?.category.as_deref()
    }

    pub fn base_size(&self, base: &str) -> Option<[u8; 2]> {
        self.bases.get(&base.to_lowercase())?.size
    }

    pub fn base_tags(&self, base: &str) -> &[String] {
        self.bases.get(&base.to_lowercase()).map_or(&[], |b| &b.tags)
    }

    pub fn base_weapon(&self, base: &str) -> Option<&Weapon> {
        self.bases.get(&base.to_lowercase())?.weapon.as_ref()
    }

    /// `None` for all other gems.
    pub fn lineage_gem(&self, id: &str) -> Option<&Gem> {
        self.lineage_gems.get(id)
    }

    pub fn socketable_icon(&self, name: &str) -> Option<&str> {
        self.socketable_icons.get(&name.to_lowercase()).map(String::as_str)
    }

    pub fn icon(&self, unique_name: Option<&str>, base: &str, base_id: Option<&str>) -> Option<&str> {
        unique_name
            .and_then(|n| self.unique_icons.get(&n.to_lowercase()))
            .or_else(|| {
                let base = self.bases.get(&base.to_lowercase())?;
                base_id.and_then(|id| base.icons.get(id)).or(base.icon.as_ref())
            })
            .map(String::as_str)
    }

    #[cfg(test)]
    pub fn icons(&self) -> impl Iterator<Item = &str> {
        let bases = self.bases.values().flat_map(|b| b.icon.iter().chain(b.icons.values()));
        let bases = bases.map(String::as_str);
        bases.chain(self.unique_icons.values().map(String::as_str))
    }

    /// Finds the base inside a magic or normal item name, e.g. "Thawing Charm of the Apprentice".
    pub fn base_in_name(&self, name: &str) -> Option<&str> {
        let words: Vec<&str> = name.split_whitespace().collect();
        // Longest first, so "Ultimate Life Flask" wins over a shorter base inside it.
        (1..=words.len()).rev().find_map(|len| {
            words
                .windows(len)
                .find_map(|w| self.bases.get(&w.join(" ").to_lowercase()).map(|b| b.name.as_str()))
        })
    }
}
