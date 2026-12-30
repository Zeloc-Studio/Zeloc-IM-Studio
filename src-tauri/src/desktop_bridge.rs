//! 桌面用户开启后可用。仅转交当前授权期间的请求，仪器和工作区由应用处理。
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::future::{poll_fn, Future};
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::Poll;
use std::time::{Duration, Instant};
use tauri::async_runtime::JoinHandle;
use tauri::Manager;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader, ReadBuf};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::task::JoinSet;
use tokio::time::timeout;

#[cfg(windows)]
mod local_pipe;
#[cfg(windows)]
pub use local_pipe::local_pipe_id;

#[cfg(not(windows))]
pub fn local_pipe_id() -> Result<String, &'static str> {
    Err("local_bridge_unavailable")
}

const REQUEST_LIMIT: usize = 512 * 1024;
const RESPONSE_LIMIT: usize = 2 * 1024 * 1024;
const SESSION_LIMIT: Duration = Duration::from_secs(24 * 60 * 60);
const WAIT: Duration = Duration::from_secs(60);
const IO_LIMIT: Duration = Duration::from_secs(5);
const CAPACITY: usize = 8;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    key: String,
    request: Value,
}

#[derive(Serialize)]
pub struct Request {
    id: String,
    request: Value,
}

struct Pending {
    id: String,
    request: Option<Value>,
    deadline: Instant,
    reply: oneshot::Sender<Value>,
}

#[derive(Default)]
struct Queue {
    pending: VecDeque<Pending>,
    serial: u64,
}

impl Queue {
    fn prune(&mut self) {
        self.pending
            .retain(|p| !p.reply.is_closed() && p.deadline > Instant::now());
    }

    fn push(
        &mut self,
        generation: u64,
        request: Value,
    ) -> Result<oneshot::Receiver<Value>, &'static str> {
        self.prune();
        if self.pending.len() >= CAPACITY {
            return Err("busy");
        }
        let (reply, rx) = oneshot::channel();
        self.serial += 1;
        self.pending.push_back(Pending {
            id: format!("{}-{}", generation, self.serial),
            request: Some(request),
            deadline: Instant::now() + WAIT,
            reply,
        });
        Ok(rx)
    }

    fn take(&mut self) -> Option<Request> {
        self.prune();
        self.pending.iter_mut().find_map(|p| {
            p.request.take().map(|request| Request {
                id: p.id.clone(),
                request,
            })
        })
    }

    fn reply(&mut self, id: &str, response: Value) -> Result<(), &'static str> {
        self.prune();
        let pos = self
            .pending
            .iter()
            .position(|p| p.id == id && p.request.is_none())
            .ok_or("request_expired")?;
        let pending = self.pending.remove(pos).ok_or("request_expired")?;
        pending.reply.send(response).map_err(|_| "request_expired")
    }
}

type Shared = Arc<Mutex<Queue>>;

fn lock<T>(state: &Mutex<T>) -> Result<MutexGuard<'_, T>, &'static str> {
    state.lock().map_err(|_| "bridge_unavailable")
}

// 按服务端监听类型选择认证方式，不能由客户端在报文中指定或降级。
enum Access<'a> {
    Tcp(&'a str),
    #[cfg(windows)]
    UserPipe,
}

// 每条连接只接受一个换行结尾的 JSON 请求。先限制字节数，再交给 JSON 解析器。
async fn receive(
    stream: &mut (impl AsyncRead + Unpin),
    access: Access<'_>,
) -> Result<Value, &'static str> {
    let mut bytes = vec![];
    let mut reader = BufReader::new(stream.take((REQUEST_LIMIT + 1) as u64));
    reader
        .read_until(b'\n', &mut bytes)
        .await
        .map_err(|_| "read_failed")?;
    if bytes.len() > REQUEST_LIMIT {
        return Err("request_too_large");
    }
    if bytes.last() != Some(&b'\n') || !reader.buffer().is_empty() {
        return Err("invalid_request");
    }
    let request = match access {
        Access::Tcp(key) => {
            let envelope: Envelope =
                serde_json::from_slice(&bytes).map_err(|_| "invalid_request")?;
            if envelope.key != key {
                return Err("session_invalid");
            }
            envelope.request
        }
        #[cfg(windows)]
        Access::UserPipe => serde_json::from_slice(&bytes).map_err(|_| "invalid_request")?,
    };
    match request.get("type").and_then(Value::as_str) {
        Some(
            "inspect" | "status" | "stop" | "propose" | "driver" | "plugin" | "pluginTool"
            | "pluginManage" | "navigate" | "workspace" | "experiment" | "connection" | "adapt"
            | "report" | "catalog",
        ) => Ok(request),
        _ => Err("unsupported_action"),
    }
}

