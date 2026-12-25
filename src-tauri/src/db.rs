//! GitFlow's own data: workspaces, the repositories in them, preferences, drafts, and which
//! repositories are trusted. The repository is the only source of what git knows; none of that is
//! copied here, and no credential is either.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

/// One entry for each version of the schema, run in order from the one the file is at.
const MIGRATIONS: &[&str] = &["
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT,
        position INTEGER NOT NULL,
        identity_name TEXT,
        identity_email TEXT
    );
    CREATE TABLE repos (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        path TEXT NOT NULL,
        -- One spelling of the folder, to know it again.
        path_key TEXT NOT NULL,
        remote TEXT,
        color TEXT,
        grouping TEXT,
        position INTEGER NOT NULL,
        opened_at INTEGER NOT NULL DEFAULT 0,
        UNIQUE (workspace_id, path_key)
    );
    CREATE TABLE trusted (git_dir TEXT PRIMARY KEY, since INTEGER NOT NULL);
    -- What is remembered of a repository: hidden refs, favourites, how to pull. By shared git folder.
    CREATE TABLE repo_prefs (git_dir TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (git_dir, key));
    -- A message half written, one for each worktree.
    CREATE TABLE drafts (worktree TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE messages (git_dir TEXT NOT NULL, message TEXT NOT NULL, used_at INTEGER NOT NULL, PRIMARY KEY (git_dir, message));
"];

pub struct Db(Mutex<Connection>);

fn text(e: rusqlite::Error) -> String {
    e.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub identity_name: Option<String>,
    pub identity_email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Repo {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub path: String,
    /// Its main remote, without credentials: how a folder that moved is told from another one.
    pub remote: Option<String>,
    pub color: Option<String>,
    pub grouping: Option<String>,
    pub opened_at: i64,
}

fn repo_row(row: &rusqlite::Row) -> rusqlite::Result<Repo> {
    Ok(Repo {
        id: row.get(0)?,
        workspace_id: row.get(1)?,
        name: row.get(2)?,
        path: row.get(3)?,
        remote: row.get(4)?,
        color: row.get(5)?,
        grouping: row.get(6)?,
        opened_at: row.get(7)?,
    })
}

const REPO: &str = "id, workspace_id, name, path, remote, color, grouping, opened_at";

impl Db {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(dir) = path.parent() {
            crate::paths::private_dir(dir.to_path_buf());
        }
        let conn = Connection::open(path).map_err(text)?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")
            .map_err(text)?;
        let db = Db(Mutex::new(conn));
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> Result<(), String> {
        let mut conn = self.conn();
        let at: usize =
            conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).map_err(text)?.max(0) as usize;
        if at > MIGRATIONS.len() {
            // Written by a newer GitFlow: guessing at it could lose what that one kept.
            return Err("NEWER_DATABASE: these data were written by a newer version of GitFlow".into());
        }
        for (i, sql) in MIGRATIONS.iter().enumerate().skip(at) {
            let tx = conn.transaction().map_err(text)?;
            tx.execute_batch(sql).map_err(text)?;
            tx.execute_batch(&format!("PRAGMA user_version = {}", i + 1)).map_err(text)?;
            tx.commit().map_err(text)?;
        }
        Ok(())
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }

    // ---- settings

    pub fn settings(&self) -> Result<std::collections::HashMap<String, String>, String> {
        let conn = self.conn();
        let mut query = conn.prepare("SELECT key, value FROM settings").map_err(text)?;
        let rows = query.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }

    pub fn setting(&self, key: &str) -> Option<String> {
        self.conn()
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    pub fn set_setting(&self, key: &str, value: Option<&str>) -> Result<(), String> {
        let conn = self.conn();
        match value {
            Some(value) => conn.execute(
                "INSERT INTO settings VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
                [key, value],
            ),
            None => conn.execute("DELETE FROM settings WHERE key = ?1", [key]),
        }
        .map(|_| ())
        .map_err(text)
    }

    // ---- workspaces

    pub fn workspaces(&self) -> Result<Vec<Workspace>, String> {
        let conn = self.conn();
        let mut query = conn
            .prepare("SELECT id, name, color, identity_name, identity_email FROM workspaces ORDER BY position, name")
            .map_err(text)?;
        let rows = query
            .query_map([], |r| {
                Ok(Workspace {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    color: r.get(2)?,
                    identity_name: r.get(3)?,
                    identity_email: r.get(4)?,
                })
            })
            .map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }

    pub fn create_workspace(&self, name: &str, color: Option<&str>) -> Result<Workspace, String> {
        let name = named(name)?;
        let id = uuid::Uuid::new_v4().to_string();
        self.conn()
            .execute(
                "INSERT INTO workspaces (id, name, color, position) VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(position), 0) + 1 FROM workspaces))",
                params![id, name, color],
            )
            .map_err(text)?;
        Ok(Workspace {
            id,
            name: name.into(),
            color: color.map(str::to_string),
            identity_name: None,
            identity_email: None,
        })
    }

    pub fn update_workspace(&self, workspace: &Workspace) -> Result<(), String> {
        let name = named(&workspace.name)?;
        self.conn()
            .execute(
                "UPDATE workspaces SET name = ?2, color = ?3, identity_name = ?4, identity_email = ?5 WHERE id = ?1",
                params![workspace.id, name, workspace.color, workspace.identity_name, workspace.identity_email],
            )
            .map(|_| ())
            .map_err(text)
    }

    pub fn delete_workspace(&self, id: &str) -> Result<(), String> {
        self.conn().execute("DELETE FROM workspaces WHERE id = ?1", [id]).map(|_| ()).map_err(text)
    }

    pub fn reorder(&self, table: Table, ids: &[String]) -> Result<(), String> {
        let mut conn = self.conn();
        let tx = conn.transaction().map_err(text)?;
        let table = match table {
            Table::Workspaces => "workspaces",
            Table::Repos => "repos",
        };
        for (i, id) in ids.iter().enumerate() {
            tx.execute(&format!("UPDATE {table} SET position = ?2 WHERE id = ?1"), params![id, i as i64])
                .map_err(text)?;
        }
        tx.commit().map_err(text)
    }

    // ---- repositories

    pub fn repos(&self) -> Result<Vec<Repo>, String> {
        let conn = self.conn();
        let mut query = conn.prepare(&format!("SELECT {REPO} FROM repos ORDER BY position, name")).map_err(text)?;
        let rows = query.query_map([], repo_row).map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }

    pub fn repo(&self, id: &str) -> Result<Repo, String> {
        self.conn().query_row(&format!("SELECT {REPO} FROM repos WHERE id = ?1"), [id], repo_row).map_err(text)
    }

    /// Adds a folder to a workspace, or answers the entry it already has there.
    pub fn add_repo(&self, workspace_id: &str, path: &str, name: Option<&str>) -> Result<Repo, String> {
        let key = crate::repo_identity::canonical_path(path);
        let conn = self.conn();
        let found = conn
            .query_row(
                &format!("SELECT {REPO} FROM repos WHERE workspace_id = ?1 AND path_key = ?2"),
                [workspace_id, &key],
                repo_row,
            )
            .optional()
            .map_err(text)?;
        if let Some(found) = found {
            return Ok(found);
        }
        let own =
            Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string());
        let repo = Repo {
            id: uuid::Uuid::new_v4().to_string(),
            workspace_id: workspace_id.to_string(),
            name: name.map(str::trim).filter(|n| !n.is_empty()).map(str::to_string).unwrap_or(own),
            path: path.to_string(),
            remote: crate::repo_identity::primary_remote(path).map(|url| crate::redact::url(&url)),
            color: None,
            grouping: None,
            opened_at: 0,
        };
        conn.execute(
            "INSERT INTO repos (id, workspace_id, name, path, path_key, remote, position)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, (SELECT COALESCE(MAX(position), 0) + 1 FROM repos))",
            params![repo.id, repo.workspace_id, repo.name, repo.path, key, repo.remote],
        )
        .map_err(text)?;
        Ok(repo)
    }

    /// Everything of an entry the user can change, its folder included: a repository that was moved
    /// is pointed at where it is now.
    pub fn update_repo(&self, repo: &Repo) -> Result<(), String> {
        let name = named(&repo.name)?;
        self.conn()
            .execute(
                "UPDATE repos SET name = ?2, path = ?3, path_key = ?4, color = ?5, grouping = ?6, workspace_id = ?7 WHERE id = ?1",
                params![
                    repo.id,
                    name,
                    repo.path,
                    crate::repo_identity::canonical_path(&repo.path),
                    repo.color,
                    repo.grouping,
                    repo.workspace_id
                ],
            )
            .map(|_| ())
            .map_err(|e| if e.to_string().contains("UNIQUE") { "REPO_EXISTS: ".to_string() } else { text(e) })
    }

    /// Takes the entry off the list. The folder stays where it is.
    pub fn forget_repo(&self, id: &str) -> Result<(), String> {
        self.conn().execute("DELETE FROM repos WHERE id = ?1", [id]).map(|_| ()).map_err(text)
    }

    pub fn opened(&self, path: &str) -> Result<(), String> {
        self.conn()
            .execute(
                "UPDATE repos SET opened_at = ?2 WHERE path_key = ?1",
                params![crate::repo_identity::canonical_path(path), now()],
            )
            .map(|_| ())
            .map_err(text)
    }

    // ---- trust

    pub fn trusted(&self) -> Result<Vec<PathBuf>, String> {
        let conn = self.conn();
        let mut query = conn.prepare("SELECT git_dir FROM trusted").map_err(text)?;
        let rows = query.query_map([], |r| r.get::<_, String>(0)).map_err(text)?;
        rows.map(|r| r.map(PathBuf::from)).collect::<Result<_, _>>().map_err(text)
    }

    /// Trusts the repository at `path` from now on, here and on disk.
    pub fn trust(&self, path: &str) -> Result<(), String> {
        let key = crate::trust::grant(Path::new(path))?;
        self.conn()
            .execute("INSERT OR IGNORE INTO trusted VALUES (?1, ?2)", params![key.to_string_lossy(), now()])
            .map(|_| ())
            .map_err(text)
    }

    pub fn distrust(&self, path: &str) -> Result<(), String> {
        let Some(key) = crate::trust::revoke(Path::new(path)) else { return Ok(()) };
        self.conn().execute("DELETE FROM trusted WHERE git_dir = ?1", [key.to_string_lossy()]).map(|_| ()).map_err(text)
    }

    // ---- what is remembered of a repository

    pub fn prefs(&self, repo_path: &str) -> Result<std::collections::HashMap<String, serde_json::Value>, String> {
        let conn = self.conn();
        let mut query = conn.prepare("SELECT key, value FROM repo_prefs WHERE git_dir = ?1").map_err(text)?;
        let rows = query
            .query_map([shared_key(repo_path)], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(text)?;
        let rows: Vec<(String, String)> = rows.collect::<Result<_, _>>().map_err(text)?;
        Ok(rows.into_iter().filter_map(|(k, v)| Some((k, serde_json::from_str(&v).ok()?))).collect())
    }

    pub fn set_pref(&self, repo_path: &str, key: &str, value: &serde_json::Value) -> Result<(), String> {
        let (dir, conn) = (shared_key(repo_path), self.conn());
        if value.is_null() {
            conn.execute("DELETE FROM repo_prefs WHERE git_dir = ?1 AND key = ?2", [&dir, key])
        } else {
            let value = value.to_string();
            conn.execute(
                "INSERT INTO repo_prefs VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET value = ?3",
                [&dir, key, &value],
            )
        }
        .map(|_| ())
        .map_err(text)
    }

    // ---- messages

    pub fn draft(&self, worktree: &str) -> Result<Option<String>, String> {
        let key = crate::repo_identity::canonical_path(worktree);
        self.conn()
            .query_row("SELECT value FROM drafts WHERE worktree = ?1", [key], |r| r.get(0))
            .optional()
            .map_err(text)
    }

    pub fn set_draft(&self, worktree: &str, value: Option<&str>) -> Result<(), String> {
        let (key, conn) = (crate::repo_identity::canonical_path(worktree), self.conn());
        match value {
            Some(value) => conn.execute(
                "INSERT INTO drafts VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET value = ?2, updated_at = ?3",
                params![key, value, now()],
            ),
            None => conn.execute("DELETE FROM drafts WHERE worktree = ?1", [key]),
        }
        .map(|_| ())
        .map_err(text)
    }

    pub fn messages(&self, repo_path: &str) -> Result<Vec<String>, String> {
        let conn = self.conn();
        let mut query = conn
            .prepare("SELECT message FROM messages WHERE git_dir = ?1 ORDER BY used_at DESC, rowid DESC LIMIT 50")
            .map_err(text)?;
        let rows = query.query_map([shared_key(repo_path)], |r| r.get(0)).map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }

    /// Remembers a message that was committed: the last fifty of each repository.
    pub fn used_message(&self, repo_path: &str, message: &str) -> Result<(), String> {
        let (dir, conn) = (shared_key(repo_path), self.conn());
        conn.execute(
            "INSERT INTO messages VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET used_at = ?3",
            params![dir, message.trim(), now()],
        )
        .map_err(text)?;
        conn.execute(
            "DELETE FROM messages WHERE git_dir = ?1 AND rowid NOT IN
             (SELECT rowid FROM messages WHERE git_dir = ?1 ORDER BY used_at DESC, rowid DESC LIMIT 50)",
            [&dir],
        )
        .map(|_| ())
        .map_err(text)
    }

    /// Forgets drafts nobody came back to in half a year.
    pub fn clean(&self) {
        let _ = self.conn().execute("DELETE FROM drafts WHERE updated_at < ?1", [now() - 180 * 86_400]);
    }
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Table {
    Workspaces,
    Repos,
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

fn named(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        Err("INVALID_NAME: ".into())
    } else {
        Ok(name)
    }
}

/// The shared git folder, which every worktree of a repository has in common.
fn shared_key(repo_path: &str) -> String {
    crate::trust::key_of(Path::new(repo_path))
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| crate::repo_identity::canonical_path(repo_path))
}

/// Reads the workspaces and folders of a CodeFlow database the user picked, and adds the ones chosen.
///
/// The file is copied first, with its journal, and the copy is what is opened: the other app may be
/// running, and nothing is ever written to its data. Names and folders are all that is read. No
/// identity, trust, token or connection comes along.
pub mod import {
    use super::*;

    #[derive(Debug, Clone, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Found {
        pub workspace: String,
        pub color: Option<String>,
        pub repos: Vec<FoundRepo>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct FoundRepo {
        pub name: String,
        pub path: String,
        /// `new`, `here` (that workspace has it already), `gone` (no such folder), `not_git`.
        pub state: String,
    }

    pub const NOT_CODEFLOW: &str = "NOT_CODEFLOW: that file is not a CodeFlow database";

    fn read_all(file: &Path) -> Result<Vec<Found>, String> {
        let dir = crate::paths::private_dir(crate::paths::scratch().join(format!("import-{}", uuid::Uuid::new_v4())));
        let copy = dir.join("copy.db");
        let result = (|| {
            std::fs::copy(file, &copy).map_err(|e| e.to_string())?;
            for ext in ["-wal", "-shm"] {
                let beside = PathBuf::from(format!("{}{ext}", file.display()));
                if beside.is_file() {
                    let _ = std::fs::copy(&beside, format!("{}{ext}", copy.display()));
                }
            }
            let conn = Connection::open(&copy).map_err(|_| NOT_CODEFLOW.to_string())?;
            let whole: String =
                conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0)).map_err(|_| NOT_CODEFLOW.to_string())?;
            if whole != "ok" {
                return Err("IMPORT_BUSY: the copy is not whole; close the other app and try again".to_string());
            }
            let mut query = conn
                .prepare(
                    "SELECT w.id, w.name, w.color, p.name, p.local_path FROM workspaces w
                     LEFT JOIN projects p ON p.workspace_id = w.id ORDER BY w.sort_order, w.name, p.sort_order, p.name",
                )
                .map_err(|_| NOT_CODEFLOW.to_string())?;
            let rows = query
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, Option<String>>(4)?,
                    ))
                })
                .map_err(text)?;
            let mut out: Vec<(String, Found)> = Vec::new();
            for row in rows {
                let (id, workspace, color, name, path) = row.map_err(text)?;
                if out.last().is_none_or(|(last, _)| *last != id) {
                    out.push((id, Found { workspace, color, repos: vec![] }));
                }
                if let (Some(name), Some(path), Some((_, found))) = (name, path, out.last_mut()) {
                    found.repos.push(FoundRepo { name, path, state: "new".into() });
                }
            }
            Ok(out.into_iter().map(|(_, f)| f).collect())
        })();
        let _ = std::fs::remove_dir_all(&dir);
        result
    }

    pub fn preview(db: &Db, file: &Path) -> Result<Vec<Found>, String> {
        let mut found = read_all(file)?;
        let (workspaces, repos) = (db.workspaces()?, db.repos()?);
        for group in &mut found {
            let own = workspaces.iter().find(|w| w.name.eq_ignore_ascii_case(group.workspace.trim()));
            let mut seen = std::collections::HashSet::new();
            group.repos.retain(|r| seen.insert(crate::repo_identity::canonical_path(&r.path)));
            for repo in &mut group.repos {
                let key = crate::repo_identity::canonical_path(&repo.path);
                let here = own.is_some_and(|w| {
                    repos.iter().any(|r| r.workspace_id == w.id && crate::repo_identity::canonical_path(&r.path) == key)
                });
                repo.state = if here {
                    "here"
                } else if !Path::new(&repo.path).is_dir() {
                    "gone"
                } else if !Path::new(&repo.path).join(".git").exists() {
                    "not_git"
                } else {
                    "new"
                }
                .into();
            }
        }
        Ok(found)
    }

    /// Adds what was chosen, all or nothing. A workspace with the same name takes the repositories in.
    pub fn apply(db: &Db, chosen: &[Found]) -> Result<usize, String> {
        db.conn().execute_batch("BEGIN IMMEDIATE").map_err(text)?;
        let done = (|| {
            let mut added = 0;
            for group in chosen {
                let own = db.workspaces()?.into_iter().find(|w| w.name.eq_ignore_ascii_case(group.workspace.trim()));
                let own = match own {
                    Some(own) => own,
                    None => db.create_workspace(&group.workspace, group.color.as_deref())?,
                };
                for repo in &group.repos {
                    let before = db.repos()?.len();
                    db.add_repo(&own.id, &repo.path, Some(&repo.name))?;
                    added += db.repos()?.len() - before;
                }
            }
            Ok(added)
        })();
        db.conn().execute_batch(if done.is_ok() { "COMMIT" } else { "ROLLBACK" }).map_err(text)?;
        done
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> (tempfile::TempDir, Db) {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("own/gitflow.db")).unwrap();
        (dir, db)
    }

    #[test]
    fn a_folder_is_in_a_workspace_once_and_forgetting_it_leaves_it_on_disk() {
        let (dir, db) = db();
        let folder = dir.path().join("a repo");
        git2::Repository::init(&folder).unwrap();
        let path = folder.to_str().unwrap();
        let one = db.create_workspace("One", None).unwrap();
        let two = db.create_workspace("Two", Some("#123456")).unwrap();
        let first = db.add_repo(&one.id, path, None).unwrap();
        assert_eq!(first.name, "a repo");
        assert_eq!(db.add_repo(&one.id, &format!("{path}/"), Some("other")).unwrap().id, first.id);
        db.add_repo(&two.id, path, None).unwrap();
        db.forget_repo(&first.id).unwrap();
        db.delete_workspace(&two.id).unwrap();
        assert!(db.repos().unwrap().is_empty() && folder.join(".git").exists());
        assert!(db.create_workspace("  ", None).is_err());
    }

    #[test]
    fn worktrees_share_preferences_but_not_their_draft() {
        let (dir, db) = db();
        let main = dir.path().join("main");
        let repo = git2::Repository::init(&main).unwrap();
        let sig = git2::Signature::now("t", "t@example.invalid").unwrap();
        let tree = repo.find_tree(repo.index().unwrap().write_tree().unwrap()).unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "c", &tree, &[]).unwrap();
        let linked = dir.path().join("linked");
        repo.worktree("linked", &linked, None).unwrap();
        let (main, linked) = (main.to_str().unwrap(), linked.to_str().unwrap());
        db.set_pref(main, "hidden", &serde_json::json!(["refs/heads/x"])).unwrap();
        assert_eq!(db.prefs(linked).unwrap()["hidden"][0], "refs/heads/x");
        db.set_draft(main, Some("mine")).unwrap();
        assert_eq!(db.draft(linked).unwrap(), None);
        for i in 0..60 {
            db.used_message(main, &format!("message {i}")).unwrap();
        }
        let messages = db.messages(linked).unwrap();
        assert_eq!((messages.len(), messages[0].as_str()), (50, "message 59"));
        db.trust(main).unwrap();
        assert_eq!(db.trusted().unwrap().len(), 1);
        db.distrust(linked).unwrap();
        assert!(db.trusted().unwrap().is_empty());
    }

    #[test]
    fn a_newer_database_is_not_touched() {
        let (dir, db) = db();
        db.conn().execute_batch("PRAGMA user_version = 99").unwrap();
        drop(db);
        assert!(Db::open(&dir.path().join("own/gitflow.db")).err().unwrap().starts_with("NEWER_DATABASE"));
    }

    #[test]
    fn importing_reads_a_copy_and_adds_only_what_was_chosen() {
        let (dir, db) = db();
        let other = dir.path().join("codeflow.db");
        let folder = dir.path().join("api");
        git2::Repository::init(&folder).unwrap();
        let conn = Connection::open(&other).unwrap();
        conn.execute_batch(&format!(
            "CREATE TABLE workspaces (id TEXT, name TEXT, color TEXT, sort_order INTEGER);
             CREATE TABLE projects (id TEXT, workspace_id TEXT, name TEXT, local_path TEXT, remote_url TEXT, sort_order INTEGER);
             INSERT INTO workspaces VALUES ('w', 'Trabajo', '#6366f1', 0), ('e', 'Vacío', NULL, 1);
             INSERT INTO projects VALUES ('p', 'w', 'API', '{0}', 'https://ana:token@x.example/a', 0),
                                         ('q', 'w', 'Twice', '{0}/', NULL, 1), ('r', 'w', 'Gone', '/nowhere/x', NULL, 2);",
            folder.display()
        ))
        .unwrap();
        drop(conn);
        let before = std::fs::read(&other).unwrap();
        let mut found = import::preview(&db, &other).unwrap();
        assert_eq!(found.len(), 2);
        let states: Vec<&str> = found[0].repos.iter().map(|r| r.state.as_str()).collect();
        assert_eq!(states, ["new", "gone"]);
        assert!(db.workspaces().unwrap().is_empty(), "looking changes nothing");
        found.truncate(1);
        found[0].repos.truncate(1);
        assert_eq!(import::apply(&db, &found).unwrap(), 1);
        assert_eq!(import::apply(&db, &found).unwrap(), 0);
        assert_eq!(import::preview(&db, &other).unwrap()[0].repos[0].state, "here");
        assert_eq!(std::fs::read(&other).unwrap(), before);
        std::fs::write(&other, "not a database at all, just some text").unwrap();
        assert_eq!(import::preview(&db, &other).unwrap_err(), import::NOT_CODEFLOW);
    }
}
