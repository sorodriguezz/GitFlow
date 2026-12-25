//! Every child process GitFlow launches is built and stopped here.
//!
//! On Windows a console program started from a windowed one gets a console window of its own that
//! flashes on screen; `CREATE_NO_WINDOW` is what stops that, so no other file calls `Command::new`.
//! On Unix each child leads a process group, so stopping it also stops what it started: ssh, a
//! credential helper, the node under a hook.

use std::ffi::OsStr;
use std::process::{Child, Command};
use std::time::{Duration, Instant};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn command(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd
}

/// Stops `child` and everything under it: asked first, so git removes its own lock files, and killed
/// after `grace` if it is still there. Only ever a process this app started.
pub fn stop_tree(child: &mut Child, grace: Duration) {
    #[cfg(unix)]
    {
        // The pid is the group id (`process_group(0)` above); a negative pid names the group.
        let group = -(child.id() as i32);
        // SAFETY: `kill` takes only integers, and a group that already exited answers ESRCH.
        unsafe { libc::kill(group, libc::SIGTERM) };
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline {
            if matches!(child.try_wait(), Ok(Some(_)) | Err(_)) {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        // Whatever ignored the request, the leader included.
        // SAFETY: as above.
        unsafe { libc::kill(group, libc::SIGKILL) };
    }
    #[cfg(windows)]
    {
        let _ = grace;
        let _ = Instant::now();
        let _ = command("taskkill").args(["/PID", &child.id().to_string(), "/T", "/F"]).output();
    }
    let _ = child.kill();
    let _ = child.wait();
}