async fn exchange(
    stream: &mut (impl AsyncRead + Unpin),
    generation: u64,
    access: Access<'_>,
    queue: &Shared,
) -> Result<Value, &'static str> {
    let request = timeout(IO_LIMIT, receive(stream, access))
        .await
        .map_err(|_| "read_timeout")??;
    let mut rx = lock(queue)?.push(generation, request)?;
    // TCP 与管道共享挂断检测。请求只入队一次，断开时丢弃未交付的请求，不重放写入。
    timeout(
        WAIT,
        poll_fn(|cx| {
            if Pin::new(&mut *stream)
                .poll_read(cx, &mut ReadBuf::new(&mut [0]))
                .is_ready()
            {
                return Poll::Ready(Err("connection_closed"));
            }
            Pin::new(&mut rx)
                .poll(cx)
                .map(|reply| reply.map_err(|_| "session_closed"))
        }),
    )
    .await
    .map_err(|_| "request_timeout")?
}

fn encode_reply(response: Value) -> Vec<u8> {
    let mut bytes = if response.get("ok").is_some_and(Value::is_boolean) {
        serde_json::to_vec(&response).unwrap_or_default()
    } else {
        vec![]
    };
    if bytes.is_empty() {
        bytes = br#"{"ok":false,"error":"invalid_response"}"#.to_vec();
    } else if bytes.len() >= RESPONSE_LIMIT {
        bytes = br#"{"ok":false,"error":"response_too_large"}"#.to_vec();
    }
    bytes.push(b'\n');
    bytes
}

async fn serve(listener: TcpListener, generation: u64, key: String, queue: Shared) {
    let mut clients = JoinSet::new();
    loop {
        // 中止监听任务时 JoinSet 一并取消所有旧会话连接。
        while clients.try_join_next().is_some() {}
        if clients.len() >= CAPACITY {
            clients.join_next().await;
            continue;
        }
        let Ok((mut client, peer)) = listener.accept().await else {
            break;
        };
        if !peer.ip().is_loopback() {
            continue;
        }
        let key = key.clone();
        let queue = queue.clone();
        clients.spawn(async move {
            let response = exchange(&mut client, generation, Access::Tcp(&key), &queue)
                .await
                .unwrap_or_else(|error| json!({"ok":false, "error":error}));
            let _ = timeout(IO_LIMIT, client.write_all(&encode_reply(response))).await;
        });
    }
}

struct Session {
    deadline: Instant,
    queue: Shared,
    server: JoinHandle<()>,
    local_server: Option<JoinHandle<()>>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.server.abort();
        if let Some(server) = self.local_server.as_ref() {
            server.abort();
        }
    }
}

#[derive(Default)]
struct Host {
    generation: u64,
    current: Option<Session>,
}

impl Host {
    fn active(&mut self) -> Result<&Session, &'static str> {
        // 到期时即使异步监听尚未退出，旧队列也不能继续向界面交付请求或回传结果。
        if self
            .current
            .as_ref()
            .is_some_and(|s| Instant::now() >= s.deadline)
        {
            self.current = None;
            return Err("session_expired");
        }
        if self
            .current
            .as_ref()
            .and_then(|s| s.local_server.as_ref())
            .is_some_and(|s| s.inner().is_finished())
        {
            self.current = None;
            return Err("local_bridge_unavailable");
        }
        self.current.as_ref().ok_or("session_closed")
    }
}

#[derive(Default)]
pub struct DesktopBridge(Mutex<Host>);

impl DesktopBridge {
    pub fn close(&self) {
        if let Ok(mut host) = self.0.lock() {
            host.generation += 1;
            host.current = None;
        }
    }

