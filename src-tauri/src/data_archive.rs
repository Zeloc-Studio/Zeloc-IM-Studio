use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::{de::IgnoredAny, Deserialize, Serialize};
use tauri::{AppHandle, Manager};

static ARCHIVE_IO: Mutex<()> = Mutex::new(());
static TEMP_NUMBER: AtomicU64 = AtomicU64::new(0);
const HEADER_ALLOWANCE: u64 = 128;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ArchiveKind {
    Logs,
    Records,
}

impl ArchiveKind {
    fn subdirectory(self) -> &'static str {
        match self {
            Self::Logs => "logs",
            Self::Records => "records",
        }
    }

    fn filename(self) -> &'static str {
        match self {
            Self::Logs => "zeloc-event-log.json",
            Self::Records => "zeloc-record-archive.json",
        }
    }

    fn marker(self) -> &'static str {
        match self {
            Self::Logs => "zeloc.event-log.v1",
            Self::Records => "zeloc.records.v1",
        }
    }

    fn limit(self) -> u64 {
        match self {
            Self::Logs => 32 * 1024 * 1024,
            Self::Records => 256 * 1024 * 1024,
        }
    }

    fn size_error(self) -> String {
        match self {
            Self::Logs => "日志归档超过 32 MiB，请降低日志上限。",
            Self::Records => "记录归档超过 256 MiB，请先导出大型采集记录。",
        }
        .to_string()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveHeader<'a> {
    #[serde(borrow)]
    zeloc_archive: Option<&'a str>,
    #[serde(borrow)]
    format: Option<&'a str>,
    version: Option<u32>,
    cleared_at: Option<u64>,
    // 仅检查根结构，避免为大型波形再分配一份采集数据。
    events: Option<Vec<IgnoredAny>>,
    records: Option<Vec<IgnoredAny>>,
}

fn checked_header(contents: &str, kind: ArchiveKind, require_marker: bool) -> Result<bool, String> {
    let header: ArchiveHeader<'_> =
        serde_json::from_str(contents).map_err(|_| "归档文件损坏或 JSON 格式无效。".to_string())?;
    let marked = header.zeloc_archive == Some(kind.marker());
    let valid_format = match kind {
        ArchiveKind::Logs => header.cleared_at.is_some() && header.events.is_some(),
        ArchiveKind::Records => {
            header.format == Some("labdeck.records")
                && header.version == Some(1)
                && header.records.is_some()
        }
    };
    if !valid_format || (require_marker || header.zeloc_archive.is_some()) && !marked {
        return Err("文件不是此类 Zeloc 归档。请选择其他目录或先移走该文件。".to_string());
    }
    Ok(marked)
}

#[derive(Serialize)]
pub(crate) struct Location {
    pub(crate) directory: PathBuf,
    fallback: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct OpenArchive {
    #[serde(flatten)]
    location: Location,
    contents: Option<String>,
}

fn directory_path(path: &str) -> Result<PathBuf, String> {
    let path = path.trim();
    if path.len() > 32768 || path.chars().any(char::is_control) {
        return Err("目录路径无效。".to_string());
    }
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err("请输入绝对目录路径。".to_string());
    }
    #[cfg(windows)]
    if !matches!(
        path.components().next(),
        Some(std::path::Component::Prefix(prefix))
            if matches!(prefix.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::UNC(_, _))
    ) {
        return Err("目录须使用 Windows 盘符或共享目录路径。".to_string());
    }
    std::path::absolute(path).map_err(|error| error.to_string())
}

