"""High-concurrency WebSocket connection manager with slow-consumer isolation and targeted user push."""

import asyncio
import logging
from collections import defaultdict
from fastapi import WebSocket
import orjson

logger = logging.getLogger("genesis.ws")


def dumps_json(payload: dict) -> str:
    return orjson.dumps(payload).decode("utf-8")


async def _close_quietly(websocket: WebSocket, code: int = 1008, reason: str = "Slow consumer evicted") -> None:
    try:
        await asyncio.wait_for(websocket.close(code=code, reason=reason), timeout=1.0)
    except Exception:
        pass


class WebSocketManager:
    def __init__(self):
        # All market subscriber sockets -> optional user_id
        self.market_sockets: dict[WebSocket, str | None] = {}
        # Optional JWT expiry unix timestamp per authenticated market socket
        self.market_socket_exp: dict[WebSocket, float] = {}
        # Fast O(1) lookup of all sockets belonging to a specific user_id (multiple tabs supported)
        self.user_sockets: dict[str, set[WebSocket]] = defaultdict(set)
        # Admin telemetry console sockets (kept to at most 1 active admin session)
        self.admin_sockets: set[WebSocket] = set()
        self.total_broadcasts: int = 0
        self.evicted_slow_clients: int = 0

    @property
    def active_count(self) -> int:
        return len(self.market_sockets)

    async def connect_market(
        self,
        websocket: WebSocket,
        user_id: str | None = None,
        exp_ts: float | None = None,
        initial_payload_text: str | None = None,
    ) -> None:
        await websocket.accept()
        if initial_payload_text is not None:
            try:
                await asyncio.wait_for(websocket.send_text(initial_payload_text), timeout=5.0)
            except Exception:
                await _close_quietly(websocket, code=1001, reason="Initial snapshot delivery failed")
                raise
        self.market_sockets[websocket] = user_id
        if exp_ts is not None:
            self.market_socket_exp[websocket] = exp_ts
        if user_id:
            self.user_sockets[user_id].add(websocket)

    def bind_market_user(self, websocket: WebSocket, user_id: str, exp_ts: float | None = None) -> None:
        if websocket not in self.market_sockets:
            return
        old_uid = self.market_sockets.get(websocket)
        if old_uid and old_uid != user_id and old_uid in self.user_sockets:
            self.user_sockets[old_uid].discard(websocket)
            if not self.user_sockets[old_uid]:
                self.user_sockets.pop(old_uid, None)
        self.market_sockets[websocket] = user_id
        if exp_ts is not None:
            self.market_socket_exp[websocket] = exp_ts
        self.user_sockets[user_id].add(websocket)

    def disconnect_market(self, websocket: WebSocket, close_socket: bool = False) -> None:
        user_id = self.market_sockets.pop(websocket, None)
        self.market_socket_exp.pop(websocket, None)
        if user_id and user_id in self.user_sockets:
            self.user_sockets[user_id].discard(websocket)
            if not self.user_sockets[user_id]:
                self.user_sockets.pop(user_id, None)
        if close_socket:
            try:
                asyncio.get_running_loop().create_task(_close_quietly(websocket))
            except RuntimeError:
                pass

    async def connect_admin(self, websocket: WebSocket) -> None:
        # Support multiple organizer desks receiving the shared 12s telemetry broadcast (P6 keeps single calc loop)
        self.admin_sockets.add(websocket)

    def disconnect_admin(
        self,
        websocket: WebSocket,
        close_socket: bool = False,
        code: int = 1008,
        reason: str = "Admin connection closed",
    ) -> None:
        self.admin_sockets.discard(websocket)
        if close_socket:
            try:
                asyncio.get_running_loop().create_task(_close_quietly(websocket, code=code, reason=reason))
            except RuntimeError:
                pass

    async def _safe_send(self, websocket: WebSocket, message: str, timeout: float = 0.25) -> WebSocket | None:
        """Send with strict timeout so 1 stalled 2G student phone cannot hang 999 other clients."""
        try:
            await asyncio.wait_for(websocket.send_text(message), timeout=timeout)
            return None
        except Exception:
            return websocket

    async def broadcast_market(self, payload: dict) -> None:
        if not self.market_sockets:
            return

        serialized = dumps_json(payload)
        sockets = list(self.market_sockets.keys())
        results = await asyncio.gather(
            *(self._safe_send(ws, serialized, timeout=2.0) for ws in sockets),
            return_exceptions=True,
        )
        self.total_broadcasts += 1

        for item in results:
            if isinstance(item, WebSocket):
                self.disconnect_market(item, close_socket=True)
                self.evicted_slow_clients += 1

    async def send_to_user(self, user_id: str, payload: dict) -> int:
        """Instant real-time push to all active tabs of a specific student (e.g. CASH_TOPUP, ACCOUNT_FROZEN)."""
        sockets = list(self.user_sockets.get(user_id, set()))
        if not sockets:
            return 0

        serialized = dumps_json(payload)
        results = await asyncio.gather(
            *(self._safe_send(ws, serialized, timeout=0.5) for ws in sockets),
            return_exceptions=True,
        )
        delivered = 0
        for ws, res in zip(sockets, results):
            if res is None:
                delivered += 1
            elif isinstance(res, WebSocket):
                self.disconnect_market(res, close_socket=True)
                self.evicted_slow_clients += 1
        return delivered

    async def broadcast_admin(self, payload: dict) -> None:
        if not self.admin_sockets:
            return
        serialized = dumps_json(payload)
        sockets = list(self.admin_sockets)
        results = await asyncio.gather(
            *(self._safe_send(ws, serialized, timeout=0.5) for ws in sockets),
            return_exceptions=True,
        )
        for item in results:
            if isinstance(item, WebSocket):
                self.disconnect_admin(item, close_socket=True)


ws_manager = WebSocketManager()