    #[cfg(test)]
    async fn open(&self, key: String) -> Result<u16, &'static str> {
        self.open_for(key, SESSION_LIMIT, false).await
    }

    async fn open_for(
        &self,
        key: String,
        lifetime: Duration,
        local: bool,
    ) -> Result<u16, &'static str> {
        // 先撤销原会话。重开失败也不能继续使用旧连接串。
        let generation = {
            let mut host = lock(&self.0)?;
            host.current = None;
            host.generation += 1;
            host.generation
        };
        if key.len() != 64 || !key.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err("invalid_key");
        }
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|_| "bind_failed")?;
        let port = listener.local_addr().map_err(|_| "bind_failed")?.port();
        let queue = Shared::default();
        #[cfg(windows)]
        let pipe = if local {
            Some(local_pipe::Listener::bind().await?)
        } else {
            None
        };
        #[cfg(not(windows))]
        if local {
            return Err("local_bridge_unavailable");
        }
        let mut host = lock(&self.0)?;
        // 绑定端口期间若已关闭或重开，不让迟到的旧请求恢复授权。
        if host.generation != generation {
            return Err("session_closed");
        }
        let deadline = Instant::now() + lifetime;
        #[cfg(windows)]
        let local_server = pipe.map(|listener| {
            let pipe_queue = queue.clone();
            tauri::async_runtime::spawn(async move {
                let _ = tokio::time::timeout_at(
                    deadline.into(),
                    listener.serve(generation, pipe_queue),
                )
                .await;
            })
        });
        #[cfg(not(windows))]
        let local_server = None;
        let work = serve(listener, generation, key, queue.clone());
        let server = tauri::async_runtime::spawn(async move {
            // 独立于 WebView 轮询。即使没有任何请求，到期也会释放监听端口并取消旧连接。
            let _ = tokio::time::timeout_at(deadline.into(), work).await;
        });
        host.current = Some(Session {
            deadline,
            queue,
            server,
            local_server,
        });
        Ok(port)
    }

    fn next(&self) -> Result<Option<Request>, &'static str> {
        let mut host = lock(&self.0)?;
        let current = host.active()?;
        let job = lock(&current.queue)?.take();
        Ok(job)
    }

    fn reply(&self, id: &str, response: Value) -> Result<(), &'static str> {
        let mut host = lock(&self.0)?;
        let current = host.active()?;
        let result = lock(&current.queue)?.reply(id, response);
        result
    }
}

// 每次从当前客户端的资源目录定位，不依赖工作目录或上一版安装位置。
fn bundled_script(resources: &std::path::Path) -> Result<std::path::PathBuf, &'static str> {
    let script = resources.join("AI").join("zeloc-desktop.mjs");
    if script.is_absolute() && script.is_file() {
        Ok(script)
    } else {
        Err("desktop_tools_missing")
    }
}

#[tauri::command]
pub fn desktop_tools_path(app: tauri::AppHandle) -> Result<std::path::PathBuf, &'static str> {
    let resources = app
        .path()
        .resource_dir()
        .map_err(|_| "desktop_tools_missing")?;
    bundled_script(&resources)
}

#[tauri::command]
pub async fn open_desktop_bridge(
    bridge: tauri::State<'_, DesktopBridge>,
    key: String,
    local: Option<bool>,
) -> Result<u16, &'static str> {
    bridge
        .open_for(key, SESSION_LIMIT, local.unwrap_or(false))
        .await
}

#[tauri::command]
pub fn close_desktop_bridge(bridge: tauri::State<'_, DesktopBridge>) {
    bridge.close();
}

#[tauri::command]
pub fn next_desktop_request(
    bridge: tauri::State<'_, DesktopBridge>,
) -> Result<Option<Request>, &'static str> {
    bridge.next()
}

