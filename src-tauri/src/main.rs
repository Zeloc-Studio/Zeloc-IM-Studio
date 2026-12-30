#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tauri::Manager;

mod desktop_bridge;
mod desktop_setup;
use desktop_bridge::{
    close_desktop_bridge, desktop_tools_path, next_desktop_request, open_desktop_bridge,
    reply_desktop_request, DesktopBridge,
};
mod connection_probe;
use connection_probe::probe_instrument;
mod data_archive;
mod long_capture;
mod workflow_io;
use data_archive::{export_workflow_file, read_data_archive, write_data_archive};
mod ivi_components;
use ivi_components::open_ivi_component;
mod instrument_sessions;
use instrument_sessions::{instrument_session, InstrumentSessions};
mod theme_files;
use theme_files::{open_theme_file, save_theme_file, theme_directory};

#[cfg(windows)]
mod windows_paths;
#[cfg(windows)]
mod single_instance;

#[derive(Deserialize, Serialize)]
struct CustomCommand {
    command: String,
    response: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Query {
    device_id: String,
    identity: String,
    commands: Vec<CustomCommand>,
    command: String,
}

#[derive(Deserialize, Serialize)]
struct Reply {
    response: String,
    supported: bool,
}

fn bundled_engine() -> Result<PathBuf, String> {
    let name = format!("labdeck-engine{}", std::env::consts::EXE_SUFFIX);
    let app = std::env::current_exe().map_err(|error| format!("无法确定应用程序位置：{error}"))?;
    Ok(app.with_file_name(name))
}

fn engine_command() -> Result<Command, String> {
    let mut command = Command::new(bundled_engine()?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    Ok(command)
}

fn run_engine<T: DeserializeOwned>(request: &impl Serialize) -> Result<T, String> {
    let mut child = engine_command()?
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("无法启动随附的仪器引擎：{error}"))?;
    let write_result = (|| {
        // Dropping stdin sends EOF so the JSON-lines worker exits after this request.
        let mut stdin = child.stdin.take().ok_or("仪器引擎输入不可用。")?;
        serde_json::to_writer(&mut stdin, request).map_err(|error| error.to_string())?;
        stdin.write_all(b"\n").map_err(|error| error.to_string())
    })();

    if let Err(error) = write_result {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }

    let output = child
        .wait_with_output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(format!("随附的仪器引擎退出，状态为 {}。", output.status));
    }

    serde_json::from_slice(&output.stdout).map_err(|error| format!("无法解析仪器引擎应答：{error}"))
}

#[tauri::command]
async fn parse_vendor_response(text: String) -> Result<serde_json::Value, String> {
    if text.chars().count() > 4096 {
        return Err("输入超过 4096 字符".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        run_engine(&serde_json::json!({"operation": "parseVendorResponse", "text": text}))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn query_demo(request: Query) -> Result<Reply, String> {
    // Waiting for a child process must not occupy Tauri's asynchronous runtime threads.
    tauri::async_runtime::spawn_blocking(move || run_engine(&request))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_system_fonts() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut families = font_kit::source::SystemSource::new()
            .all_families()
            .map_err(|error| error.to_string())?;
        families.sort_unstable_by_key(|family| family.to_lowercase());
        families.dedup_by(|left, right| left.eq_ignore_ascii_case(right));
        Ok(families)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn discover_instrument_resources(
    discover_lan: Option<bool>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_engine(&serde_json::json!({
            "operation": "discoverInstrumentResources",
            "discoverLan": discover_lan.unwrap_or(false),
        }))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn instrument_web_address(address: &str) -> Result<tauri::Url, String> {
    let address = address.trim();
    let has_authority = address
        .split_once("://")
        .is_some_and(|(_, authority)| !authority.is_empty() && !authority.starts_with('/'));
    if !has_authority
        || address.len() > 2048
        || address
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return Err("无效的仪器网页地址。".to_string());
    }
    let url = tauri::Url::parse(address).map_err(|_| "无效的仪器网页地址。".to_string())?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("仪器网页地址须使用 HTTP 或 HTTPS，且不能包含账号信息。".to_string());
    }
    Ok(url)
}

#[tauri::command]
fn open_instrument_web_ui(address: &str) -> Result<(), String> {
    let url = instrument_web_address(address)?;
    #[cfg(windows)]
    let mut launcher = Command::new(
        PathBuf::from(std::env::var_os("SystemRoot").ok_or("无法定位 Windows 目录。")?)
            .join("explorer.exe"),
    );
    #[cfg(target_os = "macos")]
    let mut launcher = Command::new("/usr/bin/open");
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut launcher = Command::new("xdg-open");
    launcher
        .arg(url.as_str())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|mut process| {
            std::thread::spawn(move || {
                let _ = process.wait();
            });
        })
        .map_err(|error| format!("无法打开系统浏览器：{error}"))
}

#[cfg(test)]
mod instrument_web_tests {
    use super::instrument_web_address;

    #[test]
    fn accepts_http_and_https_without_embedded_credentials() {
        for address in [
            "http://192.0.2.20/",
            "https://instrument.local:8443/control",
        ] {
            assert!(instrument_web_address(address).is_ok(), "{address}");
        }
        for address in [
            "file:///c:/instrument",
            "https://operator@instrument.local",
            "http:///instrument.local",
            "http://instrument.local\\other",
        ] {
            assert!(instrument_web_address(address).is_err(), "{address}");
        }
    }
}

fn main() {
    #[cfg(windows)]
    let activation = match single_instance::acquire() {
        Ok(Some(owner)) => owner,
        Ok(None) => return,
        Err(error) => {
            windows_paths::show_startup_error(&error);
            return;
        }
    };
    let builder = tauri::Builder::default()
        .manage(InstrumentSessions::default())
        .manage(DesktopBridge::default())
        .on_page_load(|webview, event| {
            if webview.label() == "main"
                && matches!(event.event(), tauri::webview::PageLoadEvent::Started)
            {
                webview.state::<DesktopBridge>().close();
            }
        });
    #[cfg(windows)]
    let builder = builder.setup(move |app| {
        if let Err(error) = windows_paths::open_window(app, activation) {
            windows_paths::show_startup_error(&error);
            app.handle().exit(1);
        }
        Ok(())
    });
    let result = builder
        .invoke_handler(tauri::generate_handler![
            desktop_tools_path,
            desktop_setup::desktop_ai_setup,
            open_desktop_bridge,
            close_desktop_bridge,
            next_desktop_request,
            reply_desktop_request,
            parse_vendor_response,
            query_demo,
            list_system_fonts,
            discover_instrument_resources,
            open_instrument_web_ui,
            open_ivi_component,
            probe_instrument,
            long_capture::capture_journal,
            workflow_io::workflow_io,
            read_data_archive,
            write_data_archive,
            export_workflow_file,
            theme_directory,
            open_theme_file,
            save_theme_file,
            instrument_session,
        ])
        .build(tauri::generate_context!());
    match result {
        Ok(app) => app.run(|handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                handle.state::<DesktopBridge>().close();
                handle.state::<InstrumentSessions>().close();
            }
        }),
        Err(error) => {
            #[cfg(windows)]
            windows_paths::show_startup_error(&error);
            eprintln!("Zeloc I&M Studio desktop host failed to start: {error}");
        }
    }
}
