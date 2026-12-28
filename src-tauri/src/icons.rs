//! Serves item icons to the window as `icon://` and keeps them on disk.
//!
//! An item's icon never changes, so a saved one is used forever and never downloaded again.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tauri::http::{Response, StatusCode, header};

/// The only places icons may come from, so the scheme cannot be used to reach other addresses.
const SOURCES: [&str; 3] = [
    "https://web.poecdn.com/gen/image/",
    "https://repoe-fork.github.io/poe2/Art/2DItems/",
    "https://repoe-fork.github.io/poe2/Art/2DArt/SkillIcons/",
];
const MAX_BYTES: usize = 2 * 1024 * 1024;
const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

pub async fn respond(http: reqwest::Client, cache_dir: &Path, path: &str) -> Response<Vec<u8>> {
    let icon = async {
        let url = urlencoding::decode(path.trim_start_matches('/')).ok()?;
        load(http, cache_dir, &url).await
    };
    let response = match icon.await {
        Some(bytes) => Response::builder()
            .header(header::CONTENT_TYPE, "image/png")
            .header(header::CACHE_CONTROL, "max-age=86400")
            .body(bytes),
        None => Response::builder().status(StatusCode::NOT_FOUND).body(Vec::new()),
    };
    response.expect("fixed headers are valid")
}

fn is_allowed(url: &str) -> bool {
    SOURCES.iter().any(|source| url.starts_with(source)) && !url.contains("..")
}

fn cache_file(cache_dir: &Path, url: &str) -> PathBuf {
    let name: String = Sha256::digest(url.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    cache_dir.join(format!("{name}.png"))
}

async fn load(http: reqwest::Client, cache_dir: &Path, url: &str) -> Option<Vec<u8>> {
    if !is_allowed(url) {
        return None;
    }
    let file = cache_file(cache_dir, url);
    if let Ok(bytes) = std::fs::read(&file) {
        return Some(bytes);
    }
    let response = http.get(url).send().await.ok()?.error_for_status().ok()?;
    let bytes = response.bytes().await.ok()?;
    if bytes.len() > MAX_BYTES || !bytes.starts_with(PNG_SIGNATURE) {
        return None;
    }
    // A failed write only means the icon is downloaded again next time.
    // Written under another name first, so a crash cannot leave half an icon behind.
    let partial = file.with_extension("part");
    if std::fs::create_dir_all(cache_dir).is_ok() && std::fs::write(&partial, &bytes).is_ok() {
        let _ = std::fs::rename(&partial, &file);
    }
    Some(bytes.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::DATA;

    /// A client that cannot reach anything, so a test passes only if the icon comes from disk.
    fn offline() -> reqwest::Client {
        reqwest::Client::builder()
            .proxy(reqwest::Proxy::all("http://127.0.0.1:1").unwrap())
            .build()
            .unwrap()
    }

    #[test]
    fn every_bundled_icon_has_an_allowed_source() {
        assert!(DATA.icons().count() > 2000);
        assert_eq!(DATA.icons().find(|url| !is_allowed(url)), None);
        assert!(!is_allowed("https://example.com/icon.png"));
        assert!(!is_allowed("https://web.poecdn.com/gen/image/../../api"));
    }

    #[test]
    fn saved_icons_are_not_downloaded_again() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/icon-test");
        std::fs::create_dir_all(&dir).unwrap();
        let url = DATA.icon(None, "Honed Dagger", None).unwrap();
        let file = cache_file(&dir, url);
        let _ = std::fs::remove_file(&file);
        let load = || tauri::async_runtime::block_on(load(offline(), &dir, url));
        assert_eq!(load(), None);
        std::fs::write(&file, b"saved").unwrap();
        assert_eq!(load().as_deref(), Some(&b"saved"[..]));
    }
}
