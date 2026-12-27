//! Client for the trade website's search. It is undocumented, so it is used sparingly: no login, no cookies,
//! the site's own request limits, and a clear stop when the site refuses.

use std::{collections::VecDeque, time::Duration};

use reqwest::{Response, StatusCode, header::HeaderMap};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    error::{AppError, ErrorKind, Result},
    pob::Defence,
    weapon::WeaponStatKind,
};

const SITE: &str = "https://www.pathofexile.com";
/// One fetch request returns at most this many listings.
const LISTINGS: usize = 10;
/// Longest wait for a free request slot. Longer ones are penalties, which the user should decide about.
const MAX_WAIT: Duration = Duration::from_secs(330);

/// Added to every period the site reports, because its clock and ours are a network delay apart.
const LATENCY: Duration = Duration::from_secs(2);

/// Requests are spread evenly over limits up to this period. Longer ones only stop the app once they are used up.
const SPREAD_OVER: Duration = Duration::from_secs(5 * 60);

/// Pace until the site has announced its limits. The same as its search limit of 30 in 5 minutes comes down to.
const FIRST_INTERVAL: Duration = Duration::from_secs(10);

/// What to search for, as set up in the item panel.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Search {
    pub league: String,
    pub name: Option<String>,
    pub base: Option<String>,
    pub category: Option<String>,
    pub rarity: Option<String>,
    pub corrupted: Option<bool>,
    pub fractured: Option<bool>,
    pub desecrated: Option<bool>,
    pub sockets_min: Option<u32>,
    pub sockets_max: Option<u32>,
    pub quality_min: Option<u32>,
    #[serde(default)]
    pub defences: Vec<TotalFilter<Defence>>,
    #[serde(default)]
    pub weapon_stats: Vec<TotalFilter<WeaponStatKind>>,
    pub mods: Vec<ModFilter>,
}

/// A value of the whole item, as opposed to one of its mods.
#[derive(Debug, Clone, Deserialize)]
pub struct TotalFilter<Kind> {
    pub kind: Kind,
    pub min: Option<f64>,
    pub max: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModFilter {
    pub trade_id: String,
    pub min: Option<f64>,
    pub max: Option<f64>,
    #[serde(default)]
    pub inverted: bool,
}

/// The parts of a listing we need. Seller data is never read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub amount: Option<f64>,
    pub currency: Option<String>,
    /// When it was posted, as the site writes it, e.g. "2026-12-26T08:41:19Z".
    pub posted: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Listings {
    pub total: u64,
    pub cheapest: Vec<Listing>,
}

impl Search {
    pub fn query(&self) -> Value {
        let mut query = json!({ "status": { "option": "securable" } });
        if let Some(name) = &self.name {
            query["name"] = json!(name);
        }
        if let Some(base) = &self.base {
            query["type"] = json!(base);
        }
        let mods: Vec<Value> = self.mods.iter().map(ModFilter::to_json).collect();
        query["stats"] = json!([{ "type": "and", "filters": mods }]);

        let mut filters = json!({});
        if let Some(category) = &self.category {
            filters["type_filters"]["filters"]["category"]["option"] = json!(category);
        }
        if let Some(rarity) = &self.rarity {
            filters["type_filters"]["filters"]["rarity"]["option"] = json!(rarity.to_lowercase());
        }
        if let Some(range) = range(self.quality_min.map(f64::from), None) {
            filters["type_filters"]["filters"]["quality"] = range;
        }
        // The site expects these as text, not as booleans.
        if let Some(corrupted) = self.corrupted {
            filters["misc_filters"]["filters"]["corrupted"]["option"] = json!(corrupted.to_string());
        }
        if let Some(fractured) = self.fractured {
            filters["misc_filters"]["filters"]["fractured_item"]["option"] = json!(fractured.to_string());
        }
        if let Some(desecrated) = self.desecrated {
            filters["misc_filters"]["filters"]["desecrated"]["option"] = json!(desecrated.to_string());
        }
        if let Some(range) = range(self.sockets_min.map(f64::from), self.sockets_max.map(f64::from)) {
            filters["equipment_filters"]["filters"]["rune_sockets"] = range;
        }
        for defence in &self.defences {
            let id = match defence.kind {
                Defence::Armour => "ar",
                Defence::Evasion => "ev",
                Defence::EnergyShield => "es",
                Defence::RunicWard => "ward",
            };
            if let Some(range) = range(defence.min, defence.max) {
                filters["equipment_filters"]["filters"][id] = range;
            }
        }
        for stat in &self.weapon_stats {
            let id = match stat.kind {
                WeaponStatKind::TotalDps => "dps",
                WeaponStatKind::PhysicalDps => "pdps",
                WeaponStatKind::ElementalDps => "edps",
                WeaponStatKind::AttacksPerSecond => "aps",
                WeaponStatKind::CritChance => "crit",
            };
            if let Some(range) = range(stat.min, stat.max) {
                filters["equipment_filters"]["filters"][id] = range;
            }
        }
        query["filters"] = filters;
        json!({ "query": query, "sort": { "price": "asc" } })
    }

