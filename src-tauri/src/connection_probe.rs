use std::io;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::{sleep, timeout};

use crate::instrument_sessions::{tcp_host, InstrumentSessions, InstrumentTarget, ProbeOptions};

const QUERY: &[u8] = b"*IDN?\n";
const DEADLINE: Duration = Duration::from_secs(2);
const MAX_REPLY: usize = 4096;

#[derive(Deserialize)]
#[serde(untagged)]
pub enum Target {
    Live(InstrumentTarget),
    Fixture(FixtureTarget),
}

#[derive(Deserialize)]
#[serde(tag = "mode", rename_all = "camelCase")]
pub enum FixtureTarget {
    Simulation {
        scenario: Scenario,
        identity: String,
    },
}

#[derive(Deserialize)]
pub struct ProbeIdentity {
    // The outer Tauri argument distinguishes old callers from an explicit no-query setting.
    query: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scenario {
    Normal,
    Slow,
    Timeout,
    Disconnect,
    Truncated,
}

#[derive(Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Success,
    InvalidTarget,
    ConnectFailed,
    VisaUnavailable,
    PyUsbNotFound,
    PyUsbSerialUnreadable,
    UsbConnectFailed,
    SerialConnectFailed,
    SerialBusy,
    SerialMissing,
    SerialInUse,
    VisaConnectFailed,
    IviUnavailable,
    IviConnectFailed,
    SendFailed,
    ReadFailed,
    Timeout,
    Disconnected,
    Incomplete,
    InvalidReply,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    status: Status,
    #[serde(default)]
    elapsed_ms: u64,
    sent: bool,
    response: String,
    detail: Option<String>,
}

async fn probe_live(
    sessions: &InstrumentSessions,
    target: InstrumentTarget,
    options: ProbeOptions,
) -> Result<ProbeResult, String> {
    let started = Instant::now();
    let reply = sessions.probe(target, options).await?;
    let mut result: ProbeResult =
        serde_json::from_value(reply).map_err(|error| error.to_string())?;
    result.elapsed_ms = started.elapsed().as_millis() as u64;
    Ok(result)
}

async fn query_identity(
    host: &str,
    port: u16,
    sent: &mut bool,
    response: &mut Vec<u8>,
) -> Result<Status, (Status, io::Error)> {
    let mut stream = TcpStream::connect((host, port))
        .await
        .map_err(|error| (Status::ConnectFailed, error))?;
    stream
        .write_all(QUERY)
        .await
        .map_err(|error| (Status::SendFailed, error))?;
    *sent = true;

    // TCP may split the identity across packets. A line terminator completes the reply.
    let mut buffer = [0; 512];
    loop {
        let size = stream
            .read(&mut buffer)
            .await
            .map_err(|error| (Status::ReadFailed, error))?;
        if size == 0 {
            return Ok(if response.is_empty() {
                Status::Disconnected
            } else {
                Status::Incomplete
            });
        }
        let end = buffer[..size].iter().position(|&byte| byte == b'\n');
        let fragment = &buffer[..end.unwrap_or(size)];
        let remaining = MAX_REPLY - response.len();
        response.extend_from_slice(&fragment[..fragment.len().min(remaining)]);
        if fragment.len() > remaining {
            return Ok(Status::InvalidReply);
        }
        if end.is_some() {
            let valid = std::str::from_utf8(response).is_ok_and(|text| {
                !text.trim().is_empty()
                    && !text.trim_end_matches('\r').chars().any(char::is_control)
            });
            return Ok(if valid {
                Status::Success
            } else {
                Status::InvalidReply
            });
        }
    }
}

async fn probe_tcp(host: &str, port: u16) -> ProbeResult {
    let started = Instant::now();
    let mut sent = false;
    let mut response = Vec::new();
    let (status, detail) = if let Some(host) = tcp_host(host).filter(|_| port != 0) {
        match timeout(
            DEADLINE,
            query_identity(&host, port, &mut sent, &mut response),
        )
        .await
        {
            Ok(Ok(status)) => (status, None),
            Ok(Err((status, error))) => (status, Some(error.to_string())),
            Err(_) => (Status::Timeout, None),
        }
    } else {
        (Status::InvalidTarget, None)
    };
    ProbeResult {
        status,
        elapsed_ms: started.elapsed().as_millis() as u64,
        sent,
        response: String::from_utf8_lossy(&response)
            .trim_end_matches('\r')
            .to_string(),
        detail,
    }
}

