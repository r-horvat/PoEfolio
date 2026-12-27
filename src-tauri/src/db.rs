//! SQLite cache for rates and search results, so a restart does not cost new requests.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};

use crate::{error::Result, rates::Rates, trade::Listings};

/// Search results older than this are deleted at startup.
const KEEP_SECS: u64 = 24 * 3600;

pub struct Db(Connection);

impl Db {
    pub fn open(path: &Path, now: u64) -> Result<Self> {
        Self::prepare(Connection::open(path)?, now)
    }

    fn prepare(db: Connection, now: u64) -> Result<Self> {
        let version: i64 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version < 1 {
            db.execute_batch(
                "BEGIN;
                 CREATE TABLE rates (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);
                 -- When the trade site accepts requests again after refusing some, in Unix seconds.
                 CREATE TABLE trade_pause (id INTEGER PRIMARY KEY CHECK (id = 1), until INTEGER NOT NULL);
                 CREATE TABLE searches (
                     league TEXT NOT NULL,
                     query TEXT NOT NULL,
                     data TEXT NOT NULL,
                     fetched_at INTEGER NOT NULL,
                     PRIMARY KEY (league, query)
                 );
                 PRAGMA user_version = 1;
                 COMMIT;",
            )?;
        }
        db.execute(
            "DELETE FROM searches WHERE fetched_at < ?1",
            [now.saturating_sub(KEEP_SECS) as i64],
        )?;
        Ok(Self(db))
    }

    /// Unreadable cache rows count as missing; they are replaced by the next fetch.
    pub fn rates(&self) -> Result<Option<Rates>> {
        let data: Option<String> = self
            .0
            .query_row("SELECT data FROM rates WHERE id = 1", [], |row| row.get(0))
            .optional()?;
        Ok(data.and_then(|d| serde_json::from_str(&d).ok()))
    }

    pub fn save_rates(&self, rates: &Rates) -> Result<()> {
        self.0.execute(
            "INSERT OR REPLACE INTO rates (id, data) VALUES (1, ?1)",
            [serde_json::to_string(rates)?],
        )?;
        Ok(())
    }

    pub fn trade_pause_until(&self) -> Result<u64> {
        let until: Option<i64> = self
            .0
            .query_row("SELECT until FROM trade_pause WHERE id = 1", [], |row| row.get(0))
            .optional()?;
        Ok(until.map_or(0, |u| u as u64))
    }

    pub fn save_trade_pause(&self, until: u64) -> Result<()> {
        self.0.execute(
            "INSERT OR REPLACE INTO trade_pause (id, until) VALUES (1, ?1)",
            [until as i64],
        )?;
        Ok(())
    }

    /// Returns the listings and when they were fetched, if that was after `not_before`.
    pub fn listings(&self, league: &str, query: &str, not_before: u64) -> Result<Option<(Listings, u64)>> {
        let row: Option<(String, i64)> = self
            .0
            .query_row(
                "SELECT data, fetched_at FROM searches WHERE league = ?1 AND query = ?2 AND fetched_at >= ?3",
                params![league, query, not_before as i64],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        Ok(row.and_then(|(data, at)| Some((serde_json::from_str(&data).ok()?, at as u64))))
    }

    pub fn save_listings(&self, league: &str, query: &str, listings: &Listings, now: u64) -> Result<()> {
        self.0.execute(
            "INSERT OR REPLACE INTO searches (league, query, data, fetched_at) VALUES (?1, ?2, ?3, ?4)",
            params![league, query, serde_json::to_string(listings)?, now as i64],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trade::Listing;

    #[test]
    fn stores_and_expires_searches() {
        let db = Db::prepare(Connection::open_in_memory().unwrap(), 0).unwrap();
        let found = Listings {
            total: 1,
            cheapest: vec![Listing {
                amount: Some(1.0),
                currency: Some("divine".into()),
                posted: Some("2026-12-26T08:41:19Z".into()),
            }],
        };
        db.save_listings("L", "q", &found, 100).unwrap();
        assert_eq!(db.listings("L", "q", 100).unwrap(), Some((found, 100)));
        assert_eq!(db.listings("L", "q", 101).unwrap(), None);
        assert_eq!(db.listings("Other", "q", 0).unwrap(), None);

        let db = Db::prepare(db.0, 100 + KEEP_SECS + 1).unwrap();
        assert_eq!(db.listings("L", "q", 0).unwrap(), None);
    }

    #[test]
    fn stores_rates_once() {
        let db = Db::prepare(Connection::open_in_memory().unwrap(), 0).unwrap();
        assert_eq!(db.rates().unwrap(), None);
        for fetched_at in [1, 2] {
            db.save_rates(&Rates {
                fetched_at,
                leagues: Default::default(),
            })
            .unwrap();
        }
        assert_eq!(db.rates().unwrap().unwrap().fetched_at, 2);
    }

    #[test]
    fn remembers_a_pause() {
        let db = Db::prepare(Connection::open_in_memory().unwrap(), 0).unwrap();
        assert_eq!(db.trade_pause_until().unwrap(), 0);
        db.save_trade_pause(500).unwrap();
        assert_eq!(db.trade_pause_until().unwrap(), 500);
    }
}
