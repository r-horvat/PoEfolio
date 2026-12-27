//! Price rule: median of the cheapest listings, each converted to Divine Orbs.

use serde::Serialize;

use crate::{
    rates::Rates,
    trade::{Listing, Listings},
};

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Price {
    /// `None` when no listing has a price we can convert.
    pub median_divine: Option<f64>,
    /// Converted listings, cheapest first.
    pub listings: Vec<ConvertedListing>,
    /// Listings left out: no price, or a currency without a known rate.
    pub skipped: Vec<Listing>,
    /// How many items match the search on the trade site.
    pub total: u64,
    /// Unix seconds of the search.
    pub fetched_at: u64,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertedListing {
    pub amount: f64,
    pub currency: String,
    pub divine: f64,
    pub posted: Option<String>,
}

pub fn evaluate(found: Listings, league: &str, rates: Option<&Rates>, fetched_at: u64) -> Price {
    let (mut listings, mut skipped) = (Vec::new(), Vec::new());
    for listing in found.cheapest {
        let converted = match (listing.amount, &listing.currency) {
            (Some(amount), Some(currency)) => {
                rates
                    .and_then(|r| r.to_divine(league, currency, amount))
                    .map(|divine| ConvertedListing {
                        amount,
                        currency: currency.clone(),
                        divine,
                        posted: listing.posted.clone(),
                    })
            }
            _ => None,
        };
        match converted {
            Some(c) => listings.push(c),
            None => skipped.push(listing),
        }
    }
    listings.sort_by(|a, b| a.divine.total_cmp(&b.divine));
    let values: Vec<f64> = listings.iter().map(|l| l.divine).collect();
    Price {
        median_divine: median(&values),
        listings,
        skipped,
        total: found.total,
        fetched_at,
    }
}

fn median(sorted: &[f64]) -> Option<f64> {
    let mid = sorted.len() / 2;
    match sorted.len() {
        0 => None,
        n if n % 2 == 1 => Some(sorted[mid]),
        _ => Some((sorted[mid - 1] + sorted[mid]) / 2.0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rates::LeagueRates;

    fn rates() -> Rates {
        let divine_value = [("exalted".to_owned(), 0.01)].into();
        Rates {
            fetched_at: 0,
            leagues: [(
                "L".to_owned(),
                LeagueRates {
                    markets: 1,
                    gems: Default::default(),
                    divine_value,
                },
            )]
            .into(),
        }
    }

    fn found(prices: &[(f64, &str)]) -> Listings {
        let cheapest = prices
            .iter()
            .map(|(a, c)| Listing {
                amount: Some(*a),
                currency: Some((*c).to_owned()),
                posted: None,
            })
            .collect();
        Listings { total: 99, cheapest }
    }

    #[test]
    fn averages_the_fifth_and_sixth_of_ten() {
        let ten: Vec<_> = (1..=10).map(|n| (f64::from(n), "divine")).collect();
        assert_eq!(evaluate(found(&ten), "L", Some(&rates()), 0).median_divine, Some(5.5));
    }

    #[test]
    fn sorts_after_converting() {
        let p = evaluate(
            found(&[(1.0, "divine"), (50.0, "exalted"), (3.0, "divine")]),
            "L",
            Some(&rates()),
            0,
        );
        assert_eq!(p.listings.iter().map(|l| l.divine).collect::<Vec<_>>(), [0.5, 1.0, 3.0]);
        assert_eq!(p.median_divine, Some(1.0));
    }

    #[test]
    fn skips_what_it_cannot_convert() {
        let mut f = found(&[(2.0, "divine"), (1.0, "odd-shard")]);
        f.cheapest.push(Listing {
            amount: None,
            currency: None,
            posted: None,
        });
        let p = evaluate(f, "L", Some(&rates()), 0);
        assert_eq!((p.median_divine, p.listings.len(), p.skipped.len()), (Some(2.0), 1, 2));
    }

    #[test]
    fn no_listings_is_no_price_not_zero() {
        assert_eq!(evaluate(found(&[]), "L", Some(&rates()), 0).median_divine, None);
    }

    #[test]
    fn without_rates_everything_is_shown_as_unconverted() {
        let p = evaluate(found(&[(5.0, "exalted")]), "L", None, 0);
        assert_eq!((p.median_divine, p.skipped.len()), (None, 1));
    }
}
