use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct SidecarHandle {
    pub port: u16,
    child: Arc<Mutex<Option<Child>>>,
}

impl SidecarHandle {
    pub fn stop(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

impl Drop for SidecarHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

fn find_free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .ok()
        .and_then(|l| l.local_addr().ok())
        .map(|a| a.port())
        .unwrap_or(0)
}

pub(crate) fn strip_verbatim_prefix(path: PathBuf) -> PathBuf {
    // Node.js fails with EISDIR (lstat 'F:') when given Windows verbatim \\?\ paths from Tauri resource_dir().
    #[cfg(windows)]
    {
        let s = path.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path
}

pub(crate) fn path_eq(a: &str, b: &str) -> bool {
    #[cfg(windows)]
    {
        a.eq_ignore_ascii_case(b)
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}

fn resolve_node_binary() -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        // GUI apps launched from Finder often miss Homebrew/MacPorts in PATH.
        for candidate in [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/opt/local/bin/node",
        ] {
            let p = PathBuf::from(candidate);
            if p.is_file() {
                return p;
            }
        }
    }
    PathBuf::from("node")
}

pub fn start_sidecar(script_path: PathBuf, data_dir: PathBuf) -> Option<SidecarHandle> {
    let script_path = strip_verbatim_prefix(script_path);
    let data_dir = strip_verbatim_prefix(data_dir);
    if !script_path.is_file() {
        return None;
    }
    let port = find_free_port();
    if port == 0 {
        return None;
    }
    let stderr_stdio = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(data_dir.join("sidecar.log"))
        .map(Stdio::from)
        .unwrap_or_else(|_| Stdio::null());
    let node_bin = resolve_node_binary();
    let mut cmd = Command::new(&node_bin);
    cmd.arg(&script_path)
        .arg("--port")
        .arg(port.to_string())
        .arg("--data-dir")
        .arg(&data_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(stderr_stdio);

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.spawn() {
        Ok(child) => Some(SidecarHandle {
            port,
            child: Arc::new(Mutex::new(Some(child))),
        }),
        Err(err) => {
            eprintln!("failed to start sidecar with {}: {err}", node_bin.display());
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn strips_windows_verbatim_prefix() {
        assert_eq!(
            strip_verbatim_prefix(PathBuf::from(r"\\?\F:\MusicPlayre\sidecar\music-bridge.cjs")),
            PathBuf::from(r"F:\MusicPlayre\sidecar\music-bridge.cjs")
        );
        assert_eq!(
            strip_verbatim_prefix(PathBuf::from(r"\\?\UNC\server\share\music-bridge.cjs")),
            PathBuf::from(r"\\server\share\music-bridge.cjs")
        );
        assert_eq!(
            strip_verbatim_prefix(PathBuf::from(r"F:\MusicPlayre\sidecar\music-bridge.cjs")),
            PathBuf::from(r"F:\MusicPlayre\sidecar\music-bridge.cjs")
        );
    }

    #[test]
    fn path_eq_respects_platform_case_sensitivity() {
        assert!(path_eq("/Music/Pop", "/Music/Pop"));
        #[cfg(windows)]
        assert!(path_eq("/Music/Pop", "/music/pop"));
        #[cfg(not(windows))]
        assert!(!path_eq("/Music/Pop", "/music/pop"));
    }
}
