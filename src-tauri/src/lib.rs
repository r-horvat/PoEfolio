mod builds;
mod commands;
mod data;
mod db;
mod error;
mod icons;
mod item;
mod pob;
mod pricing;
mod rates;
mod tiers;
mod tooltip;
mod trade;
mod unique_mods;
mod update;
mod weapon;

use std::{sync::Mutex, time::Duration};

use tauri::Manager;

/// Identifies the app honestly to every server it talks to.
const USER_AGENT: &str = concat!("PoEfolio/", env!("CARGO_PKG_VERSION"));

fn http_client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("icon", |context, request, responder| {
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let http = app.state::<reqwest::Client>().inner().clone();
                let dir = app.path().app_cache_dir().unwrap_or_default().join("icons");
                responder.respond(icons::respond(http, &dir, request.uri().path()).await);
            });
        })
        .setup(|app| {
            let http = http_client()?;
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = db::Db::open(&dir.join("app-cache.db"), commands::unix_now())?;
            app.manage(Mutex::new(builds::Builds::open(&dir.join("builds.db"))?));
            app.manage(http.clone());
            app.manage(commands::AppState::new(http, db)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::import_build,
            commands::get_rates,
            commands::price_item,
            commands::cancel_pricing,
            commands::open_in_browser,
            commands::get_session,
            commands::save_session,
            commands::list_builds,
            commands::get_build,
            commands::add_build,
            commands::update_build,
            commands::rename_build,
            commands::delete_build,
            commands::region_format,
            update::install_update,
        ])
        .run(tauri::generate_context!())
        .expect("the app window could not be created");
}
