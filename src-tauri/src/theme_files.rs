use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager, Window};

use crate::data_archive::{file_is_regular, roots, writable, write_atomic};

const LIMIT: usize = 1024 * 1024;
const TOO_LARGE: &str = "主题文件不能超过 1 MiB。";

#[derive(Serialize)]
pub(crate) struct ThemeFile {
    path: String,
    contents: String,
}

fn theme_root(install: &Path, local: &Path) -> Result<PathBuf, String> {
    let directory = install.join("themes");
    if let Err(error) = writable(&directory) {
        let fallback = local.join("themes");
        writable(&fallback).map_err(|other| {
            format!("安装目录及应用数据目录下的主题文件夹均不可写：{error}，{other}")
        })?;
        return Ok(fallback);
    }
    Ok(directory)
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    let (install, local) = roots(app)?;
    theme_root(&install, &local)
}

fn validate_contents(contents: &str) -> Result<(), String> {
    if contents.len() > LIMIT {
        return Err(TOO_LARGE.into());
    }
    // 主题版本和调色板细节统一交给前端 decodeTheme 校验。
    let json: serde_json::Value =
        serde_json::from_str(contents).map_err(|_| "主题文件不是有效的 JSON。")?;
    if json["format"] != "labdeck.theme" || !json["palette"].is_object() {
        return Err("请选择 Zeloc I&M Studio 主题文件。".into());
    }
    Ok(())
}

fn check_path(path: &Path) -> Result<bool, String> {
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        || path
            .file_name()
            .is_none_or(|name| name.to_string_lossy().contains(':'))
    {
        return Err("请选择 .json 主题文件。".into());
    }
    match fs::symlink_metadata(path) {
        Ok(metadata) if file_is_regular(&metadata) => Ok(true),
        Ok(_) => Err("主题路径必须是普通文件。".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!("无法访问主题文件：{error}")),
    }
}

fn read_theme(path: PathBuf) -> Result<ThemeFile, String> {
    if !check_path(&path)? {
        return Err("所选主题文件已不存在。".into());
    }
    let mut bytes = Vec::new();
    File::open(&path)
        .and_then(|file| file.take(LIMIT as u64 + 1).read_to_end(&mut bytes))
        .map_err(|error| format!("无法读取主题文件：{error}"))?;
    if bytes.len() > LIMIT {
        return Err(TOO_LARGE.into());
    }
    let decoded = std::str::from_utf8(&bytes).map_err(|_| "请使用 UTF-8 编码的主题文件。")?;
    let contents = decoded.trim_start_matches('\u{feff}');
    validate_contents(contents)?;
    Ok(ThemeFile {
        path: path.display().to_string(),
        contents: contents.into(),
    })
}

fn suggested_name(filename: &str) -> &str {
    // 调用方只能建议文件名。最终读写路径必须由用户在系统窗口中选定。
    if filename.len() <= 512
        && !filename.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !filename.chars().any(char::is_control)
        && Path::new(filename)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    {
        filename
    } else {
        "Zeloc-theme.json"
    }
}

#[tauri::command]
pub(crate) async fn theme_directory(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || directory(&app).map(|p| p.display().to_string()))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn open_theme_file(window: Window) -> Result<Option<ThemeFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        choose(&window, &directory(window.app_handle())?, None)?
            .map(read_theme)
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn save_theme_file(
    window: Window,
    filename: String,
    contents: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_contents(&contents)?;
        let root = directory(window.app_handle())?;
        let Some(path) = choose(&window, &root, Some(suggested_name(&filename)))? else {
            return Ok(None);
        };
        let exists = check_path(&path)?;
        write_atomic(&path, exists, &[contents.as_bytes()])
            .map_err(|error| format!("无法保存主题文件：{error}"))?;
        Ok(Some(path.display().to_string()))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(not(windows))]
fn choose(_: &Window, _: &Path, _: Option<&str>) -> Result<Option<PathBuf>, String> {
    Err("当前平台不支持 Windows 主题文件对话框。".into())
}

#[cfg(windows)]
fn choose(window: &Window, root: &Path, filename: Option<&str>) -> Result<Option<PathBuf>, String> {
    let owner = window.hwnd().map_err(|error| error.to_string())?;
    native::choose(owner, root, filename).map_err(|error| format!("无法选择主题文件：{error}"))
}