    /// The same search on the website, for the user's own browser.
    pub fn url(&self) -> String {
        format!(
            "{SITE}/trade2/search/poe2/{}?q={}",
            urlencoding::encode(&self.league),
            urlencoding::encode(&self.query().to_string())
        )
    }
}

impl ModFilter {
    fn to_json(&self) -> Value {
        let (min, max) = if self.inverted {
            (self.max.map(|v| -v), self.min.map(|v| -v))
        } else {
            (self.min, self.max)
        };
        match range(min, max) {
            Some(value) => json!({ "id": self.trade_id, "value": value }),
            None => json!({ "id": self.trade_id }),
        }
    }
}

fn range(min: Option<f64>, max: Option<f64>) -> Option<Value> {
    // Whole numbers go out as integers, as the website sends them.
    let number = |v: f64| if v.fract() == 0.0 { json!(v as i64) } else { json!(v) };
    let mut range = serde_json::Map::new();
    if let Some(min) = min {
        range.insert("min".into(), number(min));
    }
    if let Some(max) = max {
        range.insert("max".into(), number(max));
    }
    (!range.is_empty()).then_some(Value::Object(range))
}

/// Requests go through `&mut self`, so there is only ever one at a time.
pub struct TradeClient {
    http: reqwest::Client,
    search_limit: Limiter,
    fetch_limit: Limiter,
    /// Searches and fetches of the last five minutes.
    recent: VecDeque<Duration>,
    /// Earliest time for the next search, so that requests do not come in bursts.
    next_search: Duration,
    /// Set when the site refuses a request. That applies to searches and fetches alike.
    paused_until: Duration,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Search,
    Fetch,
}

/// What the client tells the UI while it works.
pub enum Progress {
    Waiting(Duration),
    Usage(Usage),
}

/// How much of the site's limits is used up.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Usage {
    pub searches: Vec<LimitUsage>,
    pub fetches: Vec<LimitUsage>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LimitUsage {
    pub max: usize,
    pub period_secs: u64,
    /// For every counted request, the milliseconds until it no longer counts.
    pub expires_in: Vec<u64>,
}

type Report<'a> = &'a (dyn Fn(Progress) + Sync);

/// Prints the site's limits and counts in debug builds, to find out why it refused something.
/// Only these headers: nothing about the search or the listings.
fn log_limits(response: &Response) {
    if cfg!(debug_assertions) {
        let limits: Vec<String> = response
            .headers()
            .iter()
            .filter(|(name, _)| name.as_str().starts_with("x-rate-limit") || name.as_str() == "retry-after")
            .map(|(name, value)| format!("{name}={}", value.to_str().unwrap_or("?")))
            .collect();
        eprintln!(
            "trade {} {} {}",
            response.status().as_u16(),
            response.url().path().split('/').nth(3).unwrap_or(""),
            limits.join(" ")
        );
    }
}

#[derive(Deserialize)]
struct SearchResponse {
    id: String,
    result: Vec<String>,
    total: u64,
}

impl TradeClient {
    pub fn new(http: reqwest::Client) -> Self {
        Self {
            http,
            search_limit: Limiter::new(),
            fetch_limit: Limiter::new(),
            recent: VecDeque::new(),
            next_search: Duration::ZERO,
            paused_until: Duration::ZERO,
        }
    }

    /// Continues a pause the site imposed before the app was restarted.
    pub fn pause(&mut self, duration: Duration) {
        self.paused_until = now() + duration;
    }

