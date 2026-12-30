//! 桌面 AI 接入检查。程序路径和参数由宿主生成，不接受前端传入的可执行文件或命令。
use serde::Serialize;
use std::env;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::Manager;

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Setup {
    node_path: Option<String>,
    node_version: Option<String>,
    script_path: Option<String>,
    local_id: Option<String>,
    error: Option<&'static str>,
    verified: bool,
}

// Tauri 资源目录可能带 Windows 扩展路径前缀。Node 对这种入口路径会报 EISDIR。
fn normal_path(path: &Path) -> Option<String> {
    let s = path.to_str()?;
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
        return Some(format!(r"\\{unc}"));
    }
    let plain = s.strip_prefix(r"\\?\").unwrap_or(s);
    if plain.starts_with(r"\\.\") || !Path::new(plain).is_absolute() {
        return None;
    }
    Some(plain.to_owned())
}

fn node_candidates() -> Vec<PathBuf> {
    // 桌面应用可能在安装 Node 之前就已启动。补查默认位置，跳过空目录、相对路径和网络共享。
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect();
    for (base, suffix) in [
        ("ProgramFiles", "nodejs"),
        ("ProgramFiles(x86)", "nodejs"),
        ("LOCALAPPDATA", "Programs/nodejs"),
        ("LOCALAPPDATA", "Volta/bin"),
        ("NVM_SYMLINK", ""),
    ] {
        if let Some(dir) = env::var_os(base) {
            dirs.push(PathBuf::from(dir).join(suffix));
        }
    }
    let mut seen = std::collections::HashSet::new();
    dirs.into_iter()
        .filter_map(|dir| normal_path(&dir))
        .filter(|dir| !dir.starts_with(['\\', '/']) || !cfg!(windows))
        .map(|dir| PathBuf::from(dir).join(format!("node{}", env::consts::EXE_SUFFIX)))
        .filter(|file| seen.insert(file.to_string_lossy().to_lowercase()) && file.is_file())
        .collect()
}

fn run(node: &Path, args: &[&str], limit: Duration) -> Result<(bool, Vec<u8>), &'static str> {
    let mut command = Command::new(node);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .args(args)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env_remove("ZELOC_DESKTOP")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "check_failed")?;
    let start = Instant::now();
    // 版本和诊断均只返回很短的结果。限制输出和总等待时间，避免子进程卡住界面。
    let mut out = child.stdout.take().unwrap().take(4097);
    let (tx, rx) = std::sync::mpsc::channel();
    let reader = std::thread::Builder::new().spawn(move || {
        let mut bytes = Vec::new();
        if out.read_to_end(&mut bytes).is_ok() && bytes.len() <= 4096 {
            let _ = tx.send(bytes);
        }
    });
    let error = loop {
        if reader.is_err() {
            break "check_failed";
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                let bytes = rx
                    .recv_timeout(limit.saturating_sub(start.elapsed()))
                    .map_err(|_| "check_failed")?;
                return Ok((status.success(), bytes));
            }
            Err(_) => break "check_failed",
            Ok(None) if start.elapsed() >= limit => break "check_timeout",
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    let _ = child.kill();
    let _ = child.wait();
    Err(error)
}

fn version(bytes: &[u8]) -> Option<(&str, u32)> {
    let value = std::str::from_utf8(bytes).ok()?.trim();
    let mut parts = value.strip_prefix('v')?.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    parts.next()?.parse::<u32>().ok()?;
    parts.next()?.parse::<u32>().ok()?;
    parts.next().is_none().then_some((value, major))
}

fn detect_node(setup: &mut Setup) {
    let deadline = Instant::now() + Duration::from_secs(5);
    setup.error = Some("node_missing");
    for node in node_candidates() {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        if setup.node_version.is_none() {
            setup.error = Some("node_failed");
        }
        let Ok((true, bytes)) = run(&node, &["--version"], remaining.min(Duration::from_secs(2)))
        else {
            continue;
        };
        if let Some((value, major)) = version(&bytes) {
            setup.node_path = normal_path(&node);
            setup.node_version = Some(value.to_owned());
            if major >= 22 {
                setup.error = None;
                return;
            }
            setup.error = Some("node_outdated");
        }
    }
}

