use tauri_build::{AppManifest, Attributes, WindowsAttributes};

fn main() {
    // The page is put inside the executable, and nothing compiles without its folder: in a copy just
    // downloaded, checking or testing this side should not need the other one built.
    let _ = std::fs::create_dir_all("../dist");
    // Every command of the app gets a permission of its own (`allow-…`), so the capability file is an
    // allow-list the window really is held to. The names are read from the handler itself.
    println!("cargo:rerun-if-changed=src/lib.rs");
    // The version is there, and the app carries it.
    println!("cargo:rerun-if-changed=../package.json");
    let commands: &'static [&'static str] = Vec::leak(registered_commands());
    let attributes = Attributes::new()
        .app_manifest(AppManifest::new().commands(commands))
        .windows_attributes(WindowsAttributes::new_without_app_manifest());
    if let Err(error) = tauri_build::try_build(attributes) {
        panic!("failed to run tauri-build: {error:#}");
    }
    app_manifest();
}

fn registered_commands() -> Vec<&'static str> {
    let source = std::fs::read_to_string("src/lib.rs").expect("src/lib.rs");
    let start = source.find("generate_handler![").expect("the command handler") + "generate_handler![".len();
    let list = &source[start..start + source[start..].find(']').expect("the end of the handler")];
    list.split(',')
        .filter_map(|path| path.trim().rsplit("::").next().map(str::trim).filter(|name| !name.is_empty()))
        .map(|name| &*Box::leak(name.to_string().into_boxed_str()))
        .collect()
}

/// Embeds the Windows application manifest — Common Controls v6 — into **every** executable this
/// package links, the test harnesses included, instead of only the app binary.
///
/// By default `tauri_build` puts that manifest into a compiled resource file alongside the icon and
/// the version info, and links it with `cargo:rustc-link-arg-bins`: the app binary gets it,
/// and nothing built in test mode does. That was fatal rather than cosmetic. Something in the
/// dependency tree (the dialog plugin) imports `comctl32!TaskDialogIndirect`, which exists only in
/// the v6 side-by-side assembly a manifest opts into, so the loader bound the test executable to the
/// v5 `comctl32.dll` in `System32`, failed to find the import, and refused to start it at all —
/// `cargo test --lib` died with `STATUS_ENTRYPOINT_NOT_FOUND` (0xc0000139) before running a single
/// test, on every Windows machine.
///
/// `cargo:rustc-link-arg-tests` would be the obvious fix and is the wrong one: cargo applies it to
/// `[[test]]` targets only, and refuses it outright in a package that has none. `cargo:rustc-link-arg`
/// reaches every unit the package links — the binary, the library's unit tests, the binary's own
/// harness, the Android `cdylib` — so the manifest moves there, and the resource file is built
/// without one (`new_without_app_manifest`) so the binary is not handed the same manifest twice,
/// which the linker treats as an error. The content is tauri-build's own default, verbatim.
///
/// MSVC only: the GNU toolchain's linker takes neither flag, and nobody builds this app with it.
fn app_manifest() {
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if os != "windows" || env != "msvc" {
        return;
    }
    let out_dir = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR is set for build scripts"));
    let manifest = out_dir.join("app.manifest");
    std::fs::write(
        &manifest,
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
</assembly>
"#,
    )
    .expect("the manifest is written next to the other build outputs");
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
}
