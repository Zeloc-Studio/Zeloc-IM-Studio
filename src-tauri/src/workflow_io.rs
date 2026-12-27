//! 工作流的显式文本通信。文件不能跳出默认记录目录，也不能覆盖已有文件。
use crate::data_archive::{file_is_regular, resolve_directory, roots, write_atomic, ArchiveKind};
use serde::Deserialize;
use serde_json::json;
use std::fs;
use std::io::Read;
use std::path::Path;
use tauri::AppHandle;

const LIMIT: usize = 65536;

fn valid_name(target: &str) -> bool {
    let Some((stem, extension)) = target.rsplit_once('.') else {
        return false;
    };
    if target.len() > 180
        || stem.is_empty()
        || stem.trim() != stem
        || !stem
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | ' '))
        || !matches!(
            extension.to_ascii_lowercase().as_str(),
            "csv" | "json" | "txt"
        )
    {
        return false;
    }
    let upper = stem.to_ascii_uppercase();
    !matches!(upper.as_str(), "NUL" | "PRN" | "CON" | "AUX")
        && !((upper.starts_with("LPT") || upper.starts_with("COM"))
            && upper.chars().count() == 4
            && upper.chars().last().is_some_and(char::is_numeric))
}

fn text_file(directory: &Path, op: &str, target: &str, body: &str) -> Result<String, String> {
    if !valid_name(target) || body.len() > LIMIT {
        return Err("Invalid workflow file name or text size".into());
    }
    let folder = directory.join("workflow-io");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let meta = fs::symlink_metadata(&folder).map_err(|e| e.to_string())?;
    if !meta.is_dir() || meta.is_symlink() {
        return Err("Invalid workflow folder".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("Invalid workflow folder".into());
        }
    }
    let path = folder.join(target);
    match op {
        "write" => {
            write_atomic(&path, false, &[body.as_bytes()]).map_err(|e| e.to_string())?;
            Ok(path.to_string_lossy().into_owned())
        }
        "read" => {
            let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if !file_is_regular(&meta) || meta.len() > LIMIT as u64 {
                return Err("Expected a regular file up to 64 KiB".into());
            }
            let mut text = String::new();
            fs::File::open(path)
                .map_err(|e| e.to_string())?
                .take(LIMIT as u64 + 1)
                .read_to_string(&mut text)
                .map_err(|e| e.to_string())?;
            if text.len() > LIMIT {
                return Err("File exceeds 64 KiB".into());
            }
            Ok(text.trim_start_matches('\u{feff}').to_string())
        }
        _ => Err("Unknown file operation".into()),
    }
}

#[derive(Deserialize)]
struct HttpReply {
    text: Option<String>,
    error: Option<String>,
}

#[tauri::command]
pub(crate) async fn workflow_io(
    app: AppHandle,
    op: String,
    target: String,
    body: String,
    timeout_ms: u64,
) -> Result<String, String> {
    if !(50..=10000).contains(&timeout_ms)
        || body.len() > LIMIT
        || target.is_empty()
        || target.len() > 4096
    {
        return Err("Invalid workflow I/O size or timeout".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        match op.as_str() {
            "http"|"post"|"get" => {
                let method = if op=="post" || op=="http" && !body.is_empty() { "POST" } else { "GET" };
                let result:HttpReply = crate::run_engine(&json!({
                    "operation":"workflowHttp", "method":method, "target":target, "body":body, "timeoutMs":timeout_ms
                }))?;
                result.text.ok_or_else(||result.error.unwrap_or_else(||"HTTP request failed".into()))
            }
            "read"|"write" => {
                let (install,local)=roots(&app)?;
                let location=resolve_directory(&install,&local,ArchiveKind::Records,None)?;
                text_file(&location.directory,&op,&target,&body)
            }
            _ => Err("Unknown workflow operation".into()),
        }
    }).await.map_err(|e|e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn workflow_file_rejects_paths_devices_and_invalid_extensions() {
        for bad in [
            "a/b.txt",
            "../a.csv",
            r"c:\a.csv",
            ".csv",
            "a.b.csv",
            "out.jpg",
            "COM1.txt",
            "nul.CSV",
            "a:foo.txt",
            "LPT⁴.csv",
            "PRN.json",
        ] {
            assert!(!valid_name(bad), "{bad}");
        }
        for good in ["Test-1.JSON", "测试_工作台.csv", "data 2.txt"] {
            assert!(valid_name(good));
        }
    }

    #[test]
    fn workflow_file_round_trip_without_overwrite() {
        let root = std::env::temp_dir().join(format!(
            "workflow-file-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        let name = "测量.csv";
        let path = text_file(&root, "write", name, "\u{feff}电压,温度\n5,20").unwrap();
        assert!(text_file(&root, "write", name, "new").is_err());
        assert_eq!(
            text_file(&root, "read", name, "").unwrap(),
            "电压,温度\n5,20"
        );
        assert!(text_file(&root, "write", "large.txt", &"a".repeat(65537)).is_err());
        fs::write(&path, vec![0; LIMIT + 1]).unwrap();
        assert!(text_file(&root, "read", name, "").is_err());
        fs::remove_file(path).unwrap();
        fs::remove_dir(root.join("workflow-io")).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
