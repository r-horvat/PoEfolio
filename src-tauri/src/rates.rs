//! Currency rates and gem prices from GGG's public Currency Exchange feed.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::{
    data::DATA,
    error::{AppError, ErrorKind, Result},
};

const FEED: &str = "https://web.poecdn.com/api/currency-exchange/poe2";
const CURRENCY: &str = "Metadata/Items/Currency/";
pub const DIVINE: &str = "divine";

/// Trade site currency name to feed ID (without the prefix).
/// Checked against the art names in the trade site's currency list and the rate order of the tiers.
const CURRENCIES: &[(&str, &str)] = &[
    (DIVINE, "CurrencyModValues"),
    ("exalted", "CurrencyAddModToRare"),
    ("greater-exalted-orb", "CurrencyAddModToRare2"),
    ("perfect-exalted-orb", "CurrencyAddModToRare3"),
    ("chaos", "CurrencyRerollRare"),
    ("greater-chaos-orb", "CurrencyRerollRare2"),
    ("perfect-chaos-orb", "CurrencyRerollRare3"),
    ("regal", "CurrencyUpgradeMagicToRare"),
    ("greater-regal-orb", "CurrencyUpgradeMagicToRare2"),
    ("perfect-regal-orb", "CurrencyUpgradeMagicToRare3"),
    ("transmute", "CurrencyUpgradeToMagic"),
    ("greater-orb-of-transmutation", "CurrencyUpgradeToMagic2"),
    ("perfect-orb-of-transmutation", "CurrencyUpgradeToMagic3"),
    ("aug", "CurrencyAddModToMagic"),
    ("greater-orb-of-augmentation", "CurrencyAddModToMagic2"),
    ("perfect-orb-of-augmentation", "CurrencyAddModToMagic3"),
    ("lesser-jewellers-orb", "CurrencyAddSkillGemSocket3"),
    ("greater-jewellers-orb", "CurrencyAddSkillGemSocket4"),
    ("perfect-jewellers-orb", "CurrencyAddSkillGemSocket5"),
    ("alch", "CurrencyUpgradeToRare"),
    ("vaal", "CurrencyCorrupt"),
    ("annul", "CurrencyRemoveMod"),
    ("chance", "CurrencyUpgradeRandomly"),
    ("mirror", "CurrencyDuplicate"),
    ("hinekoras-lock", "CurrencyHinekorasLock"),
    ("fracturing-orb", "CurrencyFractureRare"),
    ("artificers", "CurrencyAddEquipmentSocket"),
    ("gcp", "CurrencyGemQuality"),
    ("scrap", "CurrencyArmourQuality"),
    ("whetstone", "CurrencyWeaponQuality"),
    ("etcher", "CurrencyMagicQuality"),
    ("bauble", "CurrencyFlaskQuality"),
    ("wisdom", "CurrencyIdentification"),
];

/// Traded volumes by currency pair, stored in both directions.
type Markets<'a> = HashMap<(&'a str, &'a str), (f64, f64)>;

/// Currencies used as a stepping stone when there is no direct market with Divine Orbs.
const VIA: [&str; 2] = ["exalted", "chaos"];

#[derive(Deserialize)]
struct Feed {
    markets: Vec<Market>,
}

