from collections import defaultdict, deque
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


admin_auth_limiter = FailedAttemptLimiter(window_sec=300.0, max_failures=5, global_max_failures=None)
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

