use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_store::StoreExt;
use tokio::sync::Notify;

use crate::{
    builds::{BuildInfo, Builds, NewBuild, Session, StoredBuild},
    data::DATA,
    db::Db,
    error::{AppError, ErrorKind, Result},
    item::{self, Build},
    pob,
    pricing::{self, Price},
    rates::{self, Rates},
    trade::{Progress, Search, TradeClient},
};

const SETTINGS_FILE: &str = "settings.json";
const SETTINGS_KEY: &str = "settings";
/// After a failed refresh, wait this long before trying the feed again.
const RATES_RETRY_SECS: u64 = 60;

pub struct AppState {
    http: reqwest::Client,
    db: Mutex<Db>,
    rates: tokio::sync::Mutex<RatesState>,
    trade: tokio::sync::Mutex<TradeClient>,
    cancel: Notify,
}

#[derive(Default)]
struct RatesState {
    rates: Option<Rates>,
    failure: Option<(u64, String)>,
}

/// Which of the listings found for an item gives its price.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PriceBasis {
    #[default]
    Minimum,
    Median,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub league: Option<String>,
    /// The open build of version 1.0. Newer ones keep it in `Builds`.
    pub last_code: Option<String>,
    /// Width of the equipment side in percent.
    pub split_percent: f64,
    /// Height of the search filters in the item panel in percent.
    pub panel_split_percent: f64,
    pub price_basis: PriceBasis,
    pub rates_max_age_minutes: u64,
    pub prices_max_age_minutes: u64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            league: None,
            last_code: None,
            split_percent: 60.0,
            panel_split_percent: 60.0,
            price_basis: PriceBasis::default(),
            rates_max_age_minutes: 60,
            prices_max_age_minutes: 30,
        }
    }
}

