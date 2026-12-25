//! Times what the graph asks of a repository, without the window: `measure <repository>`.

use std::sync::atomic::AtomicBool;
use std::time::Instant;

use gitflow_lib::git::graph::{locate, page, search, LogFilter, View};

fn timed<T>(name: &str, f: impl FnOnce() -> T) -> T {
    let at = Instant::now();
    let out = f();
    println!("{name}\t{:.1}", at.elapsed().as_secs_f64() * 1000.0);
    out
}

fn main() {
    let path = std::env::args().nth(1).expect("the path of a repository");
    let view = View::default();
    let first = timed("first page", || page(&path, &view, 0, 200, None)).expect("a page");
    println!("commits\t{}\nlanes\t{}", first.total, first.width);
    let expected = Some(first.sequence.as_str());
    timed("next page", || page(&path, &view, 200, 200, expected)).expect("a page");
    let deep = timed("deep page", || page(&path, &view, first.total * 9 / 10, 200, expected)).expect("a page");
    let id = &deep.commits.last().expect("commits").id;
    timed("locate a deep commit", || locate(&path, &view, id)).expect("a place");
    let stop = AtomicBool::new(false);
    let text = LogFilter { text: Some("nothing says this".into()), ..Default::default() };
    timed("search every message", || search(&path, &view, &text, 5000, None, &stop)).expect("a search");
    let by_path = LogFilter { path: Some("src/m1/f1.txt".into()), ..Default::default() };
    timed("search by path", || search(&path, &view, &by_path, 5000, None, &stop)).expect("a search");
    timed("status", || gitflow_lib::git::repo::get_status(&path)).expect("a status");
    timed("branches", || gitflow_lib::git::branch::list_branches(&path)).expect("branches");
}