fn new_temporary(directory: &Path) -> io::Result<(PathBuf, File)> {
    for _ in 0..16 {
        let sequence = TEMP_NUMBER.fetch_add(1, Ordering::Relaxed);
        let path = directory.join(format!(
            ".zeloc-archive-{}-{sequence}.tmp",
            std::process::id()
        ));
        match OpenOptions::new().create_new(true).write(true).open(&path) {
            Ok(file) => return Ok((path, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "归档临时文件名不可用。",
    ))
}

pub(crate) fn writable(directory: &Path) -> io::Result<()> {
    fs::create_dir_all(directory)?;
    let (path, file) = new_temporary(directory)?;
    drop(file);
    fs::remove_file(path)
}

pub(crate) fn resolve_directory(
    install: &Path,
    local: &Path,
    kind: ArchiveKind,
    custom: Option<&str>,
) -> Result<Location, String> {
    let (directory, explicit) = match custom.filter(|path| !path.trim().is_empty()) {
        Some(path) => (directory_path(path)?, true),
        None => (install.join(kind.subdirectory()), false),
    };
    match writable(&directory) {
        Ok(()) => Ok(Location {
            directory,
            fallback: false,
            reason: None,
        }),
        Err(error) if explicit => Err(format!(
            "无法写入归档目录「{}」：{error}",
            directory.display()
        )),
        Err(error) => {
            let fallback = local.join(kind.subdirectory());
            writable(&fallback).map_err(|fallback_error| {
                format!(
                    "无法写入安装目录「{}」或应用数据目录「{}」：{error}；{fallback_error}",
                    directory.display(),
                    fallback.display()
                )
            })?;
            Ok(Location {
                directory: fallback,
                fallback: true,
                reason: Some(format!(
                    "安装目录「{}」不可写：{error}",
                    directory.display()
                )),
            })
        }
    }
}

pub(crate) fn file_is_regular(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // 拒绝文件处的符号链接或其他重解析点。
        if metadata.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    metadata.is_file()
}

fn open_archive(path: &Path) -> io::Result<Option<File>> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if file_is_regular(&metadata) => File::open(path).map(Some),
        Ok(_) => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "归档路径不是普通文件。",
        )),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn archive_prefix(kind: ArchiveKind) -> String {
    format!("{{\"zelocArchive\":\"{}\",", kind.marker())
}

fn read_file(path: &Path, kind: ArchiveKind) -> Result<Option<String>, String> {
    let report = |error: io::Error| format!("无法读取归档「{}」：{error}", path.display());
    let Some(file) = open_archive(path).map_err(&report)? else {
        return Ok(None);
    };
    let max = kind.limit() + HEADER_ALLOWANCE;
    if file.metadata().map_err(&report)?.len() > max {
        return Err(kind.size_error());
    }
    let mut contents = String::new();
    file.take(max + 1)
        .read_to_string(&mut contents)
        .map_err(report)?;
    if contents.len() as u64 > max {
        return Err(kind.size_error());
    }
    checked_header(&contents, kind, true)?;
    Ok(Some(contents))
}

fn write_file(directory: &Path, kind: ArchiveKind, contents: String) -> Result<(), String> {
    let path = directory.join(kind.filename());
    let report = |error: io::Error| format!("无法保存归档「{}」：{error}", path.display());
    if contents.len() as u64 > kind.limit() {
        return Err(kind.size_error());
    }
    let contents = contents.trim();
    let prefix = archive_prefix(kind);
    let marked = checked_header(contents, kind, false)?;
    if marked && !contents.starts_with(&prefix) {
        return Err("归档标识位置不正确。".to_string());
    }
    // 只读取归档标识，保存大量采集数据时不把整个旧文件再读进内存。
    let exists = if let Some(mut existing) = open_archive(&path).map_err(&report)? {
        let mut signature = vec![0; prefix.len()];
        if existing.read_exact(&mut signature).is_err() || signature != prefix.as_bytes() {
            return Err("文件不是此类 Zeloc 归档。请选择其他目录或先移走该文件。".to_string());
        }
        true
    } else {
        false
    };

    if marked {
        write_atomic(&path, exists, &[contents.as_bytes()])
    } else {
        write_atomic(
            &path,
            exists,
            &[prefix.as_bytes(), &contents.as_bytes()[1..]],
        )
    }
    .map_err(report)
}

