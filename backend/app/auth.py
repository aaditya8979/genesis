from collections import defaultdict, deque
import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import ipaddress
import secrets
import time
import jwt
from fastapi import Depends, Header, HTTPException, Request, WebSocket, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.models import User

settings = get_settings()
bearer_scheme = HTTPBearer(auto_error=False)

_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def generate_one_time_code(length: int = 6) -> str:
    return "".join(secrets.choice(_CODE_ALPHABET) for _ in range(length))


def hash_login_code(code: str) -> str:
    normalized = code.strip().upper().encode("utf-8")
    return hmac.new(settings.SECRET_KEY.encode("utf-8"), normalized, hashlib.sha256).hexdigest()


def verify_login_code(code: str, stored_hash: str | None) -> bool:
    if not stored_hash or not code:
        return False
    candidate = hash_login_code(code)
    return hmac.compare_digest(candidate, stored_hash)


def _derive_stream_pad(nonce: bytes, length: int) -> bytes:
    key = hashlib.sha256(settings.SECRET_KEY.encode("utf-8") + b":code-enc-v1").digest()
    out = bytearray()
    counter = 0
    while len(out) < length:
        block = hmac.new(key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        out.extend(block)
        counter += 1
    return bytes(out[:length])


def encrypt_code(plain: str) -> str:
    """Authenticated symmetric encryption for unredeemed check-in/volunteer codes (visible only to Main Admin)."""
    raw = plain.strip().upper().encode("utf-8")
    nonce = secrets.token_bytes(12)
    pad = _derive_stream_pad(nonce, len(raw))
    ct = bytes(a ^ b for a, b in zip(raw, pad))
    mac_key = hashlib.sha256(settings.SECRET_KEY.encode("utf-8") + b":code-mac-v1").digest()
    tag = hmac.new(mac_key, nonce + ct, hashlib.sha256).digest()[:16]
    return base64.urlsafe_b64encode(nonce + tag + ct).decode("ascii")


def decrypt_code(token: str | None) -> str | None:
    if not token:
        return None
    try:
        blob = base64.urlsafe_b64decode(token.encode("ascii"))
        if len(blob) < 28:
            return None
        nonce, tag, ct = blob[:12], blob[12:28], blob[28:]
        mac_key = hashlib.sha256(settings.SECRET_KEY.encode("utf-8") + b":code-mac-v1").digest()
        expected = hmac.new(mac_key, nonce + ct, hashlib.sha256).digest()[:16]
        if not hmac.compare_digest(tag, expected):
            return None
        pad = _derive_stream_pad(nonce, len(ct))
        return bytes(a ^ b for a, b in zip(ct, pad)).decode("utf-8")
    except Exception:
        return None


class FailedAttemptLimiter:
    """Sliding-window brute-force limiter with optional global circuit breaker."""

    def __init__(self, window_sec: float, max_failures: int, global_max_failures: int | None = None):
        self.window_sec = window_sec
        self.max_failures = max_failures
        self.global_max_failures = global_max_failures
        self._failures: dict[str, deque[float]] = defaultdict(deque)
        self._global_failures: deque[float] = deque()

    def _prune(self, q: deque[float], now: float) -> None:
        cutoff = now - self.window_sec
        while q and q[0] < cutoff:
            q.popleft()

    def check_or_raise(self, key: str) -> None:
        now = time.monotonic()
        if self.global_max_failures is not None:
            self._prune(self._global_failures, now)
            if len(self._global_failures) >= self.global_max_failures:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many failed authentication attempts. Try again in a few minutes.",
                )
        q = self._failures[key]
        self._prune(q, now)
        if len(q) >= self.max_failures:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed authentication attempts. Try again in a few minutes.",
            )

    def record_failure(self, key: str) -> None:
        now = time.monotonic()
        q = self._failures[key]
        self._prune(q, now)
        q.append(now)
        if self.global_max_failures is not None:
            self._prune(self._global_failures, now)
            self._global_failures.append(now)

    def clear(self, key: str) -> None:
        self._failures.pop(key, None)

    def clear_matching(self, suffix: str) -> None:
        for k in [k for k in self._failures if k.endswith(suffix)]:
            self._failures.pop(k, None)


