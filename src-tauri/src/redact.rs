//! Takes credentials out of anything that is about to be shown, logged or stored.
//!
//! An error message is written by whatever failed, and git repeats what it was given: a clone URL
//! with the token in it, a header, a hook that printed its environment. Deliberately broad: a false
//! positive costs a `***`.

use std::sync::OnceLock;

pub fn scrub(text: &str) -> String {
    static PATTERNS: OnceLock<Vec<(regex::Regex, &'static str)>> = OnceLock::new();
    let patterns = PATTERNS.get_or_init(|| {
        [
            // `https://user:token@host`, and a lone token as the user name (`https://ghp_…@host`).
            (r"(?i)([a-z][a-z0-9+.-]*://)[^/\s:@]+:[^/\s@]*@", "${1}***@"),
            (r"(?i)(https?://)[^/\s:@]+@", "${1}***@"),
            (r"(?i)\b(bearer|basic|token)\s+[a-z0-9._~+/=-]{8,}", "$1 ***"),
            (
                r#"(?i)\b((?:[a-z0-9]+[_-])*(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|authorization|auth|pat))(["']?\s*[:=]\s*["']?)[^\s"'&,;]+"#,
                "$1$2***",
            ),
            (r"([?&](?i:access_token|token|key|sig|signature|secret)=)[^&\s]+", "${1}***"),
            (
                r"\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})",
                "***",
            ),
        ]
        .into_iter()
        .filter_map(|(pattern, with)| regex::Regex::new(pattern).ok().map(|re| (re, with)))
        .collect()
    });
    let mut out = text.to_string();
    for (re, with) in patterns {
        out = re.replace_all(&out, *with).into_owned();
    }
    out
}

/// A remote's URL as it may be shown: without user, password or query.
pub fn url(raw: &str) -> String {
    match url::Url::parse(raw) {
        Ok(mut parsed) if parsed.has_host() => {
            let ssh_user = parsed.scheme() == "ssh" && parsed.password().is_none();
            if !ssh_user && (!parsed.username().is_empty() || parsed.password().is_some()) {
                let _ = parsed.set_username("");
                let _ = parsed.set_password(None);
            }
            parsed.set_query(None);
            parsed.set_fragment(None);
            parsed.to_string()
        }
        _ => scrub(raw),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_never_survive() {
        for (text, secret) in [
            ("fatal: unable to access 'https://ana:hunter2x@git.example/x.git/'", "hunter2x"),
            ("fatal: https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/a/b", "ghp_abc"),
            ("Authorization: Bearer abcdef0123456789", "abcdef0123456789"),
            ("DB_PASSWORD=correcthorse", "correcthorse"),
            ("GET https://x.example/a?access_token=zzzzzz&b=1", "zzzzzz"),
        ] {
            assert!(!scrub(text).contains(secret), "{}", scrub(text));
        }
        assert_eq!(scrub("Already up to date."), "Already up to date.");
    }

    #[test]
    fn a_url_keeps_what_identifies_it() {
        assert_eq!(url("https://ana:x@git.example/a/b.git?token=1"), "https://git.example/a/b.git");
        assert_eq!(url("git@github.com:a/b.git"), "git@github.com:a/b.git");
        assert_eq!(url("ssh://git@host:22/a.git"), "ssh://git@host:22/a.git");
        assert_eq!(url("/srv/bare repo.git"), "/srv/bare repo.git");
    }
}
