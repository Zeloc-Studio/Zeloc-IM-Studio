use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::Read;
use std::path::{Path, PathBuf};

#[derive(Deserialize)]
struct Component {
    name: String,
    size: Option<u64>,
    sha256: String,
}

#[derive(Deserialize)]
struct Standard {
    file: Option<String>,
    sha256: Option<String>,
}

fn document(filename: &str, manifest: &str) -> Result<Component, String> {
    // 只接受打包清单中的 PDF 原名，不从前端指定路径或校验值。
    if !filename.ends_with(".pdf")
        || filename.starts_with('.')
        || !filename
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
    {
        return Err("invalid_component".into());
    }
    let specs: Vec<Standard> = serde_json::from_str(manifest).map_err(|_| "invalid_component")?;
    let sha256 = specs
        .into_iter()
        .find(|entry| entry.file.as_deref() == Some(filename))
        .and_then(|entry| entry.sha256)
        .ok_or("invalid_component")?;
    Ok(Component {
        name: format!("Specifications/{filename}"),
        size: None,
        sha256,
    })
}

fn lookup(key: &str) -> Result<Component, String> {
    // 文件名、大小、摘要随程序编译，前端只给固定的组件编号。
    if let Some(filename) = key.strip_prefix("spec:") {
        return document(filename, include_str!("../../src/iviStandards.json"));
    }
    if key == "usb" {
        return Ok(Component {
            name: "ZelocUsbTmc.exe".to_owned(),
            size: None,
            sha256: option_env!("ZELOC_USBTMC_SHA256")
                .ok_or("missing_component")?
                .to_owned(),
        });
    }
    if !matches!(key, "base" | "net" | "core" | "license") {
        return Err("invalid_component".into());
    }
    let mut entries: std::collections::HashMap<String, Component> =
        serde_json::from_str(include_str!("../ivi-components.json"))
            .map_err(|_| "invalid_component")?;
    entries
        .remove(key)
        .ok_or_else(|| "invalid_component".into())
}

fn verified_file(root: &Path, spec: &Component) -> Result<(PathBuf, File), String> {
    let path = root.join("IVI").join(&spec.name);
    let resolved = fs::canonicalize(&path).map_err(|_| "missing_component")?;
    let install = fs::canonicalize(root).map_err(|_| "missing_component")?;
    if resolved != install.join("IVI").join(&spec.name) {
        return Err("invalid_checksum".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // 校验至交给系统打开期间，仅允许其他进程读取该文件。
        options.share_mode(1);
    }
    let mut file = options.open(&path).map_err(|_| "missing_component")?;
    let meta = file.metadata().map_err(|_| "missing_component")?;
    if !meta.is_file()
        || meta.len() > 128 * 1024 * 1024
        || spec.size.is_some_and(|size| size != meta.len())
    {
        return Err("invalid_checksum".into());
    }
    let mut hash = Sha256::new();
    let mut buffer = [0; 65536];
    loop {
        let n = file.read(&mut buffer).map_err(|_| "invalid_checksum")?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    let digest: String = hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if digest != spec.sha256 {
        return Err("invalid_checksum".into());
    }
    Ok((path, file))
}

#[cfg(windows)]
fn open_file(path: &Path) -> Result<(), String> {
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    use windows::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    let file = HSTRING::from(path);
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }
        .ok()
        .map_err(|_| "open_failed")?;
    // 保留系统 UAC、原厂许可及交互流程。无命令行参数，也不等待安装完成。
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            &file,
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    unsafe { CoUninitialize() };
    if result.0 as isize <= 32 {
        return Err("open_failed".into());
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn open_ivi_component(component: String) -> Result<(), String> {
    let spec = lookup(&component)?;
    #[cfg(windows)]
    {
        if cfg!(debug_assertions) {
            return Err("missing_component".into());
        }
        tauri::async_runtime::spawn_blocking(move || {
            let exe = std::env::current_exe().map_err(|_| "missing_component")?;
            let (path, _guard) = verified_file(exe.parent().ok_or("missing_component")?, &spec)?;
            open_file(&path)
        })
        .await
        .map_err(|_| "open_failed")?
    }
    #[cfg(not(windows))]
    {
        let _ = spec;
        Err("unsupported_platform".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_bundled_component_ids_are_allowed() {
        for key in ["", "../base", "main", "BASE", "net.exe", "IVI/EULA.rtf"] {
            assert!(lookup(key).is_err());
        }
        for key in ["base", "net", "core", "license"] {
            let entry = lookup(key).unwrap();
            assert!(entry.size.unwrap() > 0);
            assert_eq!(entry.sha256.len(), 64);
            assert_eq!(Path::new(&entry.name).components().count(), 1);
            assert!(entry
                .name
                .ends_with(if key == "license" { ".rtf" } else { ".exe" }));
        }
    }

    #[test]
    fn only_catalogued_pdf_names_are_allowed() {
        let list = r#"[{},{"file":"IVI-4.1.pdf","sha256":"example"}]"#;
        for value in [
            "",
            "IVI-4.1.rtf",
            "IVI-4.2.pdf",
            "../IVI-4.1.pdf",
            "x:IVI-4.1.pdf",
        ] {
            assert!(document(value, list).is_err());
        }
        assert_eq!(
            document("IVI-4.1.pdf", list).unwrap().name,
            "Specifications/IVI-4.1.pdf"
        );
    }

    #[test]
    fn installed_manifest_names_resolve() {
        let entries: Vec<Standard> =
            serde_json::from_str(include_str!("../../src/iviStandards.json")).unwrap();
        for filename in entries
            .into_iter()
            .filter_map(|e| e.file)
            .filter(|name| !name.is_empty())
        {
            let spec = lookup(&format!("spec:{filename}")).unwrap();
            assert_eq!(spec.sha256.len(), 64);
            assert_eq!(spec.name, format!("Specifications/{filename}"));
        }
    }

    #[test]
    fn validates_data_before_opening() {
        let test = std::env::temp_dir().join(format!("zeloc-ivi-{}", std::process::id()));
        let folder = test.join("IVI");
        fs::create_dir(&test).unwrap();
        fs::create_dir(&folder).unwrap();
        let component = Component {
            name: "test.rtf".to_owned(),
            size: Some(3),
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".to_owned(),
        };
        let path = folder.join(&component.name);
        assert_eq!(
            verified_file(&test, &component).unwrap_err(),
            "missing_component"
        );
        fs::write(&path, b"ab").unwrap();
        assert_eq!(
            verified_file(&test, &component).unwrap_err(),
            "invalid_checksum"
        );
        fs::write(&path, b"xyz").unwrap();
        assert_eq!(
            verified_file(&test, &component).unwrap_err(),
            "invalid_checksum"
        );
        fs::write(&path, b"abc").unwrap();
        assert_eq!(verified_file(&test, &component).unwrap().0, path);
        fs::remove_file(path).unwrap();
        // Windows 的规范化路径带有长路径前缀。清单中的子目录分隔符也应能正常校验。
        let docs = folder.join("Specifications");
        fs::create_dir(&docs).unwrap();
        let pdf = docs.join("example.pdf");
        fs::write(&pdf, b"abc").unwrap();
        let nested = Component {
            name: "Specifications/example.pdf".to_owned(),
            ..component
        };
        assert_eq!(verified_file(&test, &nested).unwrap().0, pdf);
        fs::remove_file(pdf).unwrap();
        fs::remove_dir(docs).unwrap();
        fs::remove_dir(folder).unwrap();
        fs::remove_dir(test).unwrap();
    }
}