// 归档与主题都在目标目录暂存，确保写入失败时保留原文件。
pub(crate) fn write_atomic(path: &Path, exists: bool, parts: &[&[u8]]) -> io::Result<()> {
    let directory = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let (stage, mut file) = new_temporary(directory)?;
    let result = (|| {
        for part in parts {
            file.write_all(part)?;
        }
        file.sync_all()?;
        drop(file);
        // 文件已存在时原子替换；首次写入时不能覆盖同时创建的其他文件。
        if exists {
            fs::rename(&stage, path)
        } else {
            publish_new(&stage, path)
        }
    })();
    if result.is_err() {
        let _ = fs::remove_file(&stage);
    }
    result
}

#[cfg(windows)]
fn publish_new(stage: &Path, target: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(source: *const u16, target: *const u16, flags: u32) -> i32;
    }
    let stage = fs::canonicalize(stage)?;
    let target = stage.with_file_name(target.file_name().ok_or(io::ErrorKind::InvalidInput)?);
    let source = stage
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect::<Vec<_>>();
    let target = target
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect::<Vec<_>>();
    // 不传允许替换或跨卷复制的标志。两个路径始终位于同一目录。
    if unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), 0) } == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn publish_new(stage: &Path, target: &Path) -> io::Result<()> {
    fs::hard_link(stage, target)?;
    fs::remove_file(stage)
}

pub(crate) fn roots(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let install = std::env::current_exe()
        .map_err(|error| format!("无法确定安装目录：{error}"))?
        .parent()
        .ok_or("无法确定安装目录。")?
        .to_path_buf();
    let local = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("无法确定应用数据目录：{error}"))?;
    Ok((install, local))
}

#[tauri::command]
pub(crate) async fn read_data_archive(
    app: AppHandle,
    kind: ArchiveKind,
    directory: Option<String>,
) -> Result<OpenArchive, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = ARCHIVE_IO.lock().map_err(|error| error.to_string())?;
        let (install, local) = roots(&app)?;
        let location = resolve_directory(&install, &local, kind, directory.as_deref())?;
        let mut contents = read_file(&location.directory.join(kind.filename()), kind)?;
        if location.fallback && contents.is_none() {
            // 默认目录失去写入权限时，先尝试恢复仍可读取的旧归档。
            contents = read_file(
                &install.join(kind.subdirectory()).join(kind.filename()),
                kind,
            )?;
        }
        Ok(OpenArchive { location, contents })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn write_data_archive(
    app: AppHandle,
    kind: ArchiveKind,
    directory: Option<String>,
    contents: String,
) -> Result<Location, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = ARCHIVE_IO.lock().map_err(|error| error.to_string())?;
        let (install, local) = roots(&app)?;
        let location = resolve_directory(&install, &local, kind, directory.as_deref())?;
        write_file(&location.directory, kind, contents)?;
        Ok(location)
    })
    .await
    .map_err(|error| error.to_string())?
}

// AI 只选择归档记录与文件类型。路径来自本机记录设置，报告永不覆盖旧文件。
fn save_report(
    directory: &Path,
    started: u64,
    format: &str,
    contents: &str,
) -> Result<PathBuf, String> {
    if !matches!(format, "html" | "csv") || contents.is_empty() || contents.len() > 32 * 1024 * 1024
    {
        return Err("Invalid report format or size (limit: 32 MiB)".into());
    }
    let folder = directory.join("reports");
    fs::create_dir_all(&folder).map_err(|err| err.to_string())?;
    for index in 0..1000 {
        let path = folder.join(format!("zeloc-{started}-{index:03}.{format}"));
        if path.exists() {
            continue;
        }
        match write_atomic(&path, false, &[contents.as_bytes()]) {
            Ok(()) => return Ok(path),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err.to_string()),
        }
    }
    Err("Too many exports for the same run".into())
}