    /// Runs a search and reads the cheapest listings. `report` is told about every pause and answer.
    pub async fn cheapest(&mut self, search: &Search, report: Report<'_>) -> Result<Listings> {
        let request = self
            .http
            .post(format!(
                "{SITE}/api/trade2/search/poe2/{}",
                urlencoding::encode(&search.league)
            ))
            .json(&search.query());
        let found: SearchResponse = self.send(Kind::Search, request, report).await?;
        if found.result.is_empty() {
            return Ok(Listings {
                total: found.total,
                cheapest: Vec::new(),
            });
        }
        let ids = found
            .result
            .iter()
            .take(LISTINGS)
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join(",");
        let request = self.http.get(format!(
            "{SITE}/api/trade2/fetch/{ids}?query={}&realm=poe2",
            urlencoding::encode(&found.id)
        ));
        let fetched: Value = self.send(Kind::Fetch, request, report).await?;
        Ok(Listings {
            total: found.total,
            cheapest: read_listings(&fetched),
        })
    }

    async fn send<T: serde::de::DeserializeOwned>(
        &mut self,
        kind: Kind,
        request: reqwest::RequestBuilder,
        report: Report<'_>,
    ) -> Result<T> {
        let wait = self.delay(kind, now());
        if wait > MAX_WAIT {
            return Err(AppError::rate_limited(wait.as_secs()));
        }
        if !wait.is_zero() {
            report(Progress::Waiting(wait));
            tokio::time::sleep(wait).await;
        }
        self.sent(kind, now());
        let response = request.send().await?;
        log_limits(&response);
        self.limiter(kind).update(response.headers(), now());
        report(Progress::Usage(self.usage(now())));
        read_response(response, &mut self.paused_until).await
    }

    fn limiter(&mut self, kind: Kind) -> &mut Limiter {
        match kind {
            Kind::Search => &mut self.search_limit,
            Kind::Fetch => &mut self.fetch_limit,
        }
    }

    fn delay(&mut self, kind: Kind, now: Duration) -> Duration {
        let paused = self.paused_until.saturating_sub(now);
        let delay = self.limiter(kind).delay(now).max(paused);
        match kind {
            Kind::Search => delay.max(self.next_search.saturating_sub(now)),
            // Follows its search right away, and the next search waits longer instead.
            Kind::Fetch => delay,
        }
    }

    /// The site has refused everything although each announced limit was kept. It seems to count searches and
    /// fetches together, so both use up time until the next search, at the pace of the stricter limit.
    /// The first requests go twice as fast, so the first prices come soon. Each item then adds a fifth, up to
    /// the full time.
    fn sent(&mut self, kind: Kind, now: Duration) {
        self.limiter(kind).sent(now);
        let interval = self.search_limit.interval().max(self.fetch_limit.interval());
        while self.recent.front().is_some_and(|&t| t + SPREAD_OVER + LATENCY <= now) {
            self.recent.pop_front();
        }
        // An item is a search and a fetch.
        let items = (self.recent.len() / 2).min(5) as u32;
        let cost = interval * (5 + items) / 10;
        self.recent.push_back(now);
        self.next_search = self.next_search.max(now) + cost;
    }

    fn usage(&mut self, now: Duration) -> Usage {
        Usage {
            searches: self.search_limit.usage(now),
            fetches: self.fetch_limit.usage(now),
        }
    }
}

fn read_listings(fetched: &Value) -> Vec<Listing> {
    let entries = fetched["result"].as_array().map(Vec::as_slice).unwrap_or_default();
    // Listings that were sold in the meantime come back as null.
    entries
        .iter()
        .filter(|e| !e.is_null())
        .map(|e| {
            let price = &e["listing"]["price"];
            Listing {
                amount: price["amount"].as_f64(),
                currency: price["currency"].as_str().map(str::to_owned),
                posted: e["listing"]["indexed"].as_str().map(str::to_owned),
            }
        })
        .collect()
}

async fn read_response<T: serde::de::DeserializeOwned>(response: Response, paused_until: &mut Duration) -> Result<T> {
    let status = response.status();
    let headers = response.headers();
    if status == StatusCode::TOO_MANY_REQUESTS {
        let seconds = headers
            .get("retry-after")
            .and_then(|v| v.to_str().ok()?.parse().ok())
            .unwrap_or(60);
        *paused_until = now() + Duration::from_secs(seconds);
        return Err(AppError::rate_limited(seconds));
    }
    let is_json = headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| t.contains("application/json"));
    if status == StatusCode::FORBIDDEN || headers.contains_key("cf-mitigated") || (!is_json && status.is_success()) {
        return Err(AppError::new(
            ErrorKind::Blocked,
            "The trade site does not accept requests from the app right now. Open the search in your browser instead",
        ));
    }
    if status.is_success() {
        return Ok(response.json().await?);
    }
    if status.is_client_error() && is_json {
        let body: Value = response.json().await?;
        let reason = body["error"]["message"].as_str().unwrap_or("no reason given");
        return Err(AppError::new(
            ErrorKind::Rejected,
            format!("The trade site rejected the search: {reason}"),
        ));
    }
    Err(AppError::new(
        ErrorKind::Network,
        format!("The trade site answered with status {}", status.as_u16()),
    ))
}

