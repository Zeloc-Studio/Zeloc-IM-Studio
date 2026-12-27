use std::fs::{self, OpenOptions};
use std::io;
use std::os::windows::{ffi::OsStrExt, fs::OpenOptionsExt};
use std::path::{Path, PathBuf};
use tauri::{App, Manager, WebviewWindowBuilder};

fn data_dir() -> io::Result<PathBuf> {
    Ok(std::env::current_exe()?.with_file_name("Data"))
}

// Copy only Chromium's persistent local storage. Caches, credentials and cookies stay behind.
fn migrate_storage(legacy_profile: &Path, profile: &Path) -> io::Result<()> {
    if profile.exists() {
        return Ok(());
    }
    let storage_relative = Path::new("EBWebView").join("Default").join("Local Storage").join("leveldb");
    let source = legacy_profile.join(&storage_relative);
    if !source.try_exists()? {
        return Ok(());
    }

    // An exclusive handle prevents copying an open database. Leave the source in place.
    let _guard = match OpenOptions::new().read(true).share_mode(0).open(source.join("LOCK")) {
        Ok(lock) => Some(lock),
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(error),
    };
    let staging = profile.with_file_name(format!(".webview-migration-{}", std::process::id()));
    fs::create_dir(&staging)?;
    let result = (|| {
        let target = staging.join(storage_relative);
        fs::create_dir_all(&target)?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            if entry.file_type()?.is_file() && !matches!(entry.file_name().to_str(), Some("LOCK" | "LOG" | "LOG.old")) {
                fs::copy(entry.path(), target.join(entry.file_name()))?;
            }
        }
        fs::rename(&staging, profile)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result
}

fn writable_runtime(root: &Path) -> io::Result<()> {
    use crate::data_archive::writable;
    writable(&root.join("Temp"))?;
    let profile = root.join("WebView2");
    if profile.try_exists()? {
        writable(&profile)?;
    }
    Ok(())
}

fn runtime_root(install_data: &Path, local_data: &Path) -> io::Result<PathBuf> {
    match writable_runtime(install_data) {
        Ok(()) => Ok(install_data.to_path_buf()),
        Err(install_error) => {
            let fallback = local_data.join("Runtime");
            writable_runtime(&fallback).map_err(|error| {
                io::Error::new(
                    error.kind(),
                    format!(
                        "{}: {install_error}; {}: {error}",
                        install_data.display(),
                        fallback.display()
                    ),
                )
            })?;
            Ok(fallback)
        }
    }
}

pub fn open_window(app: &mut App, activation: crate::single_instance::Activation) -> Result<(), Box<dyn std::error::Error>> {
    let install_data = data_dir()?;
    let local_data = app.path().app_local_data_dir()?;
    let data = runtime_root(&install_data, &local_data)?;
    let fallback = data != install_data;
    let profile = data.join("WebView2");
    let temporary = data.join("Temp");
    // WebView2 and the packaged Python engine inherit these process-local settings.
    std::env::set_var("TEMP", &temporary);
    std::env::set_var("TMP", &temporary);
    if !cfg!(debug_assertions) {
        // The release origin is unchanged, so the copied database remains compatible.
        let backup = if !fallback {
            local_data.join("Runtime")
        } else {
            install_data
        }
        .join("WebView2");
        for previous in [&backup, &local_data] {
            if let Err(error) = migrate_storage(previous, &profile) {
                if fallback && previous == &backup && error.kind() == io::ErrorKind::PermissionDenied {
                    // 受保护的安装目录可以先继续启动，原目录的数据仍保留在磁盘。
                    continue;
                }
                return Err(io::Error::new(error.kind(), format!(
                    "{} → {}: {error}", previous.display(), profile.display()
                )).into());
            }
        }
    }
    let window = &app.config().app.windows[0];
    let main = WebviewWindowBuilder::from_config(app, window)?
        .data_directory(profile)
        .build()?;
    watch_display_changes(&main);
    activation.listen(main)?;
    Ok(())
}

type Bounds = tauri::PhysicalRect<i32, u32>;

fn fit_work_area(mut window: Bounds, area: Bounds) -> Option<Bounds> {
    if area.size.width == 0 || area.size.height == 0
        || window.size.width == 0 || window.size.height == 0
        || (window.size.width <= area.size.width && window.size.height <= area.size.height)
    {
        return None;
    }
    window.size.width = window.size.width.min(area.size.width);
    window.size.height = window.size.height.min(area.size.height);
    let right = area.position.x.saturating_add_unsigned(area.size.width - window.size.width);
    let bottom = area.position.y.saturating_add_unsigned(area.size.height - window.size.height);
    window.position.x = window.position.x.clamp(area.position.x, right);
    window.position.y = window.position.y.clamp(area.position.y, bottom);
    Some(window)
}

// 启动时由 preventOverflow 限制。跨屏后等 Windows 完成 DPI 变更再按物理像素复核。
// 无边框主窗口的内容尺寸等于外框，正常摆放、最大化和贴靠交由系统处理。
fn fit_after_move(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    if window.is_minimized()? || window.is_maximized()? || window.is_fullscreen()? {
        return Ok(());
    }
    let Some(monitor) = window.current_monitor()? else { return Ok(()) };
    let bounds = Bounds { position: window.outer_position()?, size: window.outer_size()? };
    if let Some(next) = fit_work_area(bounds, *monitor.work_area()) {
        window.set_size(next.size)?;
        if next.position != bounds.position {
            window.set_position(next.position)?;
        }
    }
    Ok(())
}

fn watch_display_changes(window: &tauri::WebviewWindow) {
    use std::sync::Mutex;
    use tauri::WindowEvent;

    let pending = Mutex::new(None::<tauri::async_runtime::JoinHandle<()>>);
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    window.on_window_event(move |event| {
        if !matches!(event, WindowEvent::ScaleFactorChanged { .. } | WindowEvent::Moved(_)
            | WindowEvent::Resized(_) | WindowEvent::Focused(true))
        {
            return;
        }
        // 拖动期间事件密集，只保留最后一次检查。异步读取避免阻塞窗口消息循环。
        let Ok(mut check) = pending.lock() else { return };
        if let Some(previous) = check.take() {
            previous.abort();
        }
        let app = app.clone();
        let label = label.clone();
        *check = Some(tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(240)).await;
            if let Some(window) = app.get_webview_window(&label) {
                let _ = fit_after_move(&window);
            }
        }));
    });
}

