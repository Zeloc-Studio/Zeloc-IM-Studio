//! 同一 Windows 会话、同一安装目录只启动一个工作台。重复启动只唤回已有窗口，
//! 在 WebView2 创建和设备自动连接前完成判定，防止多个进程争用串口和写入同一份记录。
use sha2::{Digest, Sha256};
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS, HANDLE, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{CreateEventW, SetEvent, WaitForSingleObject, INFINITE};

pub struct Activation(OwnedHandle);

fn open_event(name: &str) -> io::Result<Option<Activation>> {
    let name: Vec<_> = name.encode_utf16().chain([0]).collect();
    // 自动重置事件可保留启动期间到来的唤醒。只有创建者持有长期句柄，进程结束由系统回收。
    let (event, existed) = unsafe {
        let raw = CreateEventW(None, false, false, PCWSTR(name.as_ptr()))?;
        let existed = GetLastError() == ERROR_ALREADY_EXISTS;
        (OwnedHandle::from_raw_handle(raw.0), existed)
    };
    if existed {
        unsafe { SetEvent(HANDLE(event.as_raw_handle()))? };
        Ok(None)
    } else {
        Ok(Some(Activation(event)))
    }
}

pub fn acquire() -> io::Result<Option<Activation>> {
    let exe = std::env::current_exe()?;
    let directory = exe.with_file_name("").canonicalize()?;
    let digest = Sha256::digest(directory.to_string_lossy().to_lowercase().as_bytes());
    let key: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    open_event(&format!(r"Local\Zeloc.IM.Studio.{key}"))
}

impl Activation {
    fn wait(&self, timeout: u32) -> bool {
        // 等待期间 self 持有事件句柄，重复启动不携带路径、参数或仪器命令。
        unsafe { WaitForSingleObject(HANDLE(self.0.as_raw_handle()), timeout) == WAIT_OBJECT_0 }
    }

    pub fn listen(self, window: tauri::WebviewWindow) -> io::Result<()> {
        std::thread::Builder::new()
            .name("activate-studio".into())
            .spawn(move || {
                while self.wait(INFINITE) {
                    if window.show().is_err() {
                        break;
                    }
                    if window.is_minimized().unwrap_or(false) {
                        let _ = window.unminimize();
                    }
                    let _ = window.set_focus();
                }
            })?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Barrier};

    #[test]
    fn concurrent_launches_keep_one_owner_and_notify_before_window_exists() {
        let name = format!(r"Local\Zeloc.Test.{}", std::process::id());
        let barrier = Arc::new(Barrier::new(3));
        let launches: Vec<_> = (0..3)
            .map(|_| {
                let name = name.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    open_event(&name).unwrap()
                })
            })
            .collect();
        let owners: Vec<_> = launches
            .into_iter()
            .filter_map(|t| t.join().unwrap())
            .collect();
        assert_eq!(owners.len(), 1);
        assert!(owners[0].wait(1000));
        assert!(!owners[0].wait(0));
        assert!(open_event(&name).unwrap().is_none());
        assert!(owners[0].wait(1000));
        drop(owners);
        assert!(open_event(&name).unwrap().is_some());
    }
}
