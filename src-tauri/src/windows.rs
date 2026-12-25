//! The windows. The main one restores what was open; any other is opened on one repository and is as
//! capable as the first.

use tauri::{AppHandle, Manager, WebviewWindow};

/// The page may only ever be the app: a link in a commit message, or a script that got past everything
/// else, cannot take the window somewhere else.
fn is_app_page(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "http" | "https" => {
            url.host_str() == Some("tauri.localhost")
                || (cfg!(debug_assertions) && url.host_str() == Some("127.0.0.1") && url.port() == Some(1440))
        }
        "about" => true,
        _ => false,
    }
}

fn build(app: &AppHandle, label: &str, page: &str) -> tauri::Result<WebviewWindow> {
    let mut config = app.config().app.windows[0].clone();
    config.label = label.to_string();
    config.url = tauri::WebviewUrl::App(page.into());
    let window = tauri::WebviewWindowBuilder::from_config(app, &config)?.on_navigation(is_app_page);
    let window = crate::web_chrome::before(window);
    // Windows of the desktop suite run side by side and would share what a page keeps for itself.
    #[cfg(all(feature = "test-bridge", not(target_os = "linux")))]
    let window = window.incognito(true);
    // There a second private view does not know the app's own scheme, so it is the folder that is apart.
    #[cfg(all(feature = "test-bridge", target_os = "linux"))]
    let window = window.data_directory(crate::paths::data_dir().join("web"));
    // The page draws its own title bar. The traffic lights are 60 points wide, so this centres them on
    // the 76 of the rail and on the middle of the top bar.
    #[cfg(target_os = "macos")]
    let window = window
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(8.0, 24.0));
    let window = window.build()?;
    crate::web_chrome::remove(&window);
    Ok(window)
}

pub fn main(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    build(app, "main", "index.html")
}

pub fn open(app: &AppHandle, repo_path: &str) -> tauri::Result<()> {
    let query: String = url::form_urlencoded::byte_serialize(repo_path.as_bytes()).collect();
    let n = (1..).find(|n| app.get_webview_window(&format!("repo-{n}")).is_none()).unwrap_or(1);
    let window = build(app, &format!("repo-{n}"), &format!("index.html?repo={query}"))?;
    #[cfg(not(feature = "test-bridge"))]
    window.show()?;
    #[cfg(feature = "test-bridge")]
    crate::test_bridge::reveal(&window);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::is_app_page;

    #[test]
    fn a_window_never_leaves_the_app() {
        for page in ["tauri://localhost/index.html", "http://tauri.localhost/?repo=x"] {
            assert!(is_app_page(&page.parse().unwrap()), "{page}");
        }
        for page in [
            "https://example.com/",
            "file:///etc/hosts",
            "javascript:alert(1)",
            "http://localhost:1440/",
            "data:text/html,x",
        ] {
            assert!(!is_app_page(&page.parse().unwrap()), "{page}");
        }
    }
}