#[derive(Deserialize)]
struct Market {
    league: String,
    market_pair: (String, String),
    volume_traded: HashMap<String, f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Rates {
    /// Unix seconds when we fetched the feed. The data itself is up to an hour older.
    pub fetched_at: u64,
    pub leagues: HashMap<String, LeagueRates>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LeagueRates {
    /// Number of traded currency markets, used to list active leagues first.
    pub markets: usize,
    /// Value of one unit in Divine Orbs, by trade site currency name.
    pub divine_value: HashMap<String, f64>,
    /// Average price of the lineage gems traded in that hour in Divine Orbs, by the game's ID.
    pub gems: HashMap<String, f64>,
}

impl Rates {
    pub fn to_divine(&self, league: &str, currency: &str, amount: f64) -> Option<f64> {
        let rate = if currency == DIVINE {
            1.0
        } else {
            *self.leagues.get(league)?.divine_value.get(currency)?
        };
        let value = amount * rate;
        (value.is_finite() && value > 0.0).then_some(value)
    }

    /// Leagues the trade site can search, busiest first.
    pub fn league_names(&self) -> Vec<&str> {
        let mut leagues: Vec<_> = self
            .leagues
            .iter()
            // Private leagues need a login, and "Early Access" only exists in the feed.
            .filter(|(name, _)| !name.contains("(PL") && *name != "Early Access")
            .collect();
        leagues.sort_by(|a, b| b.1.markets.cmp(&a.1.markets).then_with(|| a.0.cmp(b.0)));
        leagues.into_iter().map(|(name, _)| name.as_str()).collect()
    }
}

pub async fn fetch(http: &reqwest::Client, now: u64) -> Result<Rates> {
    let hour = now / 3600 * 3600;
    // Only completed hours are published, and the last one can be a little late.
    for completed in [hour - 3600, hour - 7200] {
        let response = http.get(format!("{FEED}/{completed}")).send().await?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            continue;
        }
        if !response.status().is_success() {
            return Err(AppError::new(
                ErrorKind::Network,
                format!("The currency feed answered with status {}", response.status().as_u16()),
            ));
        }
        let rates = from_feed(&response.bytes().await?, now)?;
        if rates.leagues.is_empty() {
            continue;
        }
        return Ok(rates);
    }
    Err(AppError::new(
        ErrorKind::Network,
        "The currency feed has no recent data",
    ))
}

fn from_feed(json: &[u8], fetched_at: u64) -> Result<Rates> {
    let feed: Feed = serde_json::from_slice(json)?;
    let mut by_league: HashMap<String, Markets> = HashMap::new();
    let names: HashMap<String, &'static str> = CURRENCIES
        .iter()
        .map(|(name, id)| (format!("{CURRENCY}{id}"), *name))
        .collect();
    for market in &feed.markets {
        let (a, b) = (&market.market_pair.0, &market.market_pair.1);
        let volume = |id: &String| market.volume_traded.get(id).copied().unwrap_or(0.0);
        let (Some(&name_a), Some(&name_b)) = (names.get(a), names.get(b)) else {
            continue;
        };
        let (volume_a, volume_b) = (volume(a), volume(b));
        if volume_a > 0.0 && volume_b > 0.0 {
            let league = by_league.entry(market.league.clone()).or_default();
            league.insert((name_a, name_b), (volume_a, volume_b));
            league.insert((name_b, name_a), (volume_b, volume_a));
        }
    }
    let leagues = by_league
        .into_iter()
        .map(|(league, markets)| {
            let divine_value = league_rates(&markets);
            let traded = feed.markets.iter().filter(|m| m.league == league);
            let rates = LeagueRates {
                markets: markets.len() / 2,
                gems: gem_prices(traded, &names, &divine_value),
                divine_value,
            };
            (league, rates)
        })
        .collect();
    Ok(Rates { fetched_at, leagues })
}

/// What was paid for each lineage gem, over all its trades for the usual currencies.
fn gem_prices<'a>(
    markets: impl Iterator<Item = &'a Market>,
    names: &HashMap<String, &'static str>,
    divine_value: &HashMap<String, f64>,
) -> HashMap<String, f64> {
    let mut totals: HashMap<&str, (f64, f64)> = HashMap::new();
    for market in markets {
        let (a, b) = (&market.market_pair.0, &market.market_pair.1);
        let (gem, currency) = if DATA.lineage_gem(a).is_some() { (a, b) } else { (b, a) };
        let volume = |id: &String| market.volume_traded.get(id).copied().unwrap_or(0.0);
        let rate = names
            .get(currency)
            .filter(|name| **name == DIVINE || VIA.contains(name))
            .and_then(|name| divine_value.get(*name));
        if let Some(rate) = rate
            && DATA.lineage_gem(gem).is_some()
            && volume(gem) > 0.0
            && volume(currency) > 0.0
        {
            let (sold, paid) = totals.entry(gem).or_default();
            *sold += volume(gem);
            *paid += volume(currency) * rate;
        }
    }
    totals
        .into_iter()
        .map(|(gem, (sold, paid))| (gem.to_owned(), paid / sold))
        .collect()
}

