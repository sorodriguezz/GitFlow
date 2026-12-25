//! What the desktop suite (`tests/desktop`) talks to: one JSON message per line on stdin, one answer
//! per line on stdout. Compiled only with `--features test-bridge`.
//!
//! `eval` runs in the real page, with the production protocol, content policy and permissions, so what
//! it proves is what a user gets. It answers through an event, which any page of the app can emit.

use std::io::{BufRead, Write};

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{App, Listener, WebviewWindow};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Ask {
    /// The body of an async function; what it returns is the answer.
    Eval {
        id: u64,
        js: String,
        /// Another window than the main one, by its label.
        #[serde(default)]
        on: Option<String>,
    },
    /// What the next system dialogs will answer, in order: nobody is there to use them.
    Choose {
        id: u64,
        paths: Vec<String>,
    },
    /// An application menu item, by its id.
    Menu {
        id: u64,
        item: String,
    },
    /// What ⌘V does: the text on a clipboard of the suite's own, and the menu's action on the web view.
    Paste {
        id: u64,
        text: String,
    },
    Snapshot {
        id: u64,
        path: String,
    },
    /// The right button for real, through AppKit: what the web view would show by itself.
    RightClick {
        id: u64,
        x: f64,
        y: f64,
    },
    Resize {
        id: u64,
        width: f64,
        height: f64,
    },
    Quit,
}

static CHOSEN: std::sync::Mutex<std::collections::VecDeque<String>> =
    std::sync::Mutex::new(std::collections::VecDeque::new());

/// Menus of the web view's own that were about to open and were emptied (`web_chrome`).
#[cfg(target_os = "macos")]
pub static EMPTIED_MENUS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// The answer waiting for a system dialog, if the suite left one.
pub fn chosen() -> Option<String> {
    CHOSEN.lock().ok()?.pop_front()
}

fn say(value: Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}

pub fn start(app: &mut App, window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    #[cfg(target_os = "macos")]
    own_clipboard();
    reveal(window);
    app.listen_any("test-bridge:reply", |event| {
        if let Ok(value) = serde_json::from_str::<Value>(event.payload()) {
            say(value);
        }
    });
    let window = window.clone();
    let app = app.handle().clone();
    std::thread::spawn(move || {
        say(json!({ "ready": true }));
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            match serde_json::from_str::<Ask>(&line) {
                Ok(ask) => answer(&app, &window, ask),
                Err(error) => say(json!({ "error": error.to_string() })),
            }
        }
        // The suite is gone: so is the reason to be open.
        app.exit(0);
    });
}

