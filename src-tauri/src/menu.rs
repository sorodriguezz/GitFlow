//! The application menu. Every item of ours is an id the window acts on (`menu:action`), so a menu
//! entry and a shortcut run the same code. No accelerators here: the page owns the keyboard, and a
//! menu's would swallow the keys before a text field saw them.

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Wry};

fn build(app: &AppHandle, english: bool) -> tauri::Result<Menu<Wry>> {
    let t = |es: &str, en: &str| if english { en.to_string() } else { es.to_string() };
    let item = |id: &str, es: &str, en: &str| MenuItemBuilder::with_id(id, t(es, en)).build(app);

    let mut menu = MenuBuilder::new(app);
    if cfg!(target_os = "macos") {
        menu = menu.item(
            &SubmenuBuilder::new(app, "GitFlow")
                .item(&item("about", "Acerca de GitFlow", "About GitFlow")?)
                .separator()
                .item(&item("settings", "Ajustes…", "Settings…")?)
                .separator()
                .hide()
                .hide_others()
                .separator()
                .quit()
                .build()?,
        );
    }
    let mut file = SubmenuBuilder::new(app, t("Archivo", "File"))
        .item(&item("open", "Abrir repositorio…", "Open repository…")?)
        .item(&item("clone", "Clonar repositorio…", "Clone repository…")?)
        .item(&item("init", "Crear repositorio…", "New repository…")?)
        .separator()
        .item(&item("new-workspace", "Nuevo workspace…", "New workspace…")?)
        .item(&item("new-window", "Abrir en otra ventana", "Open in a new window")?)
        .item(&item("close-tab", "Cerrar pestaña", "Close tab")?)
        .item(&item("reopen-tab", "Volver a abrir la pestaña cerrada", "Reopen closed tab")?)
        .separator()
        .item(&item("import", "Importar desde CodeFlow…", "Import from CodeFlow…")?);
    if !cfg!(target_os = "macos") {
        file = file.separator().item(&item("settings", "Ajustes…", "Settings…")?).separator().quit();
    }
    let edit = SubmenuBuilder::new(app, t("Edición", "Edit"))
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let repo = SubmenuBuilder::new(app, t("Repositorio", "Repository"))
        .item(&item("commit", "Escribir el commit", "Write the commit")?)
        .item(&item("branch", "Nueva rama…", "New branch…")?)
        .item(&item("tag", "Nuevo tag…", "New tag…")?)
        .item(&item("stash", "Guardar en stash…", "Stash changes…")?)
        .item(&item("patch", "Aplicar un parche…", "Apply a patch…")?)
        .item(&item("paste-patch", "Aplicar un parche copiado…", "Apply a copied patch…")?)
        .item(&item("tidy", "Limpiar ramas…", "Clean up branches…")?)
        .separator()
        .item(&item("fetch", "Fetch", "Fetch")?)
        .item(&item("pull", "Pull", "Pull")?)
        .item(&item("push", "Push", "Push")?)
        .separator()
        .item(&item("undo-git", "Deshacer la última operación", "Undo the last operation")?)
        .item(&item("redo-git", "Rehacer la operación", "Redo the operation")?)
        .separator()
        .item(&item("reflog", "Historial de movimientos…", "History of moves…")?)
        .item(&item("activity", "Registro de actividad", "Activity log")?)
        .build()?;
    let view = SubmenuBuilder::new(app, t("Ver", "View"))
        .item(&item("palette", "Paleta de comandos", "Command palette")?)
        .item(&item("search", "Buscar en el historial", "Search the history")?)
        .item(&item("go-head", "Ir a HEAD", "Go to HEAD")?)
        .separator()
        .item(&item("toggle-sidebar", "Mostrar u ocultar las referencias", "Toggle the refs panel")?)
        .item(&item("toggle-inspector", "Mostrar u ocultar el inspector", "Toggle the inspector")?)
        .item(&item("toggle-theme", "Cambiar tema", "Toggle theme")?)
        .separator()
        .fullscreen()
        .build()?;
    menu = menu.items(&[&file.build()?, &edit, &repo, &view]);
    if !cfg!(target_os = "macos") {
        menu = menu.item(
            &SubmenuBuilder::new(app, t("Ayuda", "Help"))
                .item(&item("about", "Acerca de GitFlow", "About GitFlow")?)
                .build()?,
        );
    }
    menu.build()
}

pub fn install(app: &AppHandle, language: Option<&str>) -> tauri::Result<()> {
    app.set_menu(build(app, language != Some("es"))?)?;
    Ok(())
}

#[tauri::command]
pub fn set_menu_language(app: AppHandle, language: String) -> Result<(), String> {
    install(&app, Some(&language)).map_err(|e| e.to_string())
}