fn now() -> Duration {
    use std::{sync::LazyLock, time::Instant};
    static START: LazyLock<Instant> = LazyLock::new(Instant::now);
    START.elapsed()
}

/// Allows one request per 5 seconds until the site has answered once, then follows the limits in its headers.
/// Every limit has its own history, because the site also counts requests we did not make, such as the user's own
/// searches from the same address.
struct Limiter {
    rules: Vec<Rule>,
    /// The rules are the site's own.
    known: bool,
    blocked_until: Duration,
}

struct Rule {
    max: usize,
    period: Duration,
    sent: VecDeque<Duration>,
}

impl Limiter {
    fn new() -> Self {
        Self {
            rules: vec![Rule::new(1, Duration::from_secs(5))],
            known: false,
            blocked_until: Duration::ZERO,
        }
    }

    fn delay(&mut self, now: Duration) -> Duration {
        let free_at = self.rules.iter_mut().map(|r| r.free_at(now)).max().unwrap_or(now);
        free_at.max(self.blocked_until).saturating_sub(now)
    }

    /// Time between two requests when they are spread evenly.
    fn interval(&self) -> Duration {
        if !self.known {
            return FIRST_INTERVAL;
        }
        self.rules
            .iter()
            .filter(|r| r.period <= SPREAD_OVER + LATENCY)
            .map(|r| r.period / r.max.max(1) as u32)
            .max()
            .unwrap_or_default()
    }

    /// Nothing before the first answer, because the site's limits are not known yet.
    fn usage(&mut self, now: Duration) -> Vec<LimitUsage> {
        if !self.known {
            return Vec::new();
        }
        self.rules
            .iter_mut()
            .map(|r| {
                r.expire(now);
                LimitUsage {
                    max: r.max,
                    period_secs: r.period.saturating_sub(LATENCY).as_secs(),
                    expires_in: r
                        .sent
                        .iter()
                        .map(|&t| (t + r.period).saturating_sub(now).as_millis() as u64)
                        .collect(),
                }
            })
            .collect()
    }

    fn sent(&mut self, now: Duration) {
        for rule in &mut self.rules {
            rule.sent.push_back(now);
        }
    }

    fn update(&mut self, headers: &HeaderMap, now: Duration) {
        let text = |name: String| headers.get(name).and_then(|v| v.to_str().ok());
        let Some(names) = text("x-rate-limit-rules".into()) else {
            return;
        };
        let mut rules = Vec::new();
        for name in names.split(',').map(|n| n.trim().to_lowercase()) {
            let Some(limits) = text(format!("x-rate-limit-{name}")) else {
                continue;
            };
            let states: Vec<_> = text(format!("x-rate-limit-{name}-state"))
                .map(parse_rules)
                .into_iter()
                .flatten()
                .collect();
            for (i, (max, period, _)) in parse_rules(limits).enumerate() {
                let period = period + LATENCY;
                let known = self.rules.iter().position(|r| r.max == max && r.period == period);
                let mut rule = known.map_or_else(|| Rule::new(max, period), |at| self.rules.swap_remove(at));
                if let Some((used, _, penalty)) = states.get(i) {
                    rule.expire(now);
                    while rule.sent.len() < *used {
                        rule.sent.push_back(now);
                    }
                    self.blocked_until = self.blocked_until.max(now + *penalty);
                }
                rules.push(rule);
            }
        }
        if !rules.is_empty() {
            self.rules = rules;
            self.known = true;
        }
    }
}

impl Rule {
    fn new(max: usize, period: Duration) -> Self {
        Self {
            max,
            period,
            sent: VecDeque::new(),
        }
    }

    fn expire(&mut self, now: Duration) {
        while self.sent.front().is_some_and(|&t| t + self.period <= now) {
            self.sent.pop_front();
        }
    }