impl Settings {
    /// The file can be edited by hand, so its numbers are not trusted.
    fn checked(mut self) -> Self {
        self.split_percent = self.split_percent.clamp(30.0, 70.0);
        self.panel_split_percent = self.panel_split_percent.clamp(20.0, 85.0);
        self.rates_max_age_minutes = self.rates_max_age_minutes.clamp(10, 24 * 60);
        self.prices_max_age_minutes = self.prices_max_age_minutes.clamp(5, 24 * 60);
        self
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RatesInfo {
    fetched_at: Option<u64>,
    leagues: Vec<LeagueInfo>,
    /// Why the last refresh failed. Older rates stay in use.
    warning: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LeagueInfo {
    name: String,
    exalted_per_divine: Option<f64>,
    chaos_per_divine: Option<f64>,
    /// Often unknown outside the main league, because few are sold there.
    divine_per_mirror: Option<f64>,
    /// Prices of the lineage gems in Divine Orbs, by the game's ID.
    gems: HashMap<String, f64>,
}

impl AppState {
    pub fn new(http: reqwest::Client, db: Db) -> Result<Self> {
        let rates = RatesState {
            rates: db.rates()?,
            failure: None,
        };
        let mut trade = TradeClient::new(http.clone());
        trade.pause(Duration::from_secs(db.trade_pause_until()?.saturating_sub(unix_now())));
        Ok(Self {
            trade: tokio::sync::Mutex::new(trade),
            http,
            db: Mutex::new(db),
            rates: tokio::sync::Mutex::new(rates),
            cancel: Notify::new(),
        })
    }

    fn db<T>(&self, action: impl FnOnce(&Db) -> Result<T>) -> Result<T> {
        action(&self.db.lock().unwrap_or_else(|poisoned| poisoned.into_inner()))
    }

    /// Current rates, refreshed when they are too old. A failed refresh keeps the old ones.
    async fn rates(&self, settings: &Settings) -> (Option<Rates>, Option<String>) {
        let mut state = self.rates.lock().await;
        let now = unix_now();
        let fresh = |r: &Rates| now.saturating_sub(r.fetched_at) < settings.rates_max_age_minutes * 60;
        let just_failed = state
            .failure
            .as_ref()
            .is_some_and(|(at, _)| now.saturating_sub(*at) < RATES_RETRY_SECS);
        if !state.rates.as_ref().is_some_and(fresh) && !just_failed {
            let fetched = rates::fetch(&self.http, now).await.and_then(|r| {
                self.db(|db| db.save_rates(&r))?;
                Ok(r)
            });
            match fetched {
                Ok(r) => {
                    *state = RatesState {
                        rates: Some(r),
                        failure: None,
                    }
                }
                Err(e) => state.failure = Some((now, e.message)),
            }
        }
        (
            state.rates.clone(),
            state.failure.as_ref().map(|(_, message)| message.clone()),
        )
    }
}

pub fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn storage_error(e: impl std::fmt::Display) -> AppError {
    AppError::new(ErrorKind::Storage, format!("Could not access the settings: {e}"))
}

fn read_settings(app: &AppHandle) -> Settings {
    app.store(SETTINGS_FILE)
        .ok()
        .and_then(|s| s.get(SETTINGS_KEY))
        .and_then(|v| serde_json::from_value::<Settings>(v).ok())
        .unwrap_or_default()
        .checked()
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> Settings {
    read_settings(&app)
}

#[tauri::command]
pub fn save_settings(app: AppHandle, settings: Settings) -> Result<()> {
    let store = app.store(SETTINGS_FILE).map_err(storage_error)?;
    store.set(SETTINGS_KEY, serde_json::to_value(settings.checked())?);
    store.save().map_err(storage_error)
}

#[tauri::command(async)]
pub fn import_build(code: String) -> Result<Build> {
    Ok(item::prepare(pob::import(&code)?, &DATA))
}

#[tauri::command]
pub async fn get_rates(app: AppHandle, state: State<'_, AppState>) -> Result<RatesInfo> {
    let (rates, warning) = state.rates(&read_settings(&app)).await;
    let leagues = rates.as_ref().map_or_else(Vec::new, |r| {
        let per_divine = |league: &str, currency: &str| r.to_divine(league, currency, 1.0).map(|v| 1.0 / v);
        r.league_names()
            .into_iter()
            .map(|name| LeagueInfo {
                name: name.to_owned(),
                exalted_per_divine: per_divine(name, "exalted"),
                chaos_per_divine: per_divine(name, "chaos"),
                divine_per_mirror: r.to_divine(name, "mirror", 1.0),
                gems: r.leagues.get(name).map(|l| l.gems.clone()).unwrap_or_default(),
            })
            .collect()
    });
    Ok(RatesInfo {
        fetched_at: rates.map(|r| r.fetched_at),
        leagues,
        warning,
    })
}

/// Prices one item. Calls run one after another, so the UI can simply queue them.
#[tauri::command]
pub async fn price_item(app: AppHandle, state: State<'_, AppState>, search: Search, refresh: bool) -> Result<Price> {
    let settings = read_settings(&app);
    let query = search.query().to_string();
    let work = async {
        // Lock first: an identical search waiting behind another one then finds its result in the cache.
        let mut trade = state.trade.lock().await;
        let (rates, _) = state.rates(&settings).await;
        let not_before = unix_now().saturating_sub(settings.prices_max_age_minutes * 60);
        let cached = if refresh {
            None
        } else {
            state.db(|db| db.listings(&search.league, &query, not_before))?
        };
        let (found, at) = match cached {
            Some(hit) => hit,
            None => {
                let report = |progress: Progress| {
                    let _ = match progress {
                        Progress::Waiting(wait) => app.emit("trade-wait", wait.as_secs_f64().ceil()),
                        Progress::Usage(usage) => app.emit("trade-usage", usage),
                    };
                };
                let found = trade.cheapest(&search, &report).await;
                if let Err(AppError {
                    retry_after_secs: Some(seconds),
                    ..
                }) = &found
                {
                    state.db(|db| db.save_trade_pause(unix_now() + seconds))?;
                }
                let found = found?;
                let now = unix_now();
                state.db(|db| db.save_listings(&search.league, &query, &found, now))?;
                (found, now)
            }
        };
        Ok(pricing::evaluate(found, &search.league, rates.as_ref(), at))
    };
    tokio::select! {
        result = work => result,
        () = state.cancel.notified() => Err(AppError::new(ErrorKind::Cancelled, "Stopped")),
    }
}

#[tauri::command]
pub fn cancel_pricing(state: State<'_, AppState>) {
    state.cancel.notify_waiters();
}

#[tauri::command]
pub fn open_in_browser(app: AppHandle, search: Search) -> Result<()> {
    app.opener()
        .open_url(search.url(), None::<&str>)
        .map_err(|e| AppError::new(ErrorKind::Storage, format!("Could not open the browser: {e}")))
}

// The commands for builds are not async: they then run one after another, so an older session never replaces a
// newer one.

fn with_builds<T>(builds: &Mutex<Builds>, action: impl FnOnce(&Builds) -> Result<T>) -> Result<T> {
    action(&builds.lock().unwrap_or_else(|poisoned| poisoned.into_inner()))
}

#[tauri::command]
pub fn get_session(builds: State<'_, Mutex<Builds>>) -> Result<Option<Session>> {
    with_builds(&builds, Builds::session)
}

#[tauri::command]
pub fn save_session(builds: State<'_, Mutex<Builds>>, session: Option<Session>) -> Result<()> {
    with_builds(&builds, |b| b.save_session(session.as_ref()))
}

#[tauri::command]
pub fn list_builds(builds: State<'_, Mutex<Builds>>) -> Result<Vec<BuildInfo>> {
    with_builds(&builds, Builds::list)
}

#[tauri::command]
pub fn get_build(builds: State<'_, Mutex<Builds>>, id: i64) -> Result<Option<StoredBuild>> {
    with_builds(&builds, |b| b.get(id))
}

#[tauri::command]
pub fn add_build(builds: State<'_, Mutex<Builds>>, build: NewBuild) -> Result<i64> {
    with_builds(&builds, |b| b.add(&build))
}

#[tauri::command]
pub fn update_build(builds: State<'_, Mutex<Builds>>, id: i64, state: String) -> Result<()> {
    with_builds(&builds, |b| b.update(id, &state))
}

#[tauri::command]
pub fn rename_build(builds: State<'_, Mutex<Builds>>, id: i64, name: String) -> Result<()> {
    with_builds(&builds, |b| b.rename(id, &name))
}

#[tauri::command]
pub fn delete_build(builds: State<'_, Mutex<Builds>>, id: i64) -> Result<()> {
    with_builds(&builds, |b| b.delete(id))
}

/// The regional format chosen in Windows, for example "de-DE". The web view only knows the display language.
#[tauri::command]
pub fn region_format() -> Option<String> {
    #[cfg(windows)]
    return windows_registry::CURRENT_USER
        .open(r"Control Panel\International")
        .and_then(|key| key.get_string("LocaleName"))
        .ok();
    #[cfg(not(windows))]
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_settings_of_older_versions() {
        let settings = |json: &str| serde_json::from_str::<Settings>(json).unwrap();
        let old = settings(r#"{"league":"L","splitPercent":45}"#);
        assert_eq!(
            (old.league.as_deref(), old.price_basis),
            (Some("L"), PriceBasis::Minimum)
        );
        assert_eq!(settings(r#"{"priceBasis":"median"}"#).price_basis, PriceBasis::Median);
    }

    #[cfg(windows)]
    #[test]
    fn reads_the_regional_format() {
        assert!(region_format().is_some_and(|name| !name.is_empty()));
    }
}
