"""Pure Python asyncio HTTP + RFC-6455 WebSocket server for Doodle Doodle!"""

import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import socket
import struct
import urllib.parse
import uuid
from typing import Any

from .db import Database
from .game import GameManager

WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB_DIR = os.path.join(BASE_DIR, "web")

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


def get_lan_ip() -> str:
    """Best-effort detection of LAN IP so friends on local Wi-Fi can join."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.2)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        try:
            return socket.gethostbyname(socket.gethostname())
        except Exception:
            return "127.0.0.1"


class WebSocketClient:
    def __init__(self, conn_id: str, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.conn_id = conn_id
        self.reader = reader
        self.writer = writer
        self.write_lock = asyncio.Lock()
        self.closed = False

    async def send_frame(self, opcode: int, data: bytes) -> None:
        if self.closed:
            return
        async with self.write_lock:
            if self.closed:
                return
            header = bytearray()
            header.append(0x80 | (opcode & 0x0F))
            length = len(data)
            if length < 126:
                header.append(length)
            elif length < 65536:
                header.append(126)
                header.extend(struct.pack("!H", length))
            else:
                header.append(127)
                header.extend(struct.pack("!Q", length))
            try:
                self.writer.write(bytes(header) + data)
                await self.writer.drain()
            except Exception:
                self.closed = True

    async def send_json(self, payload: dict[str, Any]) -> None:
        if payload.get("type") == "noop":
            return
        raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        await self.send_frame(0x1, raw)

    async def close(self) -> None:
        if self.closed:
            return
        try:
            await self.send_frame(0x8, b"")
        except Exception:
            pass
        self.closed = True
        try:
            self.writer.close()
            await self.writer.wait_closed()
        except Exception:
            pass


class DoodleServer:
    def __init__(self, host: str = "0.0.0.0", port: int = 8765, db_path: str | None = None) -> None:
        self.host = host
        self.port = port
        self.db = Database(db_path) if db_path else Database()
        self.game = GameManager(self.db)
        self.clients: dict[str, WebSocketClient] = {}
        self.server: asyncio.AbstractServer | None = None
        self.lan_ip = get_lan_ip()

    async def start(self) -> None:
        self.server = await asyncio.start_server(self._handle_connection, self.host, self.port)
        sockets = self.server.sockets or []
        if sockets:
            self.port = sockets[0].getsockname()[1]

    async def stop(self) -> None:
        for client in list(self.clients.values()):
            await client.close()
        self.clients.clear()
        for room in list(self.game.rooms.values()):
            if room.timer_task and not room.timer_task.done():
                room.timer_task.cancel()
        if self.server:
            self.server.close()
            await self.server.wait_closed()

    async def _send_to_client(self, conn_id: str, payload: dict[str, Any]) -> None:
        client = self.clients.get(conn_id)
        if client:
            await client.send_json(payload)

    async def _handle_connection(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            raw_head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=10.0)
        except Exception:
            writer.close()
            return

        lines = raw_head.decode("iso-8859-1", errors="replace").split("\r\n")
        if not lines or " " not in lines[0]:
            writer.close()
            return

        parts = lines[0].split(" ", 2)
        method = parts[0].upper()
        target = parts[1] if len(parts) > 1 else "/"

        headers: dict[str, str] = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        parsed = urllib.parse.urlparse(target)
        path = parsed.path

        if headers.get("upgrade", "").lower() == "websocket" and path == "/ws":
            await self._handle_websocket(reader, writer, headers)
            return

        await self._handle_http(method, path, parsed.query, headers, writer)

    async def _handle_http(
        self,
        method: str,
        path: str,
        query: str,
        headers: dict[str, str],
        writer: asyncio.StreamWriter,
    ) -> None:
        try:
            if method not in ("GET", "HEAD"):
                await self._write_http_response(writer, 405, b"Method Not Allowed", "text/plain")
                return

            if path == "/api/health":
                body = json.dumps({"ok": True, "rooms": len(self.game.rooms)}).encode("utf-8")
                await self._write_http_response(writer, 200, body, "application/json")
                return

            if path == "/api/server-info":
                host_hdr = headers.get("host", f"localhost:{self.port}")
                body = json.dumps(
                    {
                        "lan_ip": self.lan_ip,
                        "port": self.port,
                        "host": host_hdr,
                    }
                ).encode("utf-8")
                await self._write_http_response(writer, 200, body, "application/json")
                return

            if path.startswith("/api/rooms/"):
                code = path.split("/api/rooms/", 1)[1].strip("/").upper()
                room = self.game.rooms.get(code)
                if not room:
                    body = json.dumps({"exists": False}).encode("utf-8")
                    await self._write_http_response(writer, 404, body, "application/json")
                else:
                    connected_count = sum(1 for p in room.players.values() if p.is_connected)
                    body = json.dumps(
                        {
                            "exists": True,
                            "code": room.code,
                            "status": room.status,
                            "player_count": connected_count,
                            "max_players": room.settings["max_players"],
                        }
                    ).encode("utf-8")
                    await self._write_http_response(writer, 200, body, "application/json")
                return

            # Static files
            rel = "index.html" if path == "/" else path.lstrip("/")
            safe_path = os.path.normpath(os.path.join(WEB_DIR, rel))
            if not safe_path.startswith(os.path.abspath(WEB_DIR)) or not os.path.isfile(safe_path):
                # SPA fallback for /?room=...
                safe_path = os.path.join(WEB_DIR, "index.html")
                if not os.path.isfile(safe_path):
                    await self._write_http_response(writer, 404, b"Not Found", "text/plain")
                    return

            mime, _ = mimetypes.guess_type(safe_path)
            content_type = mime or "application/octet-stream"
            with open(safe_path, "rb") as f:
                data = f.read()
            await self._write_http_response(writer, 200, data if method == "GET" else b"", content_type, len(data))
        finally:
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:
                pass

    async def _write_http_response(
        self,
        writer: asyncio.StreamWriter,
        status_code: int,
        body: bytes,
        content_type: str,
        content_length: int | None = None,
    ) -> None:
        reasons = {200: "OK", 404: "Not Found", 405: "Method Not Allowed", 400: "Bad Request"}
        reason = reasons.get(status_code, "OK")
        clen = content_length if content_length is not None else len(body)
        resp_headers = (
            f"HTTP/1.1 {status_code} {reason}\r\n"
            f"Content-Type: {content_type}; charset=utf-8\r\n"
            f"Content-Length: {clen}\r\n"
            f"Cache-Control: no-cache\r\n"
            f"Connection: close\r\n\r\n"
        ).encode("iso-8859-1")
        writer.write(resp_headers + body)
        await writer.drain()

    async def _handle_websocket(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
        headers: dict[str, str],
    ) -> None:
        key = headers.get("sec-websocket-key")
        if not key:
            writer.close()
            return
        accept = base64.b64encode(hashlib.sha1((key + WS_MAGIC).encode("ascii")).digest()).decode("ascii")
        handshake = (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        ).encode("iso-8859-1")
        writer.write(handshake)
        await writer.drain()

        conn_id = str(uuid.uuid4())
        client = WebSocketClient(conn_id, reader, writer)
        self.clients[conn_id] = client

        try:
            await self._read_ws_loop(client)
        except (asyncio.IncompleteReadError, ConnectionResetError, BrokenPipeError, EOFError):
            pass
        except Exception:
            pass
        finally:
            self.clients.pop(conn_id, None)
            await self.game.handle_disconnect(conn_id)
            await client.close()

    async def _read_ws_loop(self, client: WebSocketClient) -> None:
        fragments: list[bytes] = []
        while not client.closed:
            hdr = await client.reader.readexactly(2)
            b1, b2 = hdr[0], hdr[1]
            fin = bool(b1 & 0x80)
            opcode = b1 & 0x0F
            masked = bool(b2 & 0x80)
            length = b2 & 0x7F

            if length == 126:
                length = struct.unpack("!H", await client.reader.readexactly(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", await client.reader.readexactly(8))[0]

            if length > 2 * 1024 * 1024:
                return

            mask_key = await client.reader.readexactly(4) if masked else b""
            payload = await client.reader.readexactly(length) if length else b""
            if masked and payload:
                payload = bytes(b ^ mask_key[i % 4] for i, b in enumerate(payload))

            if opcode == 0x8:  # Close
                return
            if opcode == 0x9:  # Ping
                await client.send_frame(0xA, payload)
                continue
            if opcode == 0xA:  # Pong
                continue

            if opcode in (0x1, 0x2, 0x0):
                fragments.append(payload)
                if fin:
                    full_data = b"".join(fragments)
                    fragments.clear()
                    if opcode == 0x1 or full_data:
                        await self._dispatch_ws_message(client, full_data.decode("utf-8", errors="replace"))

    async def _dispatch_ws_message(self, client: WebSocketClient, raw: str) -> None:
        try:
            msg = json.loads(raw)
        except json.JSONDecodeError:
            return
        if not isinstance(msg, dict):
            return

        mtype = msg.get("type")
        conn_id = client.conn_id

        if mtype == "ping":
            await client.send_json({"type": "pong", "server_now": asyncio.get_running_loop().time()})
        elif mtype == "create_room":
            await self.game.create_room(
                conn_id,
                msg.get("username", ""),
                msg.get("avatar", "cat"),
                self._send_to_client,
            )
        elif mtype == "join_room":
            await self.game.join_room(
                conn_id,
                msg.get("room_code", ""),
                msg.get("username", ""),
                msg.get("avatar", "cat"),
                self._send_to_client,
            )
        elif mtype == "reconnect":
            await self.game.reconnect_player(
                conn_id,
                msg.get("room_code", ""),
                msg.get("session_token", ""),
                self._send_to_client,
            )
        elif mtype == "leave_room":
            await self.game.leave_room(conn_id)
        elif mtype == "toggle_ready":
            await self.game.toggle_ready(conn_id)
        elif mtype == "update_settings":
            await self.game.update_settings(conn_id, msg.get("settings") or {})
        elif mtype == "start_game":
            await self.game.start_game(conn_id)
        elif mtype == "select_word":
            await self.game.select_word(conn_id, int(msg.get("word_id", -1)))
        elif mtype == "draw_event":
            await self.game.handle_draw_event(conn_id, msg)
        elif mtype == "chat":
            await self.game.handle_chat_or_guess(conn_id, msg.get("text", ""))
        elif mtype == "reaction":
            await self.game.handle_reaction(conn_id, msg.get("sticker", ""))
        elif mtype == "next_round":
            await self.game.next_round(conn_id)
        elif mtype == "play_again":
            await self.game.play_again(conn_id)
        elif mtype == "return_to_lobby":
            await self.game.return_to_lobby(conn_id)


async def run_server() -> None:
    port = int(os.environ.get("PORT", "8765"))
    host = os.environ.get("HOST", "0.0.0.0")
    server = DoodleServer(host=host, port=port)
    await server.start()
    print(f"Doodle Doodle! server running on http://localhost:{server.port} (LAN: http://{server.lan_ip}:{server.port})", flush=True)
    try:
        while True:
            await asyncio.sleep(3600)
    except (KeyboardInterrupt, asyncio.CancelledError):
        pass
    finally:
        await server.stop()


if __name__ == "__main__":
    asyncio.run(run_server())
