//! 每卷追加完整的 JSON 行并同步。中断后只读已提交的行，不续写、不覆盖旧卷。
use crate::data_archive::{file_is_regular, resolve_directory, roots, write_atomic, ArchiveKind};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::AppHandle;

static IO: Mutex<()> = Mutex::new(());
const MAGIC: &str = "zeloc.capture.1";
const SUFFIX: &str = ".zeloc-points";
const MAX_FILE: u64 = 12 * 1024 * 1024;
const CLOSED: &[u8] = b"{\"closed\":true}\n";

#[derive(Deserialize)]
pub(crate) struct Job {
    action: String,
    id: Option<String>,
    offset: Option<u64>,
    data: Option<String>,
    header: Option<Header>,
}

#[derive(serde::Serialize, Deserialize)]
struct Header {
    id: String,
    name: String,
    target: String,
    started: u64,
    part: u32,
    physical: bool,
}

fn allowed(id: &str) -> bool {
    (12..=96).contains(&id.len())
        && id
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == b'-')
}

fn volume(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !allowed(id) {
        return Err("Invalid recording ID".into());
    }
    Ok(root.join(format!("{id}{SUFFIX}")))
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn regular(path: &Path) -> Result<u64, String> {
    let meta = fs::symlink_metadata(path).map_err(err)?;
    if !file_is_regular(&meta) || meta.len() > MAX_FILE {
        return Err("Invalid recording file".into());
    }
    Ok(meta.len())
}

fn inspect(path: &Path, id: &str) -> Result<Value, String> {
    let len = regular(path)?;
    let mut file = File::open(path).map_err(err)?;
    let mut line = String::new();
    BufReader::new((&mut file).take(64 * 1024))
        .read_line(&mut line)
        .map_err(err)?;
    let meta: Value = serde_json::from_str(&line).map_err(err)?;
    if meta["format"] != MAGIC || meta["record"]["id"] != id {
        return Err("Unknown recording".into());
    }
    let header: Header = serde_json::from_value(meta["record"].clone()).map_err(err)?;
    let mut end = [0u8; CLOSED.len()];
    file.seek(SeekFrom::End(-(CLOSED.len() as i64)))
        .map_err(err)?;
    file.read_exact(&mut end).map_err(err)?;
    Ok(json!({"header":header, "bytes":len, "closed":end == CLOSED}))
}

#[cfg(windows)]
fn available(root: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            path: *const u16,
            available: *mut u64,
            total: *mut u64,
            free: *mut u64,
        ) -> i32;
    }
    let name: Vec<u16> = root.as_os_str().encode_wide().chain([0]).collect();
    let mut bytes = 0;
    // 路径由已有记录目录加固定子目录组成。只取当前用户可用空间。
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            name.as_ptr(),
            &mut bytes,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(bytes)
}
#[cfg(not(windows))]
fn available(_: &Path) -> Option<u64> {
    None
}