fn verify(success: bool, bytes: &[u8]) -> Result<(), &'static str> {
    // 只返回白名单错误码，不能将命令输出、仪器资料或凭据带到 UI 和日志。
    let result: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| "check_failed")?;
    if success && result["ok"] == true && result["tools"].as_u64().is_some_and(|n| n > 0) {
        return Ok(());
    }
    Err(match result["error"].as_str() {
        Some("access_closed") => "access_closed",
        Some("check_timeout" | "response_timeout" | "request_timeout") => "check_timeout",
        Some("local_bridge_unavailable") => "local_bridge_unavailable",
        _ => "check_failed",
    })
}

fn inspect(resources: Option<PathBuf>, test: bool) -> Setup {
    let mut setup = Setup {
        script_path: resources
            .map(|dir| dir.join("AI").join("zeloc-desktop.mjs"))
            .and_then(|file| normal_path(&file))
            .filter(|file| Path::new(file).is_file()),
        local_id: crate::desktop_bridge::local_pipe_id().ok(),
        ..Setup::default()
    };
    detect_node(&mut setup);
    if setup.error.is_some() {
        return setup;
    }
    let Some(script) = setup.script_path.as_deref() else {
        setup.error = Some("script_missing");
        return setup;
    };
    let Some(local_id) = setup.local_id.as_deref() else {
        setup.error = Some("local_bridge_unavailable");
        return setup;
    };
    if test {
        let node = Path::new(setup.node_path.as_ref().unwrap());
        let args = [script, "--local", local_id, "selftest"];
        setup.error = run(node, &args, Duration::from_secs(12))
            .and_then(|(ok, bytes)| verify(ok, &bytes))
            .err();
        setup.verified = setup.error.is_none();
    }
    setup
}

#[tauri::command]
pub async fn desktop_ai_setup(app: tauri::AppHandle, test: bool) -> Result<Setup, &'static str> {
    let resources = app.path().resource_dir().ok();
    tauri::async_runtime::spawn_blocking(move || inspect(resources, test))
        .await
        .map_err(|_| "check_failed")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn strips_extended_prefix_without_breaking_unc_or_spaces() {
        assert_eq!(
            normal_path(Path::new(r"\\?\E:\Zeloc I&M Studio\AI\zeloc-desktop.mjs")).as_deref(),
            Some(r"E:\Zeloc I&M Studio\AI\zeloc-desktop.mjs")
        );
        assert_eq!(
            normal_path(Path::new(r"\\?\UNC\server\share\AI\脚本.mjs")).as_deref(),
            Some(r"\\server\share\AI\脚本.mjs")
        );
        assert!(normal_path(Path::new(r".\node.exe")).is_none());
        assert!(normal_path(Path::new(r"\\.\pipe\test")).is_none());
    }

    #[test]
    fn strict_version_and_diagnostic_results() {
        assert_eq!(version(b"v22.1.0\r\n"), Some(("v22.1.0", 22)));
        assert_eq!(version(b"v20.0.1").unwrap().1, 20);
        assert_eq!(version(b"v22.2.0\nunexpected"), None);
        assert_eq!(verify(true, br#"{"ok":true,"tools":15}"#), Ok(()));
        assert_eq!(
            verify(false, br#"{"ok":true,"tools":15}"#),
            Err("check_failed")
        );
        assert_eq!(
            verify(true, br#"{"ok":true,"tools":0}"#),
            Err("check_failed")
        );
        assert_eq!(
            verify(false, br#"{"ok":false,"error":"access_closed"}"#),
            Err("access_closed")
        );
        assert_eq!(
            verify(false, br#"{"error":"private details"}"#),
            Err("check_failed")
        );
    }

    #[test]
    fn installed_node_diagnostics_are_available_without_the_script() {
        let setup = inspect(None, false);
        assert_eq!(setup.error, Some("script_missing"));
        assert!(!setup.verified);
        let node = Path::new(setup.node_path.as_ref().unwrap());
        assert!(node.is_absolute() && node.is_file());
        assert_eq!(
            run(
                node,
                &["-e", "setTimeout(()=>{},5000)"],
                Duration::from_millis(100)
            ),
            Err("check_timeout")
        );
    }
}
