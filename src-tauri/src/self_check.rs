//! `gitflow-desktop --self-check <empty folder>`: whether this very executable, where it is
//! installed, can do its work — find git, read a history, stage part of a file, commit, push and
//! fetch — on repositories it makes in that folder and with an identity and a home of its own.
//!
//! It opens no window, reads nothing of the user's and reaches no network. What it found is printed
//! and left in `self-check.txt`: on Windows a windowed program has no console to print to.

use std::path::Path;

use crate::git::{diff, graph, lines, repo};
use crate::remote;

type Step<'a> = (&'a str, Box<dyn Fn() -> Result<String, String> + 'a>);

fn expect(what: &str, found: impl AsRef<str>, wanted: impl AsRef<str>) -> Result<(), String> {
    let (found, wanted) = (found.as_ref(), wanted.as_ref());
    if found == wanted {
        Ok(())
    } else {
        Err(format!("{what}: {found:?} instead of {wanted:?}"))
    }
}

fn git(at: &Path, args: &[&str]) -> Result<String, String> {
    let out = crate::git::cli::run(at, args, &[], std::time::Duration::from_secs(60))?;
    if out.success {
        Ok(out.stdout.trim_end().to_string())
    } else {
        Err(out.detail())
    }
}

/// The exit code for the process.
pub fn run(folder: &Path) -> i32 {
    let empty =
        std::fs::create_dir_all(folder).is_ok() && std::fs::read_dir(folder).is_ok_and(|mut d| d.next().is_none());
    let Some(folder) = folder.canonicalize().ok().filter(|_| empty) else {
        eprintln!("--self-check needs an empty folder");
        return 2;
    };
    // A `\\?\` path is right for Windows and wrong for git.
    let folder = Path::new(folder.to_string_lossy().trim_start_matches(r"\\?\")).to_path_buf();
    let home = folder.join("home");
    let config = home.join(".gitconfig");
    let ready = std::fs::create_dir_all(&home).and_then(|()| {
        std::fs::write(&config, "[user]\n\tname = GitFlow\n\temail = check@example.test\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n")
    });
    if let Err(error) = ready {
        eprintln!("{error}");
        return 2;
    }
    // Nothing else has started, and nothing has read these yet.
    for name in ["HOME", "USERPROFILE", "XDG_CONFIG_HOME"] {
        std::env::set_var(name, &home);
    }
    std::env::set_var("GIT_CONFIG_GLOBAL", &config);
    std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
    crate::git::no_mmap::install();

    let work = folder.join("trabajo con ñ y espacios");
    let (bare, other) = (folder.join("remoto.git"), folder.join("otra copia"));
    let at = work.to_string_lossy().into_owned();
    let text = |lines: [&str; 4]| lines.join("\n") + "\n";
    let sink = remote::silent();

    let steps: Vec<Step> = vec![
        (
            "git",
            Box::new(|| {
                let info = crate::gitexe::info();
                let _ = crate::gitexe::path()?;
                serde_json::to_string(&info).map_err(|e| e.to_string())
            }),
        ),
        (
            "open",
            Box::new(|| {
                std::fs::create_dir_all(&bare).map_err(|e| e.to_string())?;
                git(&bare, &["init", "-q", "--bare", "-b", "main"])?;
                std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
                repo::init(&at)?;
                let trusted = crate::trust::grant(&work)?;
                crate::remote::check_url(&bare.to_string_lossy())?;
                crate::git::remotes::add_remote(&at, "origin", &bare.to_string_lossy())?;
                Ok(trusted.display().to_string())
            }),
        ),
        (
            "first commit",
            Box::new(|| {
                std::fs::write(work.join("a.txt"), text(["uno", "dos", "tres", "cuatro"]))
                    .map_err(|e| e.to_string())?;
                diff::stage_all(&at)?;
                diff::commit(&at, "Primero", None, None)
            }),
        ),
        (
            "partial staging",
            Box::new(|| {
                std::fs::write(work.join("a.txt"), text(["UNO", "dos", "tres", "CUATRO"]))
                    .map_err(|e| e.to_string())?;
                let shown = diff::get_working_diff_with_context(&at, Some(3))?;
                let lines = shown
                    .iter()
                    .flat_map(|file| &file.hunks)
                    .flat_map(|hunk| &hunk.lines)
                    .filter(|line| {
                        line.content.trim_end().eq_ignore_ascii_case("uno")
                            && (line.origin == "+" || line.origin == "-")
                    })
                    .cloned()
                    .collect();
                lines::apply_lines(
                    &at,
                    &lines::LineSelection { file_path: "a.txt".into(), lines },
                    lines::LineOp::Stage,
                )?;
                expect("the index", git(&work, &["show", ":a.txt"])?, "UNO\ndos\ntres\ncuatro")?;
                Ok("one line of two".into())
            }),
        ),
        (
            "commit",
            Box::new(|| {
                let oid = diff::commit(&at, "Solo la primera línea", None, None)?;
                expect("HEAD", git(&work, &["rev-parse", "HEAD"])?, &oid)?;
                expect("the rest", git(&work, &["status", "--porcelain=v1"])?, " M a.txt")?;
                let view = graph::View::default();
                let page = graph::page(&at, &view, 0, 50, None)?;
                expect("the graph", page.total.to_string(), "2")?;
                Ok(oid)
            }),
        ),
        (
            "push",
            Box::new(|| {
                remote::push_branch(&sink, &at, "main", Some("origin"))?;
                let there = git(&bare, &["rev-parse", "main"])?;
                expect("the remote", &there, git(&work, &["rev-parse", "HEAD"])?)?;
                Ok(there)
            }),
        ),
        (
            "fetch",
            Box::new(|| {
                remote::clone(&sink, &bare.to_string_lossy(), &other.to_string_lossy(), false, None)?;
                git(&other, &["commit", "-q", "--allow-empty", "-m", "De otra copia"])?;
                git(&other, &["push", "-q"])?;
                let all = remote::FetchOptions { remote: None, all: true, prune: true, automatic: false, deepen: None };
                remote::fetch(&sink, &at, &all)?;
                expect("origin/main", git(&work, &["rev-parse", "origin/main"])?, git(&bare, &["rev-parse", "main"])?)?;
                expect("fsck", git(&work, &["fsck", "--no-progress", "--no-dangling"])?, "")?;
                Ok("one commit".into())
            }),
        ),
    ];

    let version = serde_json::from_str::<serde_json::Value>(include_str!("../../package.json"))
        .ok()
        .and_then(|package| package["version"].as_str().map(str::to_string))
        .unwrap_or_default();
    let mut report = format!("GitFlow {version} {} {}\n", std::env::consts::OS, std::env::consts::ARCH);
    let mut code = 0;
    for (name, step) in steps {
        match step() {
            Ok(found) => report += &format!("ok    {name}: {found}\n"),
            Err(error) => {
                report += &format!("FAIL  {name}: {}\n", crate::redact::scrub(&error));
                code = 1;
                break;
            }
        }
    }
    print!("{report}");
    if std::fs::write(folder.join("self-check.txt"), &report).is_err() {
        code = 1;
    }
    code
}