fn league_rates(markets: &Markets) -> HashMap<String, f64> {
    let direct = |name: &str| markets.get(&(name, DIVINE)).map(|(own, divine)| divine / own);
    CURRENCIES
        .iter()
        .filter_map(|(name, _)| {
            if *name == DIVINE {
                return Some(((*name).to_owned(), 1.0));
            }
            let value = direct(name).or_else(|| {
                VIA.iter()
                    .filter_map(|via| {
                        let (own, other) = markets.get(&(*name, *via))?;
                        let traded = other * direct(via)?;
                        Some((traded, traded / own))
                    })
                    .max_by(|a, b| a.0.total_cmp(&b.0))
                    .map(|(_, value)| value)
            })?;
            Some(((*name).to_owned(), value))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(markets: &[(&str, &str, f64, &str, f64)]) -> Rates {
        let markets: Vec<_> = markets
            .iter()
            .map(|(league, a, va, b, vb)| {
                let (a, b) = (format!("{CURRENCY}{a}"), format!("{CURRENCY}{b}"));
                serde_json::json!({ "league": league, "market_pair": [a, b], "volume_traded": { a: va, b: vb } })
            })
            .collect();
        from_feed(serde_json::json!({ "markets": markets }).to_string().as_bytes(), 1).unwrap()
    }

    #[test]
    fn uses_direct_markets_per_league() {
        let r = feed(&[
            ("L", "CurrencyAddModToRare", 300.0, "CurrencyModValues", 1.0),
            ("HC", "CurrencyModValues", 2.0, "CurrencyAddModToRare", 100.0),
        ]);
        assert_eq!(r.to_divine("L", "exalted", 600.0), Some(2.0));
        assert_eq!(r.to_divine("HC", "exalted", 100.0), Some(2.0));
        assert_eq!(r.to_divine("L", "divine", 3.0), Some(3.0));
    }

    #[test]
    fn goes_through_the_busier_currency() {
        let r = feed(&[
            ("L", "CurrencyAddModToRare", 100.0, "CurrencyModValues", 1.0),
            ("L", "CurrencyRerollRare", 10.0, "CurrencyModValues", 1.0),
            // 0.1 divine per vaal over 1 divine of trades, against 0.2 over 20 divine.
            ("L", "CurrencyCorrupt", 10.0, "CurrencyAddModToRare", 100.0),
            ("L", "CurrencyCorrupt", 100.0, "CurrencyRerollRare", 200.0),
        ]);
        assert_eq!(r.to_divine("L", "vaal", 1.0), Some(0.2));
    }

    #[test]
    fn ignores_untraded_and_unknown() {
        let r = feed(&[
            ("L", "CurrencyAddModToRare", 100.0, "CurrencyModValues", 1.0),
            ("L", "CurrencyCorrupt", 0.0, "CurrencyModValues", 0.0),
        ]);
        assert_eq!(r.to_divine("L", "vaal", 1.0), None);
        assert_eq!(r.to_divine("L", "something-new", 1.0), None);
        assert_eq!(r.to_divine("Other", "exalted", 1.0), None);
        assert_eq!(r.to_divine("L", "exalted", 0.0), None);
    }

    #[test]
    fn averages_what_was_paid_for_gems() {
        let gem = |name: &str| format!("Metadata/Items/Gem/SupportGem{name}");
        let (siege, grasp, call) = (gem("VoranasSiege"), gem("PietysMercy"), gem("AtzirisCall"));
        let currency = |name: &str| format!("{CURRENCY}{name}");
        let (divine, chaos, vaal) = (
            currency("CurrencyModValues"),
            currency("CurrencyRerollRare"),
            currency("CurrencyCorrupt"),
        );
        let market = |league: &str, a: &str, va: f64, b: &str, vb: f64| serde_json::json!({ "league": league, "market_pair": [a, b], "volume_traded": { a: va, b: vb } });
        let json = serde_json::json!({ "markets": [
            market("L", &chaos, 200.0, &divine, 10.0),
            market("L", &siege, 9.0, &divine, 324.0),
            market("L", &chaos, 920.0, &siege, 1.0),
            market("L", &chaos, 60.0, &grasp, 30.0),
            // Not for a usual currency, not traded, and not a lineage gem.
            market("L", &vaal, 500.0, &grasp, 1.0),
            market("L", &call, 0.0, &divine, 0.0),
            market("L", "Metadata/Items/Gems/SkillGemUncut20", 1.0, &divine, 1.0),
            market("Other", &chaos, 10.0, &divine, 1.0),
        ] });
        let rates = from_feed(json.to_string().as_bytes(), 1).unwrap();
        // (324 + 920 / 20) / 10 and 2 / 20.
        assert_eq!(rates.leagues["L"].gems, HashMap::from([(siege, 37.0), (grasp, 0.1)]));
        assert!(rates.leagues["Other"].gems.is_empty());
    }

    #[test]
    fn lists_searchable_leagues_busiest_first() {
        let pair = |l| (l, "CurrencyAddModToRare", 100.0, "CurrencyModValues", 1.0);
        let r = feed(&[
            pair("Standard"),
            pair("New League"),
            ("New League", "CurrencyRerollRare", 10.0, "CurrencyModValues", 1.0),
            pair("Early Access"),
            pair("Mine (PL123)"),
        ]);
        assert_eq!(r.league_names(), ["New League", "Standard"]);
    }
}