pub fn show_startup_error(error: &dyn std::fmt::Display) {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(window: isize, text: *const u16, caption: *const u16, flags: u32) -> i32;
    }
    let text = format!(
        "无法打开 Zeloc I&M Studio 的本地数据。请关闭旧版应用，并检查安装目录和本机应用目录的写入权限。\n\nCould not open local data. Close older app windows and check that the installation and local app folders are writable.\n\n{error}"
    );
    let text: Vec<_> = std::ffi::OsStr::new(&text).encode_wide().chain([0]).collect();
    let caption: Vec<_> = "Zeloc I&M Studio".encode_utf16().chain([0]).collect();
    // Both strings are NUL-terminated and stay alive for the duration of the dialog.
    unsafe { MessageBoxW(0, text.as_ptr(), caption.as_ptr(), 0x10); }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resize_for_scaled_or_smaller_monitor_preserves_available_space() {
        let rect = |x, y, width, height| Bounds {
            position: tauri::PhysicalPosition::new(x, y),
            size: tauri::PhysicalSize::new(width, height),
        };
        let area = rect(-1920, 40, 1920, 1040);
        let oversized = rect(-1750, 10, 2160, 1350);
        let fit = fit_work_area(oversized, area).unwrap();
        assert_eq!(fit.size, area.size);
        assert_eq!(fit.position, area.position);
        assert!(fit_work_area(fit, area).is_none());
        assert!(fit_work_area(rect(-1600, 120, 1100, 800), area).is_none());
        let laptop = rect(0, 0, 1366, 728);
        let fit = fit_work_area(rect(225, 20, 1200, 900), laptop).unwrap();
        assert_eq!(fit.size, tauri::PhysicalSize::new(1200, 728));
        assert_eq!(fit.position, tauri::PhysicalPosition::new(166, 0));
        assert!(fit_work_area(oversized, Bounds::default()).is_none());
    }

    #[test]
    fn protected_install_runtime_uses_local_temp_and_webview_root() -> io::Result<()> {
        let timestamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("zeloc-runtime-test-{}-{timestamp}", std::process::id()));
        fs::create_dir(&root)?;
        let result = (|| {
            let install = root.join("Data");
            let local = root.join("Local");
            fs::write(&install, b"occupied")?;
            let actual = runtime_root(&install, &local)?;
            assert_eq!(actual, local.join("Runtime"));
            assert!(actual.join("Temp").is_dir());
            assert_eq!(fs::read(&install)?, b"occupied");
            Ok(())
        })();
        let _ = fs::remove_dir_all(&root);
        result
    }
}