admin_auth_limiter = FailedAttemptLimiter(window_sec=300.0, max_failures=5, global_max_failures=None)
semi_admin_code_limiter = FailedAttemptLimiter(window_sec=300.0, max_failures=10)
request_code_ip_limiter = FailedAttemptLimiter(window_sec=300.0, max_failures=200)
request_code_create_limiter = FailedAttemptLimiter(window_sec=60.0, max_failures=120, global_max_failures=None)
request_code_reg_limiter = FailedAttemptLimiter(window_sec=60.0, max_failures=4, global_max_failures=None)
student_code_limiter = FailedAttemptLimiter(window_sec=300.0, max_failures=15)
student_ip_reg_limiter = FailedAttemptLimiter(window_sec=300.0, max_failures=5)
student_ip_limiter = FailedAttemptLimiter(window_sec=300.0, max_failures=25)


def _is_trusted_proxy_ip(host: str) -> bool:
    try:
        addr = ipaddress.ip_address(host)
        return addr.is_loopback or addr.is_private or addr.is_link_local
    except ValueError:
        return host in ("local", "testclient")


def _extract_client_ip(peer_host: str | None, headers) -> str:
    peer = (peer_host or "local").strip() or "local"
    if _is_trusted_proxy_ip(peer) and headers is not None:
        real_ip = (headers.get("x-real-ip") or "").strip()
        if real_ip:
            return real_ip
        xff = (headers.get("x-forwarded-for") or "").strip()
        if xff:
            for part in xff.split(","):
                cand = part.strip()
                if cand:
                    return cand
    return peer


def get_client_key(request: Request | None) -> str:
    if request is None:
        return "local"
    peer = request.client.host if request.client else "local"
    return _extract_client_ip(peer, request.headers)


def get_ws_client_key(websocket: WebSocket | None) -> str:
    if websocket is None:
        return "ws"
    peer = websocket.client.host if websocket.client else "ws"
    return _extract_client_ip(peer, websocket.headers)


def create_access_token(user_id: str, email: str, registration_no: str, role: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    payload = {
        "sub": user_id,
        "email": email,
        "reg_no": registration_no,
        "role": role,
        "exp": expire,
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
        ) from exc


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    if credentials is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing bearer token")

    payload = decode_token(credentials.credentials)
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token payload")

    res = await db.execute(select(User).where(User.id == user_id))
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user


async def verify_semi_admin(
    user: User = Depends(get_current_user),
) -> User:
    """Require an active DB-backed volunteer semi-admin account (revoked instantly when paused by Main Admin)."""
    if not bool(getattr(user, "is_semi_admin", False)) or user.role != "PARTICIPANT" or user.is_frozen:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Volunteer semi-admin access is inactive or paused by Main Admin.",
        )
    return user


async def verify_admin(
    request: Request,
    x_admin_secret: str | None = Header(default=None, alias="X-Admin-Secret"),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict:
    if credentials is not None:
        try:
            payload = decode_token(credentials.credentials)
            if payload.get("role") == "ADMIN":
                return {"role": "ADMIN", "sub": payload.get("sub"), "via": "jwt"}
        except HTTPException:
            if x_admin_secret is None:
                raise

    if x_admin_secret is not None:
        client_key = get_client_key(request)
        if hmac.compare_digest(x_admin_secret, settings.ADMIN_SECRET_KEY):
            admin_auth_limiter.clear(client_key)
            return {"role": "ADMIN", "via": "secret"}
        admin_auth_limiter.check_or_raise(client_key)
        admin_auth_limiter.record_failure(client_key)

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Admin privileges required",
    )


async def verify_sync_or_admin(
    request: Request,
    x_sync_secret: str | None = Header(default=None, alias="X-Sync-Secret"),
    x_admin_secret: str | None = Header(default=None, alias="X-Admin-Secret"),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict:
    if credentials is not None:
        try:
            payload = decode_token(credentials.credentials)
            if payload.get("role") == "ADMIN":
                return {"role": "ADMIN", "via": "jwt"}
        except HTTPException:
            pass

    client_key = get_client_key(request)
    if x_admin_secret is not None or x_sync_secret is not None:
        if x_admin_secret is not None and hmac.compare_digest(x_admin_secret, settings.ADMIN_SECRET_KEY):
            admin_auth_limiter.clear(client_key)
            return {"role": "ADMIN", "via": "secret"}
        if x_sync_secret is not None and hmac.compare_digest(x_sync_secret, settings.STANDBY_SYNC_SECRET):
            admin_auth_limiter.clear(client_key)
            return {"role": "SYNC", "via": "sync"}
        admin_auth_limiter.check_or_raise(client_key)
        admin_auth_limiter.record_failure(client_key)

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Unauthorized system access",
    )