#[tauri::command]
pub fn reply_desktop_request(
    bridge: tauri::State<'_, DesktopBridge>,
    id: String,
    response: Value,
) -> Result<(), &'static str> {
    bridge.reply(&id, response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpStream;

    fn fixture() -> Value {
        json!({"type":"inspect","deviceId":"fixture"})
    }

    #[test]
    fn session_queue_is_bounded_expires_and_does_not_reuse_a_reply() {
        let mut queue = Queue::default();
        let mut clients: Vec<_> = (0..CAPACITY)
            .map(|_| queue.push(1, fixture()).unwrap())
            .collect();
        assert!(matches!(queue.push(1, fixture()), Err("busy")));
        assert!(queue.reply("1-1", json!(true)).is_err());
        queue.pending[0].deadline = Instant::now();
        drop(clients.remove(1));
        let req = queue.take().unwrap();
        assert_eq!(req.id, "1-3");
        assert!(queue.reply("2-3", json!(true)).is_err());
        queue.reply(&req.id, json!(true)).unwrap();
        assert_eq!(clients[1].try_recv().unwrap(), json!(true));
        assert!(queue.reply(&req.id, json!(true)).is_err());
        assert!(queue.push(2, fixture()).is_ok());
    }

    async fn send(port: u16, key: &str, request: Value) -> TcpStream {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let data = format!("{}\n", json!({"key":key,"request":request}));
        stream.write_all(data.as_bytes()).await.unwrap();
        stream
    }
    async fn read(stream: TcpStream) -> Value {
        let mut bytes = vec![];
        let mut reader = BufReader::new(stream);
        timeout(Duration::from_secs(2), reader.read_until(b'\n', &mut bytes))
            .await
            .unwrap()
            .unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }
    async fn next(bridge: &DesktopBridge) -> Request {
        timeout(Duration::from_secs(3), async {
            loop {
                if let Some(job) = bridge.next().unwrap() {
                    return job;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap()
    }

    #[test]
    fn loopback_uses_one_session_and_distinct_reply_ids() {
        tauri::async_runtime::block_on(async {
            let state = DesktopBridge::default();
            let key = "a".repeat(64);
            let port = state.open(key.clone()).await.unwrap();
            let wrong = send(port, "invalid", fixture()).await;
            assert_eq!(read(wrong).await["error"], "session_invalid");
            let bad = send(port, &key, json!({"type":"unsupported"})).await;
            assert_eq!(read(bad).await["error"], "unsupported_action");
            let mut abandoned = send(port, &key, fixture()).await;
            let first = next(&state).await;
            assert_eq!(first.request, fixture());
            let second_port = state.open("b".repeat(64)).await.unwrap();
            let eof = timeout(Duration::from_secs(2), abandoned.read(&mut [0]))
                .await
                .unwrap();
            assert!(eof.is_err() || eof.unwrap() == 0);
            let client = send(second_port, &"b".repeat(64), fixture()).await;
            let second = next(&state).await;
            assert_ne!(first.id, second.id);
            assert!(state.reply(&first.id, json!({"ok":true})).is_err());
            state
                .reply(&second.id, json!({"ok":true,"device":"万用表"}))
                .unwrap();
            assert_eq!(read(client).await["device"], "万用表");
            state.close();
            assert!(state.next().is_err());
        });
    }

    #[test]
    fn desktop_session_expires_with_pending_clients_and_without_ui_polling() {
        assert_eq!(SESSION_LIMIT, Duration::from_secs(86_400));
        tauri::async_runtime::block_on(async {
            let state = DesktopBridge::default();
            let key = "e".repeat(64);
            let port = state
                .open_for(key.clone(), Duration::from_millis(500), false)
                .await
                .unwrap();
            let mut client = send(port, &key, fixture()).await;
            let issued = next(&state).await;
            let mut waiting = send(port, &key, fixture()).await;
            // 不再轮询，等待宿主主动关闭已交付和未交付的请求。
            for stream in [&mut client, &mut waiting] {
                let eof = timeout(Duration::from_secs(3), stream.read(&mut [0]))
                    .await
                    .unwrap();
                assert!(eof.is_err() || eof.unwrap() == 0);
            }
            assert_eq!(
                state.reply(&issued.id, json!({"ok":true})),
                Err("session_expired")
            );
            assert!(matches!(state.next(), Err("session_closed")));
            let new_port = state.open("f".repeat(64)).await.unwrap();
            let stale = send(new_port, &key, fixture()).await;
            assert_eq!(read(stale).await["error"], "session_invalid");
            assert!(state.next().unwrap().is_none());
            state.close();
        });
    }

    #[test]
    fn desktop_expired_queue_cannot_deliver_requests() {
        tauri::async_runtime::block_on(async {
            let state = DesktopBridge::default();
            state.open("a".repeat(64)).await.unwrap();
            let rx = {
                let mut host = state.0.lock().unwrap();
                let generation = host.generation;
                let session = host.current.as_mut().unwrap();
                let pending = session
                    .queue
                    .lock()
                    .unwrap()
                    .push(generation, fixture())
                    .unwrap();
                session.deadline = Instant::now();
                pending
            };
            assert!(matches!(state.next(), Err("session_expired")));
            assert!(timeout(Duration::from_secs(2), rx).await.unwrap().is_err());
        });
    }

    #[test]
    fn desktop_extension_requests_require_an_active_session() {
        tauri::async_runtime::block_on(async {
            let state = DesktopBridge::default();
            let key = "d".repeat(64);
            let port = state.open(key.clone()).await.unwrap();
            for kind in [
                "pluginTool",
                "pluginManage",
                "navigate",
                "workspace",
                "experiment",
                "connection",
                "adapt",
                "report",
                "catalog",
            ] {
                let request = json!({"type":kind});
                let refused = send(port, "invalid", request.clone()).await;
                assert_eq!(read(refused).await["error"], "session_invalid");
                let client = send(port, &key, request.clone()).await;
                let job = next(&state).await;
                assert_eq!(job.request, request);
                state.reply(&job.id, json!({"ok":true})).unwrap();
                assert_eq!(read(client).await["ok"], true);
            }
            state.close();
        });
    }

    #[test]
    fn standalone_cli_receives_actual_host_reply() {
        tauri::async_runtime::block_on(async {
            let bridge = DesktopBridge::default();
            let key = "c".repeat(64);
            let port = bridge.open(key.clone()).await.unwrap();
            // Tauri 按 OUT_DIR 所在的构建配置复制资源，测试程序位置因工具链而异。
            let resources = std::path::Path::new(env!("OUT_DIR"))
                .ancestors()
                .find(|dir| dir.ends_with("build"))
                .and_then(std::path::Path::parent)
                .unwrap();
            let entry = bundled_script(resources).unwrap();
            assert!(resources.join("AI/zeloc-desktop/SKILL.md").is_file());
            assert!(bundled_script(&resources.join("AI")).is_err());
            // 直接启动随包 CLI，确保新命令不仅能被前端解析，也能通过桌面桥。
            for (kind, args) in [
                ("inspect", json!({"deviceId":"fixture"})),
                ("experiment", json!({"action":"plan","template":"iv"})),
                (
                    "connection",
                    json!({"action":"connect","deviceId":"fixture","revision":"r"}),
                ),
                ("adapt", json!({"action":"diagnose","deviceId":"fixture"})),
                ("catalog", json!({"action":"models"})),
                ("report", json!({"recordId":"run:1:2","format":"html"})),
            ] {
                let entry = entry.clone();
                let session = format!("{port}:{key}");
                let payload = args.to_string();
                let cli = tauri::async_runtime::spawn_blocking(move || {
                    std::process::Command::new("node")
                        .env("ZELOC_DESKTOP", session)
                        .arg(entry)
                        .arg(kind)
                        .arg(payload)
                        .output()
                        .unwrap()
                });
                let job = next(&bridge).await;
                let mut expected = args;
                expected["type"] = json!(kind);
                assert_eq!(job.request, expected);
                let reply = json!({"ok":true,"model":"模拟档案"});
                bridge.reply(&job.id, reply.clone()).unwrap();
                let output = cli.await.unwrap();
                assert!(output.status.success());
                assert_eq!(
                    serde_json::from_slice::<Value>(&output.stdout).unwrap(),
                    reply
                );
            }
            bridge.close();
        });
    }

    #[test]
    fn output_limit_returns_short_diagnostic() {
        let result = encode_reply(json!({"ok":true,"data":"x".repeat(RESPONSE_LIMIT)}));
        assert_eq!(
            serde_json::from_slice::<Value>(&result).unwrap()["error"],
            "response_too_large"
        );
        assert!(result.len() < 128);
    }

    #[cfg(windows)]
    #[test]
    fn local_access_is_opt_in_bounded_and_reusable_after_revocation() {
        use tokio::net::windows::named_pipe::ClientOptions;
        tauri::async_runtime::block_on(async {
            let id = local_pipe_id().unwrap();
            assert_eq!(id.len(), 64);
            assert_eq!(id, local_pipe_id().unwrap());
            let pipe = format!(r"\\.\pipe\zeloc-im-{id}");
            let connect = || ClientOptions::new().open(&pipe);
            let state = DesktopBridge::default();
            state.open("a".repeat(64)).await.unwrap();
            assert!(connect().is_err());
            let port = state
                .open_for("b".repeat(64), SESSION_LIMIT, true)
                .await
                .unwrap();
            let other = DesktopBridge::default();
            assert_eq!(
                other.open_for("c".repeat(64), SESSION_LIMIT, true).await,
                Err("local_bridge_busy")
            );

            // 本地开关不会放宽 TCP 的验证要求。管道也只能调用已有白名单中的动作。
            let mut client = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            client.write_all(b"{\"type\":\"inspect\"}\n").await.unwrap();
            assert_eq!(read(client).await["error"], "invalid_request");
            drop(connect().unwrap());
            tokio::time::sleep(Duration::from_millis(50)).await;
            let mut bad = connect().unwrap();
            bad.write_all(b"{\"type\":\"unknown\"}\n").await.unwrap();
            let mut line = String::new();
            timeout(IO_LIMIT, BufReader::new(bad).read_line(&mut line))
                .await
                .unwrap()
                .unwrap();
            assert_eq!(
                serde_json::from_str::<Value>(&line).unwrap()["error"],
                "unsupported_action"
            );

            // 在同一份配置下，分别验证 CLI、MCP 自检、撤销和重开。
            let resources = std::path::Path::new(env!("OUT_DIR"))
                .ancestors()
                .find(|dir| dir.ends_with("build"))
                .and_then(std::path::Path::parent)
                .unwrap();
            let entry = bundled_script(resources).unwrap();
            let run = |mode: &'static str| {
                let entry = entry.clone();
                let id = id.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    std::process::Command::new("node")
                        .env_remove("ZELOC_DESKTOP")
                        .arg(entry)
                        .args(["--local", &id, mode])
                        .output()
                        .unwrap()
                })
            };
            let cli = run("inspect");
            let job = next(&state).await;
            assert_eq!(job.request, json!({"type":"inspect"}));
            // 超过一个管道缓冲区的多字节应答必须完整送达。
            let reply = json!({"ok":true,"simulation":true,"profiles":[{"id":"fixture","name":"仪器".repeat(32768)}]});
            state.reply(&job.id, reply.clone()).unwrap();
            let cli = cli.await.unwrap();
            assert!(cli.status.success());
            assert_eq!(serde_json::from_slice::<Value>(&cli.stdout).unwrap(), reply);

            let mut pending = connect().unwrap();
            pending
                .write_all(b"{\"type\":\"inspect\"}\n")
                .await
                .unwrap();
            let old = next(&state).await;
            state.close();
            let eof = timeout(Duration::from_secs(2), pending.read(&mut [0]))
                .await
                .unwrap();
            assert!(eof.is_err() || eof.unwrap() == 0);
            drop(pending);
            assert!(!run("inspect").await.unwrap().status.success());
            state
                .open_for("d".repeat(64), SESSION_LIMIT, true)
                .await
                .unwrap();
            let check = run("selftest");
            let new = next(&state).await;
            assert_ne!(old.id, new.id);
            assert!(state.reply(&old.id, reply.clone()).is_err());
            state.reply(&new.id, reply).unwrap();
            let check = check.await.unwrap();
            assert!(check.status.success());
            let result: Value = serde_json::from_slice(&check.stdout).unwrap();
            assert_eq!(result["ok"], true);
            assert!(result["tools"].as_u64().unwrap() > 0);
            assert!(result.get("profiles").is_none());

            state
                .open_for("e".repeat(64), Duration::from_millis(250), true)
                .await
                .unwrap();
            let mut stale = connect().unwrap();
            let eof = timeout(Duration::from_secs(2), stale.read(&mut [0]))
                .await
                .unwrap();
            assert!(eof.is_err() || eof.unwrap() == 0);
            assert!(connect().is_err());
            assert!(matches!(state.next(), Err("session_expired")));
        });
    }
}
