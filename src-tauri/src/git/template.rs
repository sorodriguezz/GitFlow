//! `commit.template`: what a team wants its messages to begin with.

use std::io::Read;
use std::path::Path;

use serde::Serialize;

use super::repo::open;

/// A message, not a book: what is over this is not one.
const MOST: u64 = 64 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Template {
    /// What goes in the message, without the lines git takes out.
    pub text: String,
    /// Those lines: what whoever wrote it explains.
    pub hint: String,
}

/// The one that is configured. A repository that is not trusted could name any file of the person's, so
/// there it is not read.
pub fn read(path: &str) -> Result<Option<Template>, String> {
    let repo = open(path)?;
    let config = repo.config().map_err(|e| e.message().to_string())?;
    let Ok(configured) = config.get_path("commit.template") else { return Ok(None) };
    if configured.as_os_str().is_empty() || !crate::trust::is_trusted(Path::new(path)) {
        return Ok(None);
    }
    let file = match repo.workdir() {
        Some(root) if configured.is_relative() => root.join(configured),
        _ => configured,
    };
    let mut raw = Vec::new();
    // One that is not there is not a reason to stop anybody from committing.
    let Ok(open) = std::fs::File::open(file) else { return Ok(None) };
    if !open.metadata().is_ok_and(|meta| meta.is_file()) || open.take(MOST).read_to_end(&mut raw).is_err() {
        return Ok(None);
    }
    let mark = config
        .get_string("core.commentChar")
        .ok()
        .or_else(|| config.get_string("core.commentString").ok())
        .filter(|mark| !mark.is_empty() && mark != "auto")
        .unwrap_or_else(|| "#".into());
    Ok(Some(split(&String::from_utf8_lossy(&raw), &mark)).filter(|one| !one.text.is_empty() || !one.hint.is_empty()))
}

fn split(raw: &str, mark: &str) -> Template {
    let (hint, text): (Vec<&str>, Vec<&str>) = raw.lines().partition(|line| line.starts_with(mark));
    let hint: Vec<&str> = hint.iter().map(|line| line[mark.len()..].trim()).collect();
    Template { text: text.join("\n").trim_end().to_string(), hint: hint.join("\n").trim().to_string() }
}

#[cfg(test)]
mod tests {
    use super::super::testing::World;
    use super::*;

    #[test]
    fn gives_what_it_says_and_what_it_explains() {
        let w = World::new();
        assert_eq!(read(w.path()).unwrap(), None);
        w.git(&["config", "commit.template", "docs/message.txt"]);
        assert_eq!(read(w.path()).unwrap(), None, "a file that is not there");
        w.commit("docs/message.txt", "# In a few words\n\n\nTicket: \n# Why, not what\n", "template");
        let seen = read(w.path()).unwrap().unwrap();
        assert_eq!(seen, Template { text: "\n\nTicket:".into(), hint: "In a few words\nWhy, not what".into() });
        w.git(&["config", "core.commentChar", ";"]);
        assert!(read(w.path()).unwrap().unwrap().text.starts_with("# In a few words"));
    }
}
