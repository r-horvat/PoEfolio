//! Replaces the app with the newest release on GitHub before anything else is shown.

use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;
use tokio::sync::Notify;

/// Without a connection this is how long the app takes to open.
const CHECK_TIMEOUT: Duration = Duration::from_secs(5);
/// A download can take long, but not without receiving anything.
const STALLED_AFTER: Duration = Duration::from_secs(15);

type Error = Box<dyn std::error::Error + Send + Sync>;

#[derive(Clone, Serialize)]
struct Progress {
    version: String,
    /// `None` when the size is not known.
    percent: Option<u64>,
}

/// Ends the app and starts the installer when there is a newer version. Returns when there is none, and also when
/// anything fails: an app that is out of date is better than one that does not open.
#[tauri::command]
pub async fn install_update(app: AppHandle) {
    // A development build would replace itself with the last release.
    if cfg!(debug_assertions) {
        return;
    }
    if let Err(e) = run(&app).await {
        eprintln!("The update failed: {e}");
    }
}

async fn run(app: &AppHandle) -> Result<(), Error> {
    let updater = app.updater_builder().timeout(CHECK_TIMEOUT).build()?;
    // The timeout of the updater is per request. This one also covers everything around it.
    let Some(update) = tokio::time::timeout(CHECK_TIMEOUT, updater.check()).await?? else {
        return Ok(());
    };

    let mut received = 0;
    let mut shown = None;
    let alive = Notify::new();
    let on_chunk = |length: usize, total: Option<u64>| {
        alive.notify_one();
        received += length as u64;
        let percent = percent(received, total);
        if shown != Some(percent) {
            shown = Some(percent);
            let version = update.version.clone();
            let _ = app.emit("update-progress", Progress { version, percent });
        }
    };
    let installer = tokio::select! {
        // Also checks the signature.
        installer = update.download(on_chunk, || ()) => installer?,
        () = stalled(&alive) => return Err("the download stalled".into()),
    };
    // Does not return if the installer could be started.
    update.install(installer)?;
    Ok(())
}

async fn stalled(alive: &Notify) {
    while tokio::time::timeout(STALLED_AFTER, alive.notified()).await.is_ok() {}
}

fn percent(received: u64, total: Option<u64>) -> Option<u64> {
    total.filter(|t| *t > 0).map(|t| (received * 100 / t).min(100))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shows_progress_only_when_the_size_is_known() {
        assert_eq!(percent(50, Some(200)), Some(25));
        assert_eq!(percent(300, Some(200)), Some(100));
        assert_eq!((percent(50, None), percent(50, Some(0))), (None, None));
    }
}