    fn free_at(&mut self, now: Duration) -> Duration {
        self.expire(now);
        // Wait until enough old requests have left the window.
        match self.sent.len().checked_sub(self.max.max(1)) {
            Some(i) => self.sent[i] + self.period,
            None => now,
        }
    }
}

/// Parses `max:period:penalty` groups, separated by commas, with times in seconds.
fn parse_rules(text: &str) -> impl Iterator<Item = (usize, Duration, Duration)> {
    text.split(',').filter_map(|rule| {
        let mut parts = rule.trim().split(':').map(|p| p.parse::<u64>().ok());
        let (max, period, penalty) = (parts.next()??, parts.next()??, parts.next()??);
        Some((max as usize, Duration::from_secs(period), Duration::from_secs(penalty)))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: fn(u64) -> Duration = Duration::from_secs;

    fn search() -> Search {
        serde_json::from_value(json!({ "league": "Some League", "mods": [] })).unwrap()
    }

    #[test]
    fn builds_the_query() {
        let s: Search = serde_json::from_value(json!({
            "league": "L", "name": "Coward's Legacy", "base": "Mail Belt", "category": "accessory.belt",
            "rarity": "UNIQUE", "corrupted": true, "fractured": false, "desecrated": true, "socketsMin": 2, "qualityMin": 27,
            "defences": [{ "kind": "energyShield", "min": 280 }, { "kind": "runicWard" }],
            "weaponStats": [{ "kind": "totalDps", "min": 489 }, { "kind": "attacksPerSecond", "min": 1.53, "max": 2 }],
            "mods": [
                { "tradeId": "explicit.stat_1", "min": 5.0, "max": 7.5 },
                { "tradeId": "explicit.stat_2|13" },
                { "tradeId": "explicit.stat_3", "min": 10.0, "inverted": true }
            ]
        }))
        .unwrap();
        assert_eq!(
            s.query(),
            json!({
                "query": {
                    "status": { "option": "securable" }, "name": "Coward's Legacy", "type": "Mail Belt",
                    "stats": [{ "type": "and", "filters": [
                        { "id": "explicit.stat_1", "value": { "min": 5, "max": 7.5 } },
                        { "id": "explicit.stat_2|13" },
                        { "id": "explicit.stat_3", "value": { "max": -10 } }
                    ] }],
                    "filters": {
                        "type_filters": { "filters": { "category": { "option": "accessory.belt" }, "rarity": { "option": "unique" }, "quality": { "min": 27 } } },
                        "misc_filters": { "filters": { "corrupted": { "option": "true" }, "fractured_item": { "option": "false" }, "desecrated": { "option": "true" } } },
                        "equipment_filters": { "filters": { "rune_sockets": { "min": 2 }, "es": { "min": 280 }, "dps": { "min": 489 }, "aps": { "min": 1.53, "max": 2 } } }
                    }
                },
                "sort": { "price": "asc" }
            })
        );
    }

    #[test]
    fn builds_a_browser_link() {
        let url = search().url();
        assert!(
            url.starts_with("https://www.pathofexile.com/trade2/search/poe2/Some%20League?q=%7B"),
            "{url}"
        );
        assert!(!url.contains(' ') && !url.contains('"'));
    }

    #[test]
    fn reads_only_prices_and_times() {
        let fetched = json!({ "result": [
            null,
            { "listing": { "indexed": "2026-12-26T08:41:19Z", "price": { "amount": 5, "currency": "divine" }, "account": { "name": "secret" } } },
            { "listing": { "price": null } }
        ] });
        let listings = read_listings(&fetched);
        assert_eq!(listings.len(), 2);
        assert_eq!(
            listings[0],
            Listing {
                amount: Some(5.0),
                currency: Some("divine".into()),
                posted: Some("2026-12-26T08:41:19Z".into())
            }
        );
        assert_eq!(
            listings[1],
            Listing {
                amount: None,
                currency: None,
                posted: None
            }
        );
    }

    fn headers(limits: &str, state: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert("x-rate-limit-rules", "Ip".parse().unwrap());
        h.insert("x-rate-limit-ip", limits.parse().unwrap());
        h.insert("x-rate-limit-ip-state", state.parse().unwrap());
        h
    }

    #[test]
    fn starts_with_one_request_per_5_seconds() {
        let mut l = Limiter::new();
        assert!(l.delay(S(0)).is_zero());
        l.sent(S(0));
        assert_eq!(l.delay(S(1)), S(4));
        assert!(l.delay(S(5)).is_zero());
    }

    #[test]
    fn spreads_searches_and_fetches_evenly() {
        let mut client = TradeClient::new(reqwest::Client::new());
        client.search_limit.update(
            &headers(
                "5:10:60,15:60:300,30:300:1800,600:21600:3600",
                "0:10:0,0:60:0,0:300:0,0:21600:0",
            ),
            S(0),
        );
        client.fetch_limit.update(
            &headers("12:4:10,50:300:300,1000:21600:1800", "0:4:0,0:300:0,0:21600:0"),
            S(0),
        );
        // 30 in 5 minutes is the strictest pace. The six hours do not slow anything down.
        let mut searches = Vec::new();
        let mut time = S(0);
        for _ in 0..20 {
            time += client.delay(Kind::Search, time);
            client.sent(Kind::Search, time);
            searches.push(time.as_secs());
            assert!(client.delay(Kind::Fetch, time).is_zero());
            client.sent(Kind::Fetch, time);
        }
        assert_eq!(searches[..8], [0, 10, 22, 36, 52, 70, 90, 110]);
        // Two requests each, so never more than 34 of both kinds in any five minutes.
        assert!(searches.windows(18).all(|w| w[17] - w[0] >= 300));
        // A short break does not bring back the fast start, a long one does.
        for (pause, wait) in [(60, 20), (400, 10)] {
            time += S(pause);
            assert!(client.delay(Kind::Search, time).is_zero());
            client.sent(Kind::Search, time);
            client.sent(Kind::Fetch, time);
            assert_eq!(client.delay(Kind::Search, time).as_secs(), wait);
        }
    }

    #[test]
    fn reports_usage_once_the_limits_are_known() {
        let mut client = TradeClient::new(reqwest::Client::new());
        client.sent(Kind::Search, S(0));
        assert_eq!(client.delay(Kind::Search, S(0)), S(5));
        assert!(client.usage(S(0)).searches.is_empty());
        client.search_limit.update(&headers("5:10:60", "2:10:0"), S(0));
        client.sent(Kind::Search, S(4));
        let usage = client.usage(S(5));
        assert_eq!(
            usage.searches,
            [LimitUsage {
                max: 5,
                period_secs: 10,
                expires_in: vec![7000, 7000, 11000]
            }]
        );
        assert!(usage.fetches.is_empty());
    }

    #[test]
    fn uses_the_reported_limits_in_full() {
        let mut l = Limiter::new();
        l.sent(S(0));
        l.update(&headers("3:10:60,4:100:60", "1:10:0,1:100:0"), S(0));
        for t in [1, 2] {
            assert!(l.delay(S(t)).is_zero());
            l.sent(S(t));
        }
        // Three of three sent: wait until the first leaves the 10 s window, plus the latency margin.
        assert_eq!(l.delay(S(2)), S(10));
        assert!(l.delay(S(12)).is_zero());
        l.sent(S(12));
        // Now the 100 s limit decides.
        assert_eq!(l.delay(S(30)), S(72));
    }

    #[test]
    fn follows_the_sites_own_count() {
        let mut l = Limiter::new();
        // The user's browser used up the five minutes, but not the last ten seconds.
        l.update(&headers("5:10:60,30:300:60", "1:10:0,30:300:0"), S(0));
        assert_eq!(l.delay(S(1)), S(301));
        assert_eq!(l.rules[0].sent.len(), 1);
    }

    #[test]
    fn keeps_its_count_while_a_limit_stays() {
        let mut l = Limiter::new();
        l.update(&headers("2:10:60", "1:10:0"), S(0));
        l.sent(S(3));
        // The site counts fewer than we do: our own, higher count stays.
        l.update(&headers("2:10:60", "1:10:0"), S(3));
        assert_eq!(l.delay(S(3)), S(9));
    }

    #[test]
    fn adopts_changed_limits_and_penalties() {
        let mut l = Limiter::new();
        l.update(&headers("5:10:60", "0:10:0"), S(0));
        l.update(&headers("2:20:60", "0:20:45"), S(0));
        assert_eq!((l.rules.len(), l.rules[0].max), (1, 2));
        assert_eq!(l.delay(S(5)), S(40));
    }
}
