use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tauri::State;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

use crate::profiles::mark_profile_connected;

#[derive(Default)]
pub struct VncManager {
    bridges: Arc<RwLock<HashMap<String, oneshot::Sender<()>>>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VncBridgeInfo {
    pub bridge_id: String,
    pub ws_url: String,
    pub host: String,
    pub port: u16,
}

pub(crate) async fn spawn_vnc_bridge(
    bridges: Arc<RwLock<HashMap<String, oneshot::Sender<()>>>>,
    host: String,
    port: u16,
) -> Result<VncBridgeInfo, String> {
    let host = host.trim().to_string();
    if host.is_empty() {
        return Err("Host address is required.".to_string());
    }
    if port == 0 {
        return Err("Port must be between 1 and 65535.".to_string());
    }

    let tcp = tokio::time::timeout(
        Duration::from_secs(10),
        TcpStream::connect((host.as_str(), port)),
    )
    .await
    .map_err(|_| format!("VNC connection to {host}:{port} timed out after 10 seconds."))?
    .map_err(|err| format!("Failed connecting to VNC server {host}:{port}: {err}"))?;

    let _ = tcp.set_nodelay(true);

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|err| format!("Failed creating local VNC bridge: {err}"))?;
    let local_addr = listener
        .local_addr()
        .map_err(|err| format!("Failed reading local VNC bridge address: {err}"))?;

    let bridge_id = Uuid::new_v4().to_string();
    let token = Uuid::new_v4().to_string();
    let ws_url = format!("ws://127.0.0.1:{}/?token={token}", local_addr.port());

    let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
    {
        let mut guard = bridges
            .write()
            .map_err(|_| "VNC bridge registry lock poisoned.".to_string())?;
        guard.insert(bridge_id.clone(), shutdown_tx);
    }

    let bridges_ref = Arc::clone(&bridges);
    let bid_clone = bridge_id.clone();
    tokio::spawn(async move {
        let accepted = tokio::select! {
            _ = &mut shutdown_rx => None,
            res = tokio::time::timeout(Duration::from_secs(15), listener.accept()) => {
                match res {
                    Ok(Ok((stream, _))) => Some(stream),
                    _ => None,
                }
            }
        };

        if let Some(ws_tcp) = accepted {
            let _ = ws_tcp.set_nodelay(true);
            let expected_query = format!("token={token}");
            let ws_result = tokio_tungstenite::accept_hdr_async(
                ws_tcp,
                move |req: &Request, response: Response| -> Result<Response, ErrorResponse> {
                    let query = req.uri().query().unwrap_or("");
                    if query == expected_query {
                        Ok(response)
                    } else {
                        let mut err_res = ErrorResponse::new(Some("Unauthorized VNC bridge token".into()));
                        *err_res.status_mut() = StatusCode::FORBIDDEN;
                        Err(err_res)
                    }
                },
            )
            .await;

            if let Ok(ws_stream) = ws_result {
                let (mut ws_write, mut ws_read) = ws_stream.split();
                let (mut tcp_read, mut tcp_write) = tcp.into_split();
                let mut tcp_buf = vec![0u8; 32 * 1024];

                loop {
                    tokio::select! {
                        _ = &mut shutdown_rx => {
                            let _ = ws_write.close().await;
                            break;
                        }
                        read_res = tcp_read.read(&mut tcp_buf) => {
                            match read_res {
                                Ok(0) | Err(_) => {
                                    let _ = ws_write.close().await;
                                    break;
                                }
                                Ok(n) => {
                                    if ws_write.send(Message::Binary(tcp_buf[..n].to_vec().into())).await.is_err() {
                                        break;
                                    }
                                }
                            }
                        }
                        ws_msg = ws_read.next() => {
                            match ws_msg {
                                Some(Ok(Message::Binary(data))) => {
                                    if tcp_write.write_all(&data).await.is_err() {
                                        break;
                                    }
                                }
                                Some(Ok(Message::Ping(payload))) => {
                                    let _ = ws_write.send(Message::Pong(payload)).await;
                                }
                                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => {
                                    break;
                                }
                                _ => {}
                            }
                        }
                    }
                }
            }
        }

        if let Ok(mut guard) = bridges_ref.write() {
            guard.remove(&bid_clone);
        }
    });

    Ok(VncBridgeInfo {
        bridge_id,
        ws_url,
        host,
        port,
    })
}

#[tauri::command]
pub async fn open_vnc_bridge(
    manager: State<'_, VncManager>,
    host: String,
    port: u16,
    profile_id: Option<String>,
) -> Result<VncBridgeInfo, String> {
    let info = spawn_vnc_bridge(Arc::clone(&manager.bridges), host, port).await?;
    if let Some(pid) = profile_id.as_deref() {
        mark_profile_connected(pid);
    }
    Ok(info)
}

#[tauri::command]
pub fn close_vnc_bridge(
    manager: State<'_, VncManager>,
    bridge_id: String,
) -> Result<(), String> {
    let removed = manager
        .bridges
        .write()
        .map_err(|_| "VNC bridge registry lock poisoned.".to_string())?
        .remove(&bridge_id);
    if let Some(tx) = removed {
        let _ = tx.send(());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn vnc_bridge_forwards_binary_rfb_frames() {
        let mock_vnc = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let vnc_port = mock_vnc.local_addr().unwrap().port();

        tokio::spawn(async move {
            let (mut sock, _) = mock_vnc.accept().await.unwrap();
            sock.write_all(b"RFB 003.008\n").await.unwrap();
            let mut buf = [0u8; 32];
            let n = sock.read(&mut buf).await.unwrap();
            sock.write_all(&buf[..n]).await.unwrap();
        });

        let bridges = Arc::new(RwLock::new(HashMap::new()));
        let info = spawn_vnc_bridge(Arc::clone(&bridges), "127.0.0.1".to_string(), vnc_port)
            .await
            .unwrap();

        let (mut ws, _) = tokio_tungstenite::connect_async(&info.ws_url)
            .await
            .unwrap();

        let first = ws.next().await.unwrap().unwrap();
        assert_eq!(first, Message::Binary(b"RFB 003.008\n".to_vec().into()));

        ws.send(Message::Binary(b"RFB 003.008\n".to_vec().into()))
            .await
            .unwrap();
        let echoed = ws.next().await.unwrap().unwrap();
        assert_eq!(echoed, Message::Binary(b"RFB 003.008\n".to_vec().into()));
    }
}