fn process(root: &Path, job: Job) -> Result<Value, String> {
    let free = available(root);
    if job.action == "list" {
        let mut volumes = Vec::new();
        let mut invalid = 0;
        for item in fs::read_dir(root).map_err(err)? {
            let entry = item.map_err(err)?;
            let name = entry.file_name();
            let Some(id) = name
                .to_str()
                .and_then(|s| s.strip_suffix(SUFFIX))
                .filter(|id| allowed(id))
            else {
                continue;
            };
            match inspect(&entry.path(), id) {
                Ok(meta) => volumes.push(meta),
                Err(_) => invalid += 1,
            }
        }
        return Ok(json!({"volumes":volumes, "directory":root, "invalid":invalid, "free":free}));
    }
    let id = job.id.as_deref().ok_or("Missing recording ID")?;
    let path = volume(root, id)?;
    if job.action == "read" || job.action == "delete" {
        let meta = inspect(&path, id)?;
        if job.action == "delete" {
            if !matches!(job.offset, Some(n) if meta["bytes"] == n) {
                return Err("Recording changed".into());
            }
            fs::remove_file(path).map_err(err)?;
            return Ok(Value::Null);
        }
        // 只返回最后一个换行符之前的数据。若掉电恰在 UTF-8 中间，也能取回前面的批次。
        let mut data = Vec::new();
        File::open(path)
            .map_err(err)?
            .take(MAX_FILE + 1)
            .read_to_end(&mut data)
            .map_err(err)?;
        let last = data
            .iter()
            .rposition(|&ch| ch == b'\n')
            .ok_or("Missing header")?;
        let partial = last + 1 < data.len();
        data.truncate(last + 1);
        return Ok(json!({"data":String::from_utf8(data).map_err(err)?, "partial":partial}));
    }

    let offset = job.offset.ok_or("Missing write offset")?;
    let mut data = match job.action.as_str() {
        "append" => {
            let mut text = job.data.ok_or("Missing samples")?;
            if text.len() > 3 * 1024 * 1024
                || text.contains(['\r', '\n'])
                || !text.starts_with("{\"timestamps\":")
            {
                return Err("Invalid capture data".into());
            }
            text.push('\n');
            text.into_bytes()
        }
        "seal" if offset > 0 => CLOSED.to_vec(),
        _ => return Err("Invalid recording operation".into()),
    };
    if offset > MAX_FILE || offset + data.len() as u64 > MAX_FILE {
        return Err("Recording segment full".into());
    }
    if free.is_some_and(|bytes| bytes <= 1024 * 1024 + data.len() as u64) {
        return Err("Not enough disk space".into());
    }
    if offset == 0 {
        let header = job.header.ok_or("Missing recording header")?;
        if header.id != id || header.started > 8_640_000_000_000_000 || header.part == 0 {
            return Err("Invalid recording header".into());
        }
        let mut first =
            serde_json::to_vec(&json!({"format": MAGIC, "record":header})).map_err(err)?;
        if first.len() > 60 * 1024 {
            return Err("Recording header too large".into());
        }
        first.push(b'\n');
        first.append(&mut data);
        data = first;
        write_atomic(&path, false, &[&data]).map_err(err)?;
    } else {
        let meta = inspect(&path, id)?;
        if meta["bytes"] != offset || meta["closed"] != false {
            return Err("Recording changed or already closed".into());
        }
        let mut file = OpenOptions::new().append(true).open(path).map_err(err)?;
        file.write_all(&data)
            .and_then(|_| file.sync_all())
            .map_err(err)?;
    }
    Ok(json!({"bytes":offset + data.len() as u64, "free":free, "directory":root}))
}

#[tauri::command]
pub(crate) async fn capture_journal(
    app: AppHandle,
    directory: Option<String>,
    job: Job,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = IO.lock().map_err(err)?;
        let (install, local) = roots(&app)?;
        let location =
            resolve_directory(&install, &local, ArchiveKind::Records, directory.as_deref())?;
        let root = location.directory.join("captures");
        fs::create_dir_all(&root).map_err(err)?;
        let meta = fs::symlink_metadata(&root).map_err(err)?;
        if !meta.is_dir() || meta.is_symlink() {
            return Err("Invalid capture directory".into());
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Err("Invalid capture directory".into());
            }
        }
        process(&root, job)
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn capture_interrupted_resume_and_seal() {
        let root = std::env::temp_dir().join(format!(
            "分卷-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        let run = |v: Value| process(&root, serde_json::from_value(v).unwrap());
        let id = "abc-123456789";
        let payload = r#"{"timestamps":[5],"rows":[[1,null]]}"#;
        let first = json!({"action":"append","id":id,"offset":0,"header":{"id":id,"started":5,"part":1,"physical":false,"name":"台架 A","target":"test"},"data":payload});
        let append = |n| json!({"action":"append","id":id,"offset":n,"data":payload});
        let offset = run(first.clone()).unwrap()["bytes"].as_u64().unwrap();
        assert!(run(first).is_err());
        assert!(run(append(offset - 1)).is_err());
        let bytes = run(append(offset)).unwrap()["bytes"].as_u64().unwrap();
        assert!(run(json!({"action":"delete","id":id,"offset":offset})).is_err());
        assert!(
            !run(json!({"action":"list"})).unwrap()["volumes"][0]["closed"]
                .as_bool()
                .unwrap()
        );
        let total = run(json!({"action":"seal","id":id,"offset":bytes})).unwrap()["bytes"]
            .as_u64()
            .unwrap();
        assert!(run(append(total)).is_err());
        let path = volume(&root, id).unwrap();
        assert_eq!(inspect(&path, id).unwrap()["closed"], true);
        OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(&[b'{', 0xe4])
            .unwrap();
        let recovered = run(json!({"action":"read","id":id})).unwrap();
        assert_eq!(recovered["partial"], true);
        assert_eq!(
            recovered["data"].as_str().unwrap().matches(payload).count(),
            2
        );
        assert!(run(json!({"action":"delete","id":"../bad-file-name"})).is_err());
        run(json!({"action":"delete","id":id,"offset":total+2})).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
