//! The user's own builds. Apart from the cache, so that deleting the cache never loses them.
//!
//! `state` holds ticks, filters and prices. Only the UI reads it, so here it is plain text.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, Result};

const NAME_IN_USE: &str = "There is already a build with this name";

pub struct Builds(Connection);

/// The open build with all changes, also those the user has not saved.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// The saved build it belongs to, if any.
    pub build_id: Option<i64>,
    pub code: String,
    pub state: String,
}

/// What the list of saved builds shows.
#[derive(Debug, PartialEq, Serialize)]
pub struct BuildInfo {
    id: i64,
    name: String,
    level: u32,
    class: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct NewBuild {
    name: String,
    level: u32,
    class: String,
    code: String,
    state: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct StoredBuild {
    code: String,
    state: String,
}

impl Builds {
    pub fn open(path: &Path) -> Result<Self> {
        Self::prepare(Connection::open(path)?)
    }

    fn prepare(db: Connection) -> Result<Self> {
        let version: i64 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version < 1 {
            db.execute_batch(
                "BEGIN;
                 CREATE TABLE builds (
                     id INTEGER PRIMARY KEY,
                     name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                     level INTEGER NOT NULL,
                     class TEXT NOT NULL,
                     code TEXT NOT NULL,
                     state TEXT NOT NULL
                 );
                 CREATE TABLE session (
                     id INTEGER PRIMARY KEY CHECK (id = 1),
                     build_id INTEGER,
                     code TEXT NOT NULL,
                     state TEXT NOT NULL
                 );
                 PRAGMA user_version = 1;
                 COMMIT;",
            )?;
        }
        Ok(Self(db))
    }

    pub fn session(&self) -> Result<Option<Session>> {
        let read = |row: &rusqlite::Row| {
            Ok(Session {
                build_id: row.get(0)?,
                code: row.get(1)?,
                state: row.get(2)?,
            })
        };
        Ok(self
            .0
            .query_row("SELECT build_id, code, state FROM session", [], read)
            .optional()?)
    }

    pub fn save_session(&self, session: Option<&Session>) -> Result<()> {
        match session {
            Some(s) => self.0.execute(
                "INSERT OR REPLACE INTO session (id, build_id, code, state) VALUES (1, ?1, ?2, ?3)",
                params![s.build_id, s.code, s.state],
            )?,
            None => self.0.execute("DELETE FROM session", [])?,
        };
        Ok(())
    }

    pub fn list(&self) -> Result<Vec<BuildInfo>> {
        let mut query = self
            .0
            .prepare("SELECT id, name, level, class FROM builds ORDER BY name COLLATE NOCASE")?;
        let rows = query.query_map([], |row| {
            Ok(BuildInfo {
                id: row.get(0)?,
                name: row.get(1)?,
                level: row.get(2)?,
                class: row.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn get(&self, id: i64) -> Result<Option<StoredBuild>> {
        let read = |row: &rusqlite::Row| {
            Ok(StoredBuild {
                code: row.get(0)?,
                state: row.get(1)?,
            })
        };
        Ok(self
            .0
            .query_row("SELECT code, state FROM builds WHERE id = ?1", [id], read)
            .optional()?)
    }

    /// Never replaces another build. Names that differ only in upper and lower case count as the same.
    pub fn add(&self, build: &NewBuild) -> Result<i64> {
        let added = self.0.execute(
            "INSERT INTO builds (name, level, class, code, state) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (name) DO NOTHING",
            params![build.name, build.level, build.class, build.code, build.state],
        )?;
        if added == 0 {
            return Err(AppError::input(NAME_IN_USE));
        }
        Ok(self.0.last_insert_rowid())
    }

    pub fn rename(&self, id: i64, name: &str) -> Result<()> {
        let renamed = self
            .0
            .execute("UPDATE OR IGNORE builds SET name = ?2 WHERE id = ?1", params![id, name])?;
        if renamed == 0 {
            return Err(AppError::input(NAME_IN_USE));
        }
        Ok(())
    }

    pub fn delete(&self, id: i64) -> Result<()> {
        self.0.execute("DELETE FROM builds WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn update(&self, id: i64, state: &str) -> Result<()> {
        self.0
            .execute("UPDATE builds SET state = ?2 WHERE id = ?1", params![id, state])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build(name: &str) -> NewBuild {
        NewBuild {
            name: name.into(),
            level: 90,
            class: "Stormweaver".into(),
            code: "code".into(),
            state: "{}".into(),
        }
    }

    #[test]
    fn keeps_one_session() {
        let db = Builds::prepare(Connection::open_in_memory().unwrap()).unwrap();
        assert_eq!(db.session().unwrap(), None);
        for state in ["first", "second"] {
            let session = Session {
                build_id: Some(3),
                code: "code".into(),
                state: state.into(),
            };
            db.save_session(Some(&session)).unwrap();
            assert_eq!(db.session().unwrap(), Some(session));
        }
        // Opening the file again keeps everything.
        let db = Builds::prepare(db.0).unwrap();
        assert_eq!(db.session().unwrap().unwrap().state, "second");
        db.save_session(None).unwrap();
        assert_eq!(db.session().unwrap(), None);
    }

    #[test]
    fn saves_builds_under_unique_names() {
        let db = Builds::prepare(Connection::open_in_memory().unwrap()).unwrap();
        let storm = db.add(&build("storm")).unwrap();
        db.add(&build("Bow")).unwrap();
        assert!(db.add(&build("STORM")).is_err());
        let names: Vec<_> = db.list().unwrap().into_iter().map(|b| b.name).collect();
        assert_eq!(names, ["Bow", "storm"]);

        db.update(storm, "new").unwrap();
        assert_eq!(db.get(storm).unwrap().unwrap().state, "new");
        assert_eq!(db.get(99).unwrap(), None);
    }

    #[test]
    fn renames_and_deletes_only_the_chosen_build() {
        let db = Builds::prepare(Connection::open_in_memory().unwrap()).unwrap();
        let storm = db.add(&build("Storm")).unwrap();
        let bow = db.add(&build("Bow")).unwrap();
        let names = || -> Vec<_> { db.list().unwrap().into_iter().map(|b| b.name).collect() };
        assert!(db.rename(storm, "bow").is_err());
        assert_eq!(names(), ["Bow", "Storm"]);
        // Its own name in other letters is no conflict.
        db.rename(storm, "STORM").unwrap();
        db.rename(bow, "Archer").unwrap();
        assert_eq!(names(), ["Archer", "STORM"]);
        db.delete(storm).unwrap();
        assert_eq!(names(), ["Archer"]);
    }
}