#[cfg(windows)]
mod native {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::path::{Path, PathBuf};
    use windows::core::{w, Result, HSTRING};
    use windows::Win32::Foundation::{ERROR_CANCELLED, HWND};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows::Win32::UI::Shell::{
        Common::COMDLG_FILTERSPEC, FileOpenDialog, FileSaveDialog, IFileDialog, IShellItem,
        SHCreateItemFromParsingName, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR,
        FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST, FOS_STRICTFILETYPES, SIGDN_FILESYSPATH,
    };

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // 只在 CoInitializeEx 成功后构造，同一线程上先释放对话框再退出 COM。
            unsafe { CoUninitialize() }
        }
    }

    fn configured_dialog(
        folder: &Path,
        filename: Option<&str>,
    ) -> Result<(IFileDialog, Apartment)> {
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).ok()?;
            let apartment = Apartment;
            let (class, flags) = match filename {
                Some(_) => (FileSaveDialog, FOS_OVERWRITEPROMPT | FOS_STRICTFILETYPES),
                None => (FileOpenDialog, FOS_FILEMUSTEXIST),
            };
            let dialog: IFileDialog = CoCreateInstance(&class, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(
                dialog.GetOptions()?
                    | flags
                    | FOS_FORCEFILESYSTEM
                    | FOS_PATHMUSTEXIST
                    | FOS_NOCHANGEDIR,
            )?;
            dialog.SetFileTypes(&[COMDLG_FILTERSPEC {
                pszName: w!("JSON (*.json)"),
                pszSpec: w!("*.json"),
            }])?;
            dialog.SetDefaultExtension(w!("json"))?;
            // SetDefaultFolder 会被上次浏览的位置覆盖，使用 SetFolder 确保每次从主题目录打开。
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(folder), None)?;
            dialog.SetFolder(&item)?;
            if let Some(name) = filename {
                dialog.SetFileName(&HSTRING::from(name))?;
            }
            Ok((dialog, apartment))
        }
    }

    pub(super) fn choose(
        owner: HWND,
        folder: &Path,
        filename: Option<&str>,
    ) -> Result<Option<PathBuf>> {
        // 整个 COM 会话在同一个阻塞工作线程中运行，主窗口仍可处理消息。
        let session = configured_dialog(folder, filename)?;
        let dialog = &session.0;
        unsafe {
            if let Err(error) = dialog.Show(Some(owner)) {
                if error.code() == ERROR_CANCELLED.to_hresult() {
                    return Ok(None);
                }
                return Err(error);
            }
            let chosen = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let path = OsString::from_wide(chosen.as_wide());
            CoTaskMemFree(Some(chosen.0.cast()));
            Ok(Some(path.into()))
        }
    }

    #[test]
    fn native_open_and_save_dialogs_accept_the_theme_folder_and_flags() {
        let root = std::env::temp_dir();
        for (name, flag) in [
            (None, FOS_FILEMUSTEXIST),
            (Some("测试.json"), FOS_OVERWRITEPROMPT),
        ] {
            // 实例化实际的系统对话框，测试中不调用 Show，以免弹出交互窗口。
            let session = configured_dialog(&root, name).unwrap();
            let options = unsafe { session.0.GetOptions() }.unwrap();
            assert!(options.contains(flag | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filename_and_contents_are_restricted_to_theme_json() {
        assert_eq!(suggested_name("极光.JSON"), "极光.JSON");
        for name in [
            "../target.json",
            r"C:\test.json",
            "abc.json:stream.json",
            "image.png",
            "a\0.json",
        ] {
            assert_eq!(suggested_name(name), "Zeloc-theme.json");
        }
        assert!(validate_contents("not JSON").is_err());
        assert!(validate_contents(r#"{"format":"other","palette":{}}"#).is_err());
        assert_eq!(
            validate_contents(&"a".repeat(LIMIT + 1)).unwrap_err(),
            TOO_LARGE
        );
    }

    #[test]
    fn theme_folder_fallback_and_file_roundtrip() {
        let id = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("zeloc-themes-{}-{id}", std::process::id()));
        let install = root.join("安装");
        let local = root.join("local");
        let folder = theme_root(&install, &local).unwrap();
        assert_eq!(folder, install.join("themes"));
        assert!(!local.exists());
        fs::remove_dir(&folder).unwrap();
        fs::write(&folder, "blocked").unwrap();
        let folder = theme_root(&install, &local).unwrap();
        assert_eq!(folder, local.join("themes"));
        let file = folder.join("主题.json");
        let json = r#"{"format":"labdeck.theme","version":2,"name":"主题","palette":{}}"#;
        write_atomic(
            &file,
            check_path(&file).unwrap(),
            &[b"\xef\xbb\xbf", json.as_bytes()],
        )
        .unwrap();
        let imported = read_theme(file.clone()).unwrap();
        assert_eq!(imported.contents, json);
        assert_eq!(imported.path, file.display().to_string());
        write_atomic(&file, check_path(&file).unwrap(), &[&vec![b'a'; LIMIT + 1]]).unwrap();
        assert_eq!(read_theme(file).err().unwrap(), TOO_LARGE);
        assert!(check_path(&folder.join("bad.txt")).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