#[tauri::command]
pub(crate) async fn export_workflow_file(
    app: AppHandle,
    directory: Option<String>,
    started: u64,
    format: String,
    contents: String,
) -> Result<PathBuf, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = ARCHIVE_IO.lock().map_err(|error| error.to_string())?;
        let (install, local) = roots(&app)?;
        let location =
            resolve_directory(&install, &local, ArchiveKind::Records, directory.as_deref())?;
        save_report(&location.directory, started, &format, &contents)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDirectory(PathBuf);
    impl TempDirectory {
        fn new() -> Self {
            let root = std::env::temp_dir();
            let start = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = root.join(format!("zeloc-archive-test-{}-{start}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn workflow_exports_stay_by_records_and_do_not_replace_files() {
        let dir = TempDirectory::new();
        let root = &dir.0;
        let first = save_report(root, 20, "html", "第一份").unwrap();
        let second = save_report(root, 20, "html", "第二份").unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read_to_string(first).unwrap(), "第一份");
        assert!(save_report(root, 20, "csv", "1,2")
            .unwrap()
            .starts_with(root.join("reports")));
        assert!(save_report(root, 20, "../x", "1").is_err());
        assert!(save_report(root, 20, "html", "").is_err());
    }

    #[test]
    fn archives_replace_atomically_and_refuse_unowned_files() {
        let directory = TempDirectory::new();
        let logs = ArchiveKind::Logs;
        let records = ArchiveKind::Records;
        let first = r#"{"clearedAt":0,"events":[{"id":"first"}]}"#;
        let second = r#"{"clearedAt":0,"events":[{"id":"updated"}]}"#;
        let record_body = r#"{"format":"labdeck.records","version":1,"records":[]}"#;
        write_file(&directory.0, logs, first.into()).unwrap();
        write_file(&directory.0, logs, second.into()).unwrap();
        let content = read_file(&directory.0.join(logs.filename()), logs)
            .unwrap()
            .unwrap();
        assert!(content.contains("updated"));
        assert!(!content.contains("first"));
        let record_path = directory.0.join(records.filename());
        fs::write(&record_path, record_body).unwrap();
        assert!(write_file(&directory.0, records, record_body.into()).is_err());
        assert_eq!(fs::read_to_string(&record_path).unwrap(), record_body);
        fs::remove_file(&record_path).unwrap();
        write_file(&directory.0, records, record_body.into()).unwrap();
        assert!(read_file(&record_path, records).unwrap().is_some());
        assert!(write_file(&directory.0, records, second.into()).is_err());
        assert_eq!(fs::read_dir(&directory.0).unwrap().count(), 2);
    }

    #[test]
    fn publishing_first_archive_does_not_replace_a_file_created_during_write() {
        let directory = TempDirectory::new();
        let (stage, mut file) = new_temporary(&directory.0).unwrap();
        file.write_all(b"new archive").unwrap();
        drop(file);
        let target = directory.0.join(ArchiveKind::Logs.filename());
        fs::write(&target, b"unrelated file").unwrap();
        assert!(publish_new(&stage, &target).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"unrelated file");
        assert_eq!(fs::read(&stage).unwrap(), b"new archive");
    }

    #[test]
    fn defaults_have_distinct_folders_and_fall_back_only_when_implicit() {
        let directory = TempDirectory::new();
        let install = directory.0.join("install");
        let local = directory.0.join("local");
        fs::create_dir(&install).unwrap();
        assert!(
            resolve_directory(&install, &local, ArchiveKind::Records, Some("relative")).is_err()
        );
        let normal = resolve_directory(&install, &local, ArchiveKind::Records, None).unwrap();
        assert_eq!(normal.directory, install.join("records"));
        assert!(!normal.fallback);
        fs::write(install.join("logs"), "not a directory").unwrap();
        let fallback = resolve_directory(&install, &local, ArchiveKind::Logs, None).unwrap();
        assert_eq!(fallback.directory, local.join("logs"));
        assert!(fallback.fallback && fallback.reason.is_some());
        assert!(resolve_directory(
            &install,
            &local,
            ArchiveKind::Logs,
            install.join("logs").to_str()
        )
        .is_err());
    }
}