async fn serve_fixture(
    listener: TcpListener,
    scenario: Scenario,
    identity: String,
) -> io::Result<()> {
    let (mut stream, _) = listener.accept().await?;
    let mut query = [0; QUERY.len()];
    stream.read_exact(&mut query).await?;
    if query != QUERY || matches!(scenario, Scenario::Disconnect) {
        return Ok(());
    }
    if matches!(scenario, Scenario::Timeout) {
        sleep(DEADLINE + Duration::from_secs(1)).await;
    } else if matches!(scenario, Scenario::Slow) {
        sleep(Duration::from_millis(450)).await;
    }
    let line = identity.lines().next().unwrap_or_default();
    let mut length = line.len().min(512);
    while !line.is_char_boundary(length) {
        length -= 1;
    }
    let response = &line.as_bytes()[..length];
    if matches!(scenario, Scenario::Truncated) {
        return stream.write_all(&response[..response.len().min(18)]).await;
    }
    // Split a valid frame so the same assembly path is tested as on a physical LAN.
    let split = response.len().min(8);
    stream.write_all(&response[..split]).await?;
    sleep(Duration::from_millis(20)).await;
    stream.write_all(&response[split..]).await?;
    stream.write_all(b"\r\n").await
}

#[tauri::command]
pub async fn probe_instrument(
    target: Target,
    serial_remote: Option<bool>,
    supply_remote: Option<bool>,
    ivi_logical_name: Option<String>,
    ivi_class: Option<String>,
    identity: Option<ProbeIdentity>,
    sessions: tauri::State<'_, InstrumentSessions>,
) -> Result<ProbeResult, String> {
    probe(
        target,
        &sessions,
        ProbeOptions {
            serial_remote: serial_remote.or(supply_remote).unwrap_or(false),
            ivi_logical_name,
            ivi_class,
            identity_query: identity.map(|identity| identity.query),
        },
    )
    .await
}

async fn probe(
    target: Target,
    sessions: &InstrumentSessions,
    options: ProbeOptions,
) -> Result<ProbeResult, String> {
    match target {
        Target::Live(target) => probe_live(sessions, target, options).await,
        Target::Fixture(FixtureTarget::Simulation { scenario, identity }) => {
            let listener = TcpListener::bind(("127.0.0.1", 0))
                .await
                .map_err(|err| err.to_string())?;
            let port = listener.local_addr().map_err(|err| err.to_string())?.port();
            let fixture = tokio::spawn(serve_fixture(listener, scenario, identity));
            let result = probe_tcp("127.0.0.1", port).await;
            fixture.abort();
            Ok(result)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn report_missing_pyusb_device_before_sending() {
        let status: Status = serde_json::from_str(r#""pyUsbNotFound""#).unwrap();
        assert_eq!(status, Status::PyUsbNotFound);
        let unreadable: Status = serde_json::from_str(r#""pyUsbSerialUnreadable""#).unwrap();
        assert_eq!(unreadable, Status::PyUsbSerialUnreadable);
        assert_eq!(
            serde_json::to_string(&status).unwrap(),
            r#""pyUsbNotFound""#
        );
    }

    #[test]
    fn probe_assembles_replies_and_distinguishes_local_failures() {
        tauri::async_runtime::block_on(async {
            let sessions = InstrumentSessions::default();
            for (scenario, expected) in [
                (Scenario::Normal, Status::Success),
                (Scenario::Slow, Status::Success),
                (Scenario::Timeout, Status::Timeout),
                (Scenario::Disconnect, Status::Disconnected),
                (Scenario::Truncated, Status::Incomplete),
            ] {
                let identity = "Zeloc,DMM,SIM,1.0".to_string();
                let result = probe(
                    Target::Fixture(FixtureTarget::Simulation {
                        scenario,
                        identity: identity.clone(),
                    }),
                    &sessions,
                    ProbeOptions::default(),
                )
                .await
                .unwrap();
                assert_eq!(result.status, expected);
                assert!(result.sent);
                if expected == Status::Success {
                    assert_eq!(result.response, identity);
                }
                if expected == Status::Incomplete {
                    assert!(!result.response.is_empty());
                }
            }
        });
    }
}
