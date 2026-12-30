//! 管道名只是本机地址。访问控制由 Windows 按当前进程用户的 SID 执行，不传递 TCP 连接串。
use super::{encode_reply, exchange, Access, Shared, CAPACITY, IO_LIMIT};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::io;
use std::mem::size_of;
use std::os::windows::io::{FromRawHandle, OwnedHandle};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
use tokio::task::JoinSet;
use tokio::time::timeout;
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    LocalFree, ERROR_ACCESS_DENIED, ERROR_BROKEN_PIPE, ERROR_NO_DATA, ERROR_PIPE_BUSY,
    ERROR_PIPE_NOT_CONNECTED, HANDLE, HLOCAL,
};
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows::Win32::Security::{
    GetTokenInformation, TokenUser, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES,
    SECURITY_MAX_SID_SIZE, TOKEN_QUERY, TOKEN_USER,
};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

const UNAVAILABLE: &str = "local_bridge_unavailable";

#[repr(C)]
#[derive(Default)]
struct UserInfo {
    user: TOKEN_USER,
    sid: [u32; SECURITY_MAX_SID_SIZE as usize / 4],
}

fn current_sid() -> windows::core::Result<String> {
    // TOKEN_USER 的 SID 指针指向同一缓冲区。转成拥有所有权的字符串后再释放 Win32 分配。
    unsafe {
        let mut raw = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut raw)?;
        let _handle = OwnedHandle::from_raw_handle(raw.0);
        let mut info = UserInfo::default();
        let mut length = 0;
        GetTokenInformation(
            raw,
            TokenUser,
            Some((&raw mut info).cast()),
            size_of::<UserInfo>() as u32,
            &mut length,
        )?;
        let mut text = PWSTR::null();
        ConvertSidToStringSidW(info.user.User.Sid, &mut text)?;
        let sid = text.to_string();
        let _ = LocalFree(Some(HLOCAL(text.0.cast())));
        sid.map_err(|_| {
            windows::core::Error::from_hresult(windows::Win32::Foundation::E_INVALIDARG)
        })
    }
}

fn installation_id(sid: &str) -> Result<String, &'static str> {
    let directory = std::env::current_exe()
        .and_then(|file| file.with_file_name("").canonicalize())
        .map_err(|_| UNAVAILABLE)?;
    let mut digest = Sha256::new();
    digest.update(sid.as_bytes());
    digest.update([0]);
    digest.update(
        directory
            .to_str()
            .ok_or(UNAVAILABLE)?
            .to_lowercase()
            .as_bytes(),
    );
    // 并发测试不能占用已安装实例的本地通道。
    #[cfg(test)]
    digest.update(std::process::id().to_le_bytes());
    Ok(digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

pub fn local_pipe_id() -> Result<String, &'static str> {
    installation_id(&current_sid().map_err(|_| UNAVAILABLE)?)
}

fn pipe_name(id: &str) -> String {
    format!(r"\\.\pipe\zeloc-im-{id}")
}

struct Endpoint {
    name: String,
    sddl: Vec<u16>,
}

impl Endpoint {
    fn new() -> Result<Self, &'static str> {
        let sid = current_sid().map_err(|_| UNAVAILABLE)?;
        Ok(Self {
            name: pipe_name(&installation_id(&sid)?),
            // 禁止继承默认 DACL，只允许当前用户读写。
            sddl: format!("D:P(A;;GRGW;;;{sid})")
                .encode_utf16()
                .chain([0])
                .collect(),
        })
    }

    fn create(&self, first: bool) -> io::Result<NamedPipeServer> {
        let mut options = ServerOptions::new();
        options
            .first_pipe_instance(first)
            .reject_remote_clients(true);
        // 安全描述符只需在 CreateNamedPipeW 调用期间有效，成功和失败都释放。
        unsafe {
            let mut descriptor = PSECURITY_DESCRIPTOR::default();
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                PCWSTR(self.sddl.as_ptr()),
                SDDL_REVISION_1,
                &mut descriptor,
                None,
            )?;
            let mut attrs = SECURITY_ATTRIBUTES {
                nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: descriptor.0,
                bInheritHandle: false.into(),
            };
            let result =
                options.create_with_security_attributes_raw(&self.name, (&raw mut attrs).cast());
            let _ = LocalFree(Some(HLOCAL(descriptor.0)));
            result
        }
    }
}

pub(super) struct Listener {
    endpoint: Endpoint,
    pending: NamedPipeServer,
}

impl Listener {
    pub(super) async fn bind() -> Result<Self, &'static str> {
        let endpoint = Endpoint::new()?;
        // 旧任务取消与 Windows 释放句柄之间有短暂延迟。只等待首次绑定，不重试请求。
        for attempt in 0..=10 {
            match endpoint.create(true) {
                Ok(pending) => return Ok(Self { endpoint, pending }),
                Err(e)
                    if e.raw_os_error().is_some_and(|code| {
                        [ERROR_ACCESS_DENIED.0, ERROR_PIPE_BUSY.0].contains(&(code as u32))
                    }) =>
                {
                    if attempt == 10 {
                        return Err("local_bridge_busy");
                    }
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
                Err(_) => return Err(UNAVAILABLE),
            }
        }
        unreachable!()
    }

    pub(super) async fn serve(mut self, generation: u64, queue: Shared) -> io::Result<()> {
        let mut clients = JoinSet::new();
        loop {
            while clients.try_join_next().is_some() {}
            if clients.len() >= CAPACITY {
                clients.join_next().await;
                continue;
            }
            if let Err(e) = self.pending.connect().await {
                // 客户端可能刚连上就被关闭。此时丢弃空实例，不中止整个会话。
                if e.raw_os_error().is_some_and(|code| {
                    [
                        ERROR_NO_DATA.0,
                        ERROR_BROKEN_PIPE.0,
                        ERROR_PIPE_NOT_CONNECTED.0,
                    ]
                    .contains(&(code as u32))
                }) {
                    self.pending = self.endpoint.create(false)?;
                    continue;
                }
                return Err(e);
            }
            // 移交已连接实例前先创建下一个实例，避免丢失对管道名的占用。
            let mut client = std::mem::replace(&mut self.pending, self.endpoint.create(false)?);
            let queue = queue.clone();
            clients.spawn(async move {
                let response = exchange(&mut client, generation, Access::UserPipe, &queue)
                    .await
                    .unwrap_or_else(|error| json!({"ok":false,"error":error}));
                let _ = timeout(IO_LIMIT, client.write_all(&encode_reply(response))).await;
            });
        }
    }
}
