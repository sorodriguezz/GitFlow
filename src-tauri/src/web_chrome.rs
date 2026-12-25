//! What a web view brings along from being a browser, taken away: its right-click menu (Reload,
//! Inspect, Back, Save as…), its developer tools and its shortcuts. The page has menus of its own
//! (`src/lib/browserManners.ts`); this covers what the page cannot, such as its first moments, when
//! nothing of it listens yet.

use tauri::{Manager, Runtime, WebviewWindow, WebviewWindowBuilder};

/// What has to be said before the web view exists.
pub fn before<'a, R: Runtime, M: Manager<R>>(window: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
    let window = window.devtools(false).general_autofill_enabled(false);
    #[cfg(target_os = "macos")]
    let window = window.allow_link_preview(false);
    // For "Paste" in the page's own menu. macOS pastes by itself instead: see `paste_into_page`.
    #[cfg(not(target_os = "macos"))]
    let window = window.enable_clipboard_access();
    window
}

#[cfg(target_os = "macos")]
pub fn remove(window: &WebviewWindow) {
    use objc2::ffi::{class_addMethod, object_getClass};
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::{msg_send, sel};

    /// AppKit asks this right before showing a view's menu; one with nothing in it is not shown.
    extern "C-unwind" fn will_open_menu(_: &AnyObject, _: Sel, menu: &AnyObject, _event: *mut AnyObject) {
        // SAFETY: AppKit passes the NSMenu it is about to show, on the main thread.
        let () = unsafe { msg_send![menu, removeAllItems] };
        #[cfg(feature = "test-bridge")]
        crate::test_bridge::EMPTIED_MENUS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }
    let _ = window.with_webview(|webview| {
        // SAFETY: the web view is alive and this is the main thread. The method is added to the class wry
        // made for it, not to WebKit's, with the signature NSView declares: `v@:@@`.
        unsafe {
            let class = object_getClass(webview.inner().cast::<AnyObject>());
            let method: extern "C-unwind" fn(&AnyObject, Sel, &AnyObject, *mut AnyObject) = will_open_menu;
            class_addMethod(
                class.cast_mut(),
                sel!(willOpenMenu:withEvent:),
                std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, &AnyObject, *mut AnyObject), Imp>(method),
                c"v@:@@".as_ptr(),
            );
        }
    });
}

#[cfg(windows)]
pub fn remove(window: &WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows_core::Interface;
    let _ = window.with_webview(|webview| {
        // SAFETY: tauri's live controller, on the thread that owns it.
        let _: windows_core::Result<()> = (|| unsafe {
            let settings = webview.controller().CoreWebView2()?.Settings()?;
            settings.SetAreDefaultContextMenusEnabled(false)?;
            settings.SetAreDevToolsEnabled(false)?;
            settings.SetIsStatusBarEnabled(false)?;
            settings.SetIsZoomControlEnabled(false)?;
            // Reload, find, print, zoom and the like. Copying, pasting and moving around stay.
            settings.cast::<ICoreWebView2Settings3>()?.SetAreBrowserAcceleratorKeysEnabled(false)
        })();
    });
}

#[cfg(target_os = "linux")]
pub fn remove(window: &WebviewWindow) {
    use webkit2gtk::WebViewExt;
    // Said to be dealt with, the menu is not shown.
    let _ = window.with_webview(|webview| {
        webview.inner().connect_context_menu(|_, _, _, _| true);
    });
}

/// "Paste" from the page's own menu. On macOS a page that reads the clipboard gets a bubble asking the
/// user again; the web view's own paste, which ⌘V runs, does not. Elsewhere the page does it.
#[tauri::command]
pub fn paste_into_page(window: WebviewWindow) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        use objc2::{msg_send, runtime::AnyObject};
        window
            .with_webview(|webview| {
                // SAFETY: tauri's live WKWebView, on the main thread; `paste:` is a standard action.
                unsafe {
                    let view = &*webview.inner().cast::<AnyObject>();
                    let () = msg_send![view, paste: std::ptr::null::<AnyObject>()];
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Ok(false)
    }
}
