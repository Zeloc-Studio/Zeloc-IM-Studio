use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::State;

#[derive(Clone, Default)]
pub struct InstrumentSessions(Arc<Mutex<Registry>>);

#[derive(Default)]
struct Registry {
    endpoints: HashMap<EndpointKey, Arc<Mutex<Endpoint>>>,
    profiles: HashMap<String, EndpointKey>,
    closing: bool,
}

#[derive(Default)]
struct Endpoint {
    worker: Option<Worker>,
    owner: Option<String>,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
enum EndpointKey {
    Usb(u32, u16, u16, String, u32),
    Tcp(String, u16),
    Serial(u32),
    Gpib(u32, u8, Option<u8>),
    VisaLan(u32, String, String),
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "mode", rename_all = "camelCase")]
pub enum InstrumentTarget {
    Usb {
        resource: String,
    },
    Tcp {
        host: String,
        port: u16,
    },
    Serial(SerialTarget),
    Visa {
        resource: String,
        backend: VisaBackend,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum VisaBackend {
    System,
    PyvisaPy,
    PyvisaIvi,
}

#[derive(Default)]
pub struct ProbeOptions {
    pub serial_remote: bool,
    pub ivi_logical_name: Option<String>,
    pub ivi_class: Option<String>,
    pub identity_query: Option<Option<String>>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialTarget {
    port: String,
    baud_rate: u32,
    data_bits: u8,
    parity: String,
    stop_bits: f64,
    flow_control: String,
    terminator: String,
}

impl SerialTarget {
    fn key(&self) -> Option<EndpointKey> {
        let port = self.port.trim();
        if port.len() > 32
            || self.baud_rate == 0
            || !(5..=8).contains(&self.data_bits)
            || !matches!(
                self.parity.as_str(),
                "none" | "even" | "odd" | "mark" | "space"
            )
            || ![1.0, 1.5, 2.0].contains(&self.stop_bits)
            || !matches!(self.flow_control.as_str(), "none" | "rts-cts" | "xon-xoff" | "dtr-high" | "dtr-dsr")
            || !matches!(self.terminator.as_str(), "lf" | "cr" | "crlf")
        {
            return None;
        }
        let uppercase = port.to_ascii_uppercase();
        let index = uppercase.strip_prefix("COM")?;
        if !index.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        let index = index.parse::<u32>().ok()?;
        (index != 0).then_some(EndpointKey::Serial(index))
    }
}

impl InstrumentTarget {
    fn key(&self) -> Option<EndpointKey> {
        match self {
            Self::Usb { resource } => usb_key(resource),
            Self::Serial(serial) => serial.key(),
            Self::Visa {
                resource,
                backend: VisaBackend::PyvisaIvi,
            } => usb_key(resource),
            Self::Visa { resource, .. } => visa_key(resource),
            Self::Tcp { host, port } => {
                let host = tcp_host(host)?;
                let key = host.trim_end_matches('.').to_ascii_lowercase();
                (*port != 0).then_some(EndpointKey::Tcp(key, *port))
            }
        }
    }
}

fn decimal(value: &str) -> Option<u32> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

fn visa_board(value: &str, interface: &str) -> Option<u32> {
    let suffix = value.strip_prefix(interface)?;
    if suffix.is_empty() {
        Some(0)
    } else {
        decimal(suffix)
    }
}

fn usb_key(resource: &str) -> Option<EndpointKey> {
    fn id(value: &str) -> Option<u16> {
        let lower = value.to_ascii_lowercase();
        if let Some(hex) = lower.strip_prefix("0x") {
            if !hex.is_empty() && hex.len() <= 4 && hex.bytes().all(|byte| byte.is_ascii_hexdigit())
            {
                return u16::from_str_radix(hex, 16).ok();
            }
        } else if value.len() <= 5 {
            return u16::try_from(decimal(value)?).ok();
        }
        None
    }
    let resource = resource.trim();
    if resource.len() >= 256 {
        return None;
    }
    let parts: Vec<_> = resource.split("::").collect();
    let (board, vendor, model, serial, interface, suffix) = match parts.as_slice() {
        [board, vendor, model, serial, suffix] => (*board, *vendor, *model, *serial, "0", *suffix),
        [board, vendor, model, serial, interface, suffix] if interface.len() <= 5 => {
            (*board, *vendor, *model, *serial, *interface, *suffix)
        }
        _ => return None,
    };
    let board = board.to_ascii_uppercase();
    if !suffix.eq_ignore_ascii_case("INSTR")
        || serial.is_empty()
        || !serial
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte))
    {
        return None;
    }
    Some(EndpointKey::Usb(
        visa_board(&board, "USB")?,
        id(vendor)?,
        id(model)?,
        serial.to_ascii_lowercase(),
        decimal(interface)?,
    ))
}

fn valid_ipv4_or_hostname(host: &str) -> bool {
    // 只接受完整十进制 IPv4，避免平台将简写地址或十六进制主机名映射到其他设备。
    let numeric = host.split('.').all(|label| {
        label.bytes().all(|ch| ch.is_ascii_digit())
            || label
                .strip_prefix("0x")
                .or_else(|| label.strip_prefix("0X"))
                .is_some_and(|value| value.bytes().all(|ch| ch.is_ascii_hexdigit()))
    });
    if numeric {
        return host.parse::<Ipv4Addr>().is_ok();
    }
    host.len() <= 253
        && host.split('.').all(|label| {
            let bytes = label.as_bytes();
            label.len() <= 63
                && bytes.first().is_some_and(u8::is_ascii_alphanumeric)
                && bytes.last().is_some_and(u8::is_ascii_alphanumeric)
                && bytes
                    .iter()
                    .all(|byte| byte.is_ascii_alphanumeric() || *byte == b'-')
        })
}

// 连接诊断和正式会话必须以同样的规则解析地址。
pub(crate) fn tcp_host(host: &str) -> Option<String> {
    let host = host.trim();
    if host.contains(':') {
        let literal = host
            .strip_prefix('[')
            .and_then(|value| value.strip_suffix(']'))
            .unwrap_or(host);
        return literal.parse::<Ipv6Addr>().ok().map(|ip| ip.to_string());
    }
    valid_ipv4_or_hostname(host.strip_suffix('.').unwrap_or(host)).then(|| host.to_owned())
}

fn visa_key(resource: &str) -> Option<EndpointKey> {
    let resource = resource.trim();
    if resource.len() >= 256 {
        return None;
    }
    let parts: Vec<_> = resource.split("::").collect();
    let (board, fields) = parts.split_first()?;
    let board = board.to_ascii_uppercase();
    if board.starts_with("USB") {
        return usb_key(resource);
    }
    let (suffix, addresses) = fields.split_last()?;
    if !suffix.eq_ignore_ascii_case("INSTR") {
        return None;
    }
    let (address, secondary) = match addresses {
        [address] => (*address, None),
        [address, secondary] => (*address, Some(*secondary)),
        _ => return None,
    };
    if let Some(board) = visa_board(&board, "GPIB") {
        let gpib_address = |value: &str| {
            let address = decimal(value)?;
            (address <= 30).then_some(address as u8)
        };
        let secondary = match secondary {
            Some(value) => Some(gpib_address(value)?),
            None => None,
        };
        return Some(EndpointKey::Gpib(board, gpib_address(address)?, secondary));
    }
    let board = visa_board(&board, "TCPIP")?;
    let host = address.strip_suffix('.').unwrap_or(address);
    if !valid_ipv4_or_hostname(host) {
        return None;
    }
    let device = secondary.unwrap_or("inst0");
    if !device.split(',').all(|part| {
        !part.is_empty()
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte))
    }) {
        return None;
    }
    let lower_device = device.to_ascii_lowercase();
    let device = if let Some(protocol) = lower_device.strip_prefix("hislip") {
        let (instance, port) = protocol.split_once(',').unwrap_or((protocol, "4880"));
        if instance.is_empty() || !instance.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        let port = u16::try_from(decimal(port)?).ok()?;
        if port == 0 {
            return None;
        }
        format!("hislip{instance},{port}")
    } else {
        device.to_owned()
    };
    Some(EndpointKey::VisaLan(
        board,
        host.to_ascii_lowercase(),
        device,
    ))
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Operation {
    ConnectInstrument,
    ReadInstrument,
    IviControl,
    ReadScopeFrame,
    ExchangeInstrument,
    UploadGeneratorWave,
    DisconnectInstrument,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    operation: Operation,
    device_id: String,
    target: InstrumentTarget,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Reply {
    Result {
        result: Value,
    },
    Error {
        error: String,
        #[serde(default)]
        disconnected: bool,
    },
}

struct Worker {
    child: Child,
    input: Option<ChildStdin>,
    replies: mpsc::Receiver<String>,
}

impl Worker {
    fn spawn() -> Result<Self, String> {
        let mut child = crate::engine_command()?
            .arg("--visa-session")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| error.to_string())?;
        let output = child.stdout.take().expect("worker stdout is piped");
        let (send, replies) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        let input = child.stdin.take();
        Ok(Self {
            child,
            input,
            replies,
        })
    }

    fn exchange(&mut self, request: &Value) -> Result<Reply, String> {
        let input = self
            .input
            .as_mut()
            .ok_or("Instrument worker stdin is closed.")?;
        // 先在内存中编码一整行，减少序列化字段导致的分段管道写入。
        let mut line = serde_json::to_vec(request).map_err(|error| error.to_string())?;
        line.push(b'\n');
        input.write_all(&line).map_err(|error| error.to_string())?;
        // 波形请求还需传输和反序列化抽取后的整帧数据。
        let timeout = if request["operation"] == "iviControl" {
            35
        } else if request["operation"] == "readScopeFrame" {
            16
        } else {
            12
        };
        let reply = self
            .replies
            .recv_timeout(Duration::from_secs(timeout))
            .map_err(|error| match error {
                mpsc::RecvTimeoutError::Timeout => "The instrument engine timed out.",
                mpsc::RecvTimeoutError::Disconnected => "The instrument engine stopped.",
            })?;
        serde_json::from_str(&reply).map_err(|error| error.to_string())
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        // EOF lets the Python worker close VISA handles before process exit.
        drop(self.input.take());
        for _ in 0..20 {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(25)),
                Err(_) => break,
            }
        }
        #[cfg(windows)]
        if matches!(self.child.try_wait(), Ok(None)) {
            // PyInstaller's one-file launcher owns a second process that holds VISA handles.
            use std::os::windows::process::CommandExt;
            if let Some(system_root) = std::env::var_os("SystemRoot") {
                let taskkill = std::path::PathBuf::from(system_root).join("System32/taskkill.exe");
                let _ = std::process::Command::new(taskkill)
                    .args(["/PID", &self.child.id().to_string(), "/T", "/F"])
                    .creation_flags(0x0800_0000)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl InstrumentSessions {
    pub async fn probe(
        &self,
        target: InstrumentTarget,
        options: ProbeOptions,
    ) -> Result<Value, String> {
        let Some(key) = target.key() else {
            return Ok(json!({"status": "invalidTarget", "sent": false, "response": ""}));
        };
        let serial_remote = options.serial_remote && matches!(target, InstrumentTarget::Serial(_));
        let mut payload = json!({"operation": "probeInstrument", "target": target,
            "serialRemote": serial_remote, "iviLogicalName": options.ivi_logical_name,
            "iviClass": options.ivi_class});
        if let Some(query) = options.identity_query {
            payload["identityQuery"] = json!(query);
        }
        self.run(key, payload, None).await
    }

    async fn run(
        &self,
        key: EndpointKey,
        payload: Value,
        request: Option<Request>,
    ) -> Result<Value, String> {
        let sessions = self.clone();
        tauri::async_runtime::spawn_blocking(move || sessions.run_blocking(&key, &payload, request))
            .await
            .map_err(|error| format!("SESSION_LOST: {error}"))?
    }

    fn run_blocking(
        &self,
        key: &EndpointKey,
        payload: &Value,
        request: Option<Request>,
    ) -> Result<Value, String> {
        let entry = {
            let mut registry = self.0.lock().map_err(|error| error.to_string())?;
            if registry.closing {
                return Err("SESSION_LOST: The application is closing.".into());
            }
            if request
                .as_ref()
                .is_some_and(|request| request.operation == Operation::DisconnectInstrument)
                && !registry.endpoints.contains_key(key)
            {
                return Ok(Value::Null);
            }
            registry.endpoints.entry(key.clone()).or_default().clone()
        };
        // Only this endpoint is locked during I/O. The registry never waits for an endpoint.
        let mut endpoint = entry.lock().map_err(|error| error.to_string())?;
        let result = self.exchange(key, &mut endpoint, payload, request);
        let mut registry = self.0.lock().map_err(|error| error.to_string())?;
        if endpoint.owner.is_none() && Arc::strong_count(&entry) == 2 {
            registry.endpoints.remove(key);
        }
        if registry.closing {
            drop(registry);
            drop(endpoint.worker.take());
        }
        result
    }

    fn exchange(
        &self,
        key: &EndpointKey,
        endpoint: &mut Endpoint,
        payload: &Value,
        request: Option<Request>,
    ) -> Result<Value, String> {
        let Some(request) = request else {
            if self.0.lock().map_err(|error| error.to_string())?.closing {
                return Err("The application is closing.".into());
            }
            if endpoint.owner.is_some() {
                let mode = payload.pointer("/target/mode").and_then(Value::as_str);
                let status = match (key, mode) {
                    (_, Some("visa")) | (EndpointKey::Gpib(..) | EndpointKey::VisaLan(..), _) => {
                        "visaConnectFailed"
                    }
                    (EndpointKey::Usb(..), _) => "usbConnectFailed",
                    (EndpointKey::Tcp(..), _) => "connectFailed",
                    (EndpointKey::Serial(..), _) => "serialInUse",
                };
                return Ok(json!({
                    "status": status, "sent": false, "response": "",
                    "detail": "Disconnect the active session before running diagnostics.",
                }));
            }
            return match Worker::spawn()?.exchange(payload)? {
                Reply::Result { result } => Ok(result),
                Reply::Error { error, .. } => Err(error),
            };
        };
        let operation = request.operation;
        if let Some(owner) = &endpoint.owner {
            if owner != &request.device_id {
                return Err(
                    "This resource is connected through another instrument profile.".into(),
                );
            }
        } else {
            match operation {
                Operation::DisconnectInstrument => return Ok(Value::Null),
                Operation::ConnectInstrument => {}
                _ => return Err("SESSION_LOST: The instrument is disconnected.".into()),
            }
        }
        let opening = endpoint.owner.is_none();
        {
            let mut registry = self.0.lock().map_err(|error| error.to_string())?;
            if registry.closing {
                return Err("SESSION_LOST: The application is closing.".into());
            }
            if opening {
                if let Some(previous) = registry.profiles.get(&request.device_id) {
                    if previous != key {
                        return Err(
                            "Disconnect the old resource before changing the instrument profile."
                                .into(),
                        );
                    }
                }
                registry
                    .profiles
                    .insert(request.device_id.clone(), key.clone());
                endpoint.owner = Some(request.device_id);
            }
        }
        let reply = (|| {
            if endpoint.worker.is_none() {
                endpoint.worker = Some(Worker::spawn()?);
            }
            endpoint
                .worker
                .as_mut()
                .expect("worker is initialized")
                .exchange(payload)
        })();
        match reply {
            Ok(Reply::Result { result }) => {
                if operation == Operation::DisconnectInstrument {
                    self.release(endpoint);
                }
                Ok(result)
            }
            Ok(Reply::Error {
                error,
                disconnected,
            }) => {
                if opening || disconnected {
                    self.release(endpoint);
                }
                Err(if disconnected {
                    format!("SESSION_LOST: {error}")
                } else {
                    error
                })
            }
            Err(error) => {
                self.release(endpoint);
                Err(format!("SESSION_LOST: {error}"))
            }
        }
    }

    fn release(&self, endpoint: &mut Endpoint) {
        // Keep ownership until the worker has closed the native handle.
        drop(endpoint.worker.take());
        if let Some(owner) = endpoint.owner.take() {
            if let Ok(mut registry) = self.0.lock() {
                registry.profiles.remove(&owner);
            }
        }
    }

    pub fn close(&self) {
        if let Ok(mut registry) = self.0.lock() {
            registry.closing = true;
            let endpoints = std::mem::take(&mut registry.endpoints);
            drop(registry);
            for entry in endpoints.values() {
                if let Ok(mut endpoint) = entry.try_lock() {
                    self.release(&mut endpoint);
                }
            }
        }
    }
}

// 16 Ki 个有符号短整型转为 base64 后约 43 KiB。IVI 专用函数可带有数值数组，普通命令仍限制到 4 KiB。
fn valid_request_size(request: &Value) -> bool {
    let limit = if request["operation"] == "iviControl" {
        4 * 1024 * 1024
    } else if request["operation"] == "uploadGeneratorWave" {
        48 * 1024
    } else {
        4096
    };
    request.to_string().len() <= limit
}

#[tauri::command]
pub async fn instrument_session(
    sessions: State<'_, InstrumentSessions>,
    request: Value,
) -> Result<Value, String> {
    if !valid_request_size(&request) {
        return Err("The instrument request is too long.".into());
    }
    let parsed: Request =
        serde_json::from_value(request.clone()).map_err(|error| error.to_string())?;
    if parsed.device_id.trim().is_empty() || parsed.device_id.len() > 128 {
        return Err("Invalid instrument profile ID.".into());
    }
    let key = parsed
        .target
        .key()
        .ok_or("Invalid instrument connection address.")?;
    sessions.run(key, request, Some(parsed)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ivi_arrays_have_a_separate_limit() {
        let mut request = json!({
            "deviceId": "profile", "operation": "iviControl",
            "target": {"mode": "usb", "resource": "USB0::0x1234::0x1234::TEST::INSTR"},
            "control": {"op":"action", "args": {"wfmData": "0".repeat(100000)}}
        });
        let parsed: Request = serde_json::from_value(request.clone()).unwrap();
        assert!(parsed.operation == Operation::IviControl);
        assert!(valid_request_size(&request));
        request["control"]["args"]["wfmData"] = json!("0".repeat(4 * 1024 * 1024));
        assert!(!valid_request_size(&request));
    }

    #[test]
    fn larger_payloads_are_reserved_for_generator_uploads() {
        let mut request = json!({
            "deviceId": "test", "operation": "uploadGeneratorWave",
            "target": {"mode": "usb", "resource": "USB0::0xF4EC::0x1103::TEST::INSTR"},
            "channel": 1, "name": "wave", "data": "A".repeat(43692)
        });
        assert!(valid_request_size(&request));
        let parsed: Request = serde_json::from_value(request.clone()).unwrap();
        assert!(parsed.operation == Operation::UploadGeneratorWave);
        request["operation"] = json!("exchangeInstrument");
        assert!(!valid_request_size(&request));
        request["data"] = json!("A".repeat(4096));
        assert!(!valid_request_size(&request));
        request["operation"] = json!("uploadGeneratorWave");
        request["data"] = json!("A".repeat(48 * 1024));
        assert!(!valid_request_size(&request));
    }

    #[test]
    fn alternate_resource_spellings_share_one_endpoint() {
        let usb = |resource: &str| {
            InstrumentTarget::Usb {
                resource: resource.into(),
            }
            .key()
        };
        let tcp = |host: &str, port| {
            InstrumentTarget::Tcp {
                host: host.into(),
                port,
            }
            .key()
        };
        assert!(usb("USB0::0x05E6::0x6500::serial::INSTR").is_some());
        assert_eq!(
            usb("USB0::0x05E6::0x6500::serial::INSTR"),
            usb("usb::1510::25856::SERIAL::0::INSTR")
        );
        assert!(usb("USB0::0x05E6::0x6500::serial::RAW").is_none());
        assert_eq!(tcp("[::1]", 5025), tcp("0:0:0:0:0:0:0:1", 5025));
        assert_eq!(tcp("SCPI.EXAMPLE.", 5025), tcp("scpi.example", 5025));
        assert_ne!(tcp("127.0.0.1", 5025), tcp("127.0.0.1", 5026));
        assert!(tcp("http://scpi.example", 5025).is_none());
        assert!(tcp("scpi.example", 0).is_none());
        for host in [
            "127.1",
            "0x7f000001",
            "0177.0.0.1",
            "192.0.2.300",
            "lab..test",
            "[lab.test]",
        ] {
            assert!(tcp(host, 5025).is_none(), "{host}");
        }
        assert!(tcp("controller.42", 5025).is_some());
    }

    #[test]
    fn visa_targets_validate_and_lock_the_resource_across_backends() {
        let visa = |resource, backend| {
            serde_json::from_value::<InstrumentTarget>(json!({
                "mode": "visa", "resource": resource, "backend": backend,
            }))
            .unwrap()
        };
        let usb = InstrumentTarget::Usb {
            resource: "USB0::0x05E6::0x6500::serial::INSTR".into(),
        };
        let system_usb = visa("usb::1510::25856::SERIAL::0::INSTR", "system");
        let py_usb = visa("USB0::0x05E6::0x6500::serial::INSTR", "pyvisa-py");
        let usb_key = usb.key().unwrap();
        assert_eq!(system_usb.key(), Some(usb_key.clone()));
        assert_eq!(py_usb.key(), Some(usb_key.clone()));
        assert_eq!(
            visa("USB::1510::25856::SERIAL::0::INSTR", "pyvisa-ivi").key(),
            Some(usb_key.clone())
        );
        assert_eq!(visa("GPIB::3::INSTR", "pyvisa-ivi").key(), None);
        assert_eq!(
            serde_json::to_value(&py_usb).unwrap()["backend"],
            "pyvisa-py"
        );
        assert_eq!(
            visa("GPIB::01::09::INSTR", "system").key(),
            Some(EndpointKey::Gpib(0, 1, Some(9)))
        );
        assert_eq!(
            visa("gpib00::1::9::instr", "pyvisa-py").key(),
            visa("GPIB0::1::9::INSTR", "system").key()
        );
        assert_ne!(
            visa("GPIB0::1::0::INSTR", "system").key(),
            visa("GPIB0::1::INSTR", "system").key()
        );
        assert_eq!(
            visa("TCPIP::LAB.example.::instr", "system").key(),
            visa("TCPIP00::lab.example::inst0::INSTR", "pyvisa-py").key()
        );
        assert_eq!(
            visa("TCPIP0::192.168.0.21::HiSLIP0::INSTR", "system").key(),
            visa("TCPIP0::192.168.0.21::hislip0,4880::INSTR", "pyvisa-py").key()
        );
        assert_ne!(
            visa("TCPIP0::192.168.0.21::hislip0,4881::INSTR", "system").key(),
            visa("TCPIP0::192.168.0.21::hislip0::INSTR", "system").key()
        );
        assert_eq!(
            visa("TCPIP0::lab.example::gpib0,1::INSTR", "system").key(),
            Some(EndpointKey::VisaLan(
                0,
                "lab.example".into(),
                "gpib0,1".into()
            ))
        );
        for resource in [
            "GPIB0::31::INSTR",
            "GPIB0::2::31::INSTR",
            "GPIB0::2::INTFC",
            "TCPIP0::lab.example::5025::SOCKET",
            "TCPIP0::bad host::INSTR",
            "TCPIP2::127.1::INSTR",
            "TCPIP2::0x7f000001::inst1::INSTR",
            "TCPIP0::lab.example::hislip0,0::INSTR",
            "TCPIP0::lab.example::hislip0,65536::INSTR",
            "TCPIP0::lab.example::hislipx::INSTR",
            "ASRL1::INSTR",
            "USB0::0x05E6::0x6500::serial::RAW",
        ] {
            assert_eq!(visa(resource, "system").key(), None, "{resource}");
        }

        let sessions = InstrumentSessions::default();
        sessions.0.lock().unwrap().endpoints.insert(
            usb_key,
            Arc::new(Mutex::new(Endpoint {
                owner: Some("meter".into()),
                worker: None,
            })),
        );
        for (target, status) in [(usb, "usbConnectFailed"), (py_usb, "visaConnectFailed")] {
            let result =
                tauri::async_runtime::block_on(sessions.probe(target, ProbeOptions::default()))
                    .unwrap();
            assert_eq!(result["status"], status);
            assert_eq!(result["sent"], false);
        }
    }

    #[test]
    fn serial_port_ownership_uses_port_and_diagnostics_reuses_that_key() {
        let target = |port, baud_rate, terminator| {
            serde_json::from_value::<InstrumentTarget>(json!({
                "mode": "serial", "port": port, "baudRate": baud_rate,
                "dataBits": 8, "parity": "none", "stopBits": 1.5,
                "flowControl": "none", "terminator": terminator,
            }))
            .unwrap()
        };
        let endpoint = target("COM14", 9600, "lf");
        assert_eq!(serde_json::to_value(&endpoint).unwrap()["baudRate"], 9600);
        let key = endpoint.key().unwrap();
        let alias = target(" com014 ", 19200, "crlf");
        assert_eq!(alias.key(), Some(key.clone()));
        assert_ne!(target("COM15", 9600, "lf").key(), Some(key.clone()));
        assert!(target("COM0", 9600, "lf").key().is_none());
        assert!(target("COM+1", 9600, "lf").key().is_none());
        assert!(target("COM14", 0, "lf").key().is_none());
        assert!(target("COM14", 9600, "none").key().is_none());

        let sessions = InstrumentSessions::default();
        sessions.0.lock().unwrap().endpoints.insert(
            key,
            Arc::new(Mutex::new(Endpoint {
                worker: None,
                owner: Some("supply".into()),
            })),
        );
        let result =
            tauri::async_runtime::block_on(sessions.probe(alias, ProbeOptions::default())).unwrap();
        assert_eq!(result["status"], "serialInUse");
        assert_eq!(result["sent"], false);
    }

    #[test]
    fn a_busy_endpoint_does_not_block_another_endpoint() {
        let sessions = InstrumentSessions::default();
        let slow_key = EndpointKey::Tcp("127.0.0.1".into(), 5025);
        let fast_key = EndpointKey::Tcp("127.0.0.1".into(), 5026);
        let slow_endpoint = Arc::new(Mutex::new(Endpoint {
            owner: Some("scope".into()),
            worker: None,
        }));
        let fast_endpoint = Arc::new(Mutex::new(Endpoint {
            owner: Some("meter".into()),
            worker: None,
        }));
        {
            let mut registry = sessions.0.lock().unwrap();
            registry
                .endpoints
                .insert(slow_key.clone(), slow_endpoint.clone());
            registry.endpoints.insert(fast_key.clone(), fast_endpoint);
        }
        let busy = slow_endpoint.lock().unwrap();
        let (send, results) = mpsc::channel();
        let slow = sessions.clone();
        let slow_send = send.clone();
        let slow_probe = thread::spawn(move || {
            let reply = slow.run_blocking(&slow_key, &Value::Null, None).unwrap();
            slow_send.send(("slow", reply)).unwrap();
        });
        let fast_probe = thread::spawn(move || {
            let reply = sessions
                .run_blocking(&fast_key, &Value::Null, None)
                .unwrap();
            send.send(("fast", reply)).unwrap();
        });
        let first = results.recv_timeout(Duration::from_secs(2));
        drop(busy);
        slow_probe.join().unwrap();
        fast_probe.join().unwrap();
        let (label, reply) = first.unwrap();
        assert_eq!(label, "fast");
        assert_eq!(reply["sent"], false);
        assert_eq!(reply["status"], "connectFailed");
        assert_eq!(results.recv().unwrap().0, "slow");
    }
}