/// A page only paints while its window is on screen. On macOS that is done without taking the focus from
/// whoever is at the machine: the window goes behind every other one, and being covered does not count.
#[cfg(target_os = "macos")]
pub fn reveal(window: &WebviewWindow) {
    use objc2::{msg_send, runtime::AnyObject};
    let _ = window.with_webview(|webview| {
        // SAFETY: both are tauri's live objects, on the main thread; the first selector is WebKit's own
        // switch for its tests, and the second is a plain NSWindow method.
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let () = msg_send![view, _setWindowOcclusionDetectionEnabled: false];
            let window = &*webview.ns_window().cast::<AnyObject>();
            let () = msg_send![window, orderBack: std::ptr::null::<AnyObject>()];
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn reveal(window: &WebviewWindow) {
    let _ = window.show();
}

fn answer(app: &tauri::AppHandle, window: &WebviewWindow, ask: Ask) {
    match ask {
        Ask::Eval { id, js, on } => {
            let other = on.and_then(|label| tauri::Manager::get_webview_window(app, &label));
            let window = other.as_ref().unwrap_or(window);
            let _ = window.eval(format!(
                "(async()=>{{const say=(body)=>window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{{event:'test-bridge:reply',payload:{{id:{id},...body}}}});\
                 try{{const value=await(async()=>{{{js}\n}})();await say({{ok:true,value:value===undefined?null:value}})}}\
                 catch(error){{await say({{ok:false,value:String(error?.stack&&error?.message?error.message:error)}})}}}})()"
            ));
        }
        Ask::Choose { id, paths } => {
            if let Ok(mut chosen) = CHOSEN.lock() {
                chosen.extend(paths);
            }
            say(json!({ "id": id, "ok": true, "value": null }));
        }
        Ask::Menu { id, item } => {
            use tauri::Emitter;
            let _ = app.emit("menu:action", item);
            say(json!({ "id": id, "ok": true, "value": null }));
        }
        Ask::Resize { id, width, height } => {
            let done = window.set_size(tauri::LogicalSize::new(width, height));
            say(json!({ "id": id, "ok": done.is_ok(), "value": null }));
        }
        Ask::Snapshot { id, path } => snapshot(window, id, path),
        Ask::Paste { id, text } => paste(app, window, id, text),
        Ask::RightClick { id, x, y } => right_click(app, window, id, x, y),
        Ask::Quit => app.exit(0),
    }
}

#[cfg(not(target_os = "macos"))]
fn paste(_app: &tauri::AppHandle, _window: &WebviewWindow, id: u64, _text: String) {
    say(json!({ "id": id, "ok": false, "value": "the menu only pastes on macOS" }));
}

#[cfg(target_os = "macos")]
const CLIPBOARD: &str = "gitflow-test-bridge";

/// The general clipboard becomes another one in this process: what the suite copies and pastes never
/// touches what whoever is at the machine has copied. WebKit reads it here too, by its name.
#[cfg(target_os = "macos")]
fn own_clipboard() {
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{class, msg_send, sel};
    use objc2_foundation::NSString;
    use std::sync::OnceLock;

    type ByName = unsafe extern "C-unwind" fn(&AnyClass, Sel, *mut AnyObject) -> *mut AnyObject;
    static BY_NAME: OnceLock<ByName> = OnceLock::new();
    unsafe extern "C-unwind" fn by_name(class: &AnyClass, sel: Sel, name: *mut AnyObject) -> *mut AnyObject {
        // SAFETY: AppKit passes an NSString, and gets back what its own method answers.
        unsafe {
            let general = NSString::from_str("Apple CFPasteboard general");
            let same: bool = msg_send![&*general, isEqualToString: name];
            let own = NSString::from_str(&format!("{CLIPBOARD}-{}", std::process::id()));
            let name = if same { (&raw const *own).cast_mut().cast() } else { name };
            BY_NAME.get().expect("kept before it is replaced")(class, sel, name)
        }
    }
    unsafe extern "C-unwind" fn general(class: &AnyClass, _: Sel) -> *mut AnyObject {
        // SAFETY: the method above, through its selector.
        unsafe { msg_send![class, pasteboardWithName: &*NSString::from_str("Apple CFPasteboard general")] }
    }
    let class = class!(NSPasteboard);
    // SAFETY: before any window exists, and with functions of the same signature as the ones they replace.
    unsafe {
        let one = class.class_method(sel!(pasteboardWithName:)).expect("NSPasteboard has it");
        let _ = BY_NAME.set(std::mem::transmute::<Imp, ByName>(one.implementation()));
        one.set_implementation(std::mem::transmute::<ByName, Imp>(by_name));
        let all = class.class_method(sel!(generalPasteboard)).expect("NSPasteboard has it");
        all.set_implementation(
            std::mem::transmute::<unsafe extern "C-unwind" fn(&AnyClass, Sel) -> *mut AnyObject, Imp>(general),
        );
    }
}

/// Presses the menu's own "Paste": the item that carries ⌘V, if the web view says it can be used, sent
/// where the key would send it. Answers the key of the item and whether it was enabled.
#[cfg(target_os = "macos")]
fn paste(app: &tauri::AppHandle, window: &WebviewWindow, id: u64, text: String) {
    use objc2::runtime::{AnyObject, Sel};
    use objc2::{class, msg_send, sel};
    use objc2_foundation::NSString;

    /// SAFETY: a live NSMenu, on the main thread.
    unsafe fn find(menu: *mut AnyObject) -> Option<*mut AnyObject> {
        let count: isize = unsafe { msg_send![menu, numberOfItems] };
        (0..count).find_map(|at| unsafe {
            let item: *mut AnyObject = msg_send![menu, itemAtIndex: at];
            let action: Option<Sel> = msg_send![item, action];
            if action == Some(sel!(paste:)) {
                return Some(item);
            }
            let inner: *mut AnyObject = msg_send![item, submenu];
            (!inner.is_null()).then(|| find(inner)).flatten()
        })
    }
    let look = move |window: &WebviewWindow, press: bool, text: Option<String>| {
        let _ = window.with_webview(move |webview| {
            // SAFETY: tauri's live objects and AppKit's documented methods, on the main thread.
            unsafe {
                let view = &*webview.inner().cast::<AnyObject>();
                let window = &*webview.ns_window().cast::<AnyObject>();
                if let Some(text) = text {
                    let board: *mut AnyObject = msg_send![class!(NSPasteboard), generalPasteboard];
                    let _: isize = msg_send![board, clearContents];
                    let kind = NSString::from_str("public.utf8-plain-text");
                    let _: bool = msg_send![board, setString: &*NSString::from_str(&text), forType: &*kind];
                    let _: bool = msg_send![window, makeFirstResponder: view];
                }
                let app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
                let menu: *mut AnyObject = msg_send![app, mainMenu];
                let Some(item) = (!menu.is_null()).then(|| find(menu)).flatten() else {
                    return say(json!({ "id": id, "ok": false, "value": "no Paste in the menu" }));
                };
                // The web view asks the page and answers the next time it is asked.
                let enabled: bool = msg_send![view, validateUserInterfaceItem: item];
                if !press {
                    return;
                }
                let key: *mut NSString = msg_send![item, keyEquivalent];
                let modifiers: usize = msg_send![item, keyEquivalentModifierMask];
                let key = format!("{}{}", if modifiers & (1 << 20) != 0 { "⌘" } else { "" }, *key);
                if enabled {
                    let to: *mut AnyObject = msg_send![window, firstResponder];
                    let _: bool = msg_send![app, sendAction: sel!(paste:), to: to, from: item];
                }
                say(json!({ "id": id, "ok": true, "value": { "key": key, "enabled": enabled } }));
            }
        });
    };
    look(window, false, Some(text));
    let (app, window) = (app.clone(), window.clone());
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        let _ = app.run_on_main_thread(move || look(&window, true, None));
    });
}

#[cfg(not(target_os = "macos"))]
fn right_click(_app: &tauri::AppHandle, _window: &WebviewWindow, id: u64, _x: f64, _y: f64) {
    say(json!({ "id": id, "ok": false, "value": "the right button is only pressed on macOS" }));
}

/// Answers how many menus of the web view were emptied so far, and whether one is on screen.
#[cfg(target_os = "macos")]
fn right_click(app: &tauri::AppHandle, window: &WebviewWindow, id: u64, x: f64, y: f64) {
    use objc2::{class, msg_send, runtime::AnyObject};
    use objc2_foundation::{NSPoint, NSRect, NSRunLoop};
    let _ = window.with_webview(move |webview| {
        // SAFETY: tauri's live objects, on the main thread, and the documented NSEvent constructor.
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let window = &*webview.ns_window().cast::<AnyObject>();
            let bounds: NSRect = msg_send![view, bounds];
            let flipped: bool = msg_send![view, isFlipped];
            let at = NSPoint::new(x, if flipped { y } else { bounds.size.height - y });
            let at: NSPoint = msg_send![view, convertPoint: at, toView: std::ptr::null::<AnyObject>()];
            let number: isize = msg_send![window, windowNumber];
            for (kind, down) in [(3usize, true), (4usize, false)] {
                let event: *mut AnyObject = msg_send![class!(NSEvent),
                    mouseEventWithType: kind, location: at, modifierFlags: 0usize, timestamp: 0f64,
                    windowNumber: number, context: std::ptr::null::<AnyObject>(),
                    eventNumber: 0isize, clickCount: 1isize, pressure: 1f32];
                if down {
                    let () = msg_send![view, rightMouseDown: event];
                } else {
                    let () = msg_send![view, rightMouseUp: event];
                }
            }
        }
    });
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(500));
        let _ = app.run_on_main_thread(move || {
            // While a menu is up, the main thread is inside its tracking loop.
            let mode = NSRunLoop::currentRunLoop().currentMode().map(|mode| mode.to_string()).unwrap_or_default();
            let emptied = EMPTIED_MENUS.load(std::sync::atomic::Ordering::SeqCst);
            say(json!({ "id": id, "ok": true, "value": { "emptied": emptied, "menu": mode.contains("Tracking") } }));
        });
    });
}

#[cfg(not(target_os = "macos"))]
fn snapshot(_window: &WebviewWindow, id: u64, _path: String) {
    say(json!({ "id": id, "ok": false, "value": "pictures are only taken on macOS" }));
}

#[cfg(target_os = "macos")]
fn snapshot(window: &WebviewWindow, id: u64, path: String) {
    use objc2::AnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;

    let _ = window.with_webview(move |webview| {
        // SAFETY: tauri hands over its live WKWebView, on the main thread, for the length of this call.
        let view = unsafe { &*webview.inner().cast::<WKWebView>() };
        let taken = block2::RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
            // SAFETY: WebKit passes either an image or null.
            let png = unsafe { image.as_ref() }
                .and_then(|image| image.TIFFRepresentation())
                .and_then(|tiff| NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &tiff))
                .and_then(|rep| unsafe {
                    rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
                });
            let written = png.is_some_and(|png| std::fs::write(&path, png.to_vec()).is_ok());
            say(json!({ "id": id, "ok": written, "value": null }));
        });
        // SAFETY: called on the main thread with a block WebKit copies.
        unsafe { view.takeSnapshotWithConfiguration_completionHandler(None, &taken) };
    });
}
