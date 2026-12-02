"""GENESIS 2026 Virtual Stock Exchange — FastAPI + Single-Worker uvloop Application."""

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from decimal import Decimal
import hmac
import json
import logging
import re
import time
from urllib.parse import urlparse
import uuid

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import ORJSONResponse
import orjson
from pydantic import BaseModel, EmailStr, Field, field_validator
import random
from sqlalchemy import delete, desc, func, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    admin_auth_limiter,
    create_access_token,
    decode_token,
    decrypt_code,
    encrypt_code,
    generate_one_time_code,
    get_client_key,
    get_current_user,
    get_ws_client_key,
    hash_login_code,
    request_code_create_limiter,
    request_code_ip_limiter,
    request_code_reg_limiter,
    semi_admin_code_limiter,
    student_code_limiter,
    student_ip_limiter,
    student_ip_reg_limiter,
    verify_admin,
    verify_login_code,
    verify_semi_admin,
    verify_sync_or_admin,
)
from app.backup_manager import (
    SnapshotConflictError,
    SnapshotValidationError,
    apply_snapshot_restore,
    build_full_snapshot,
    execute_full_backup_cycle,
    get_backup_status,
    invalidate_backup_cache,
    pull_latest_from_supabase,
    request_background_backup,
    snapshot_exporter_loop,
    startup_auto_recover,
)
from app.config import get_settings
from app.db import AsyncSessionLocal, Base, engine, get_db
from app.market_engine import market_engine
from app.models import AdminAuditLog, Holding, MarketSettings, Stock, Transaction, User, Wallet
from app.scenarios_config import SCENARIOS_MAP, STOCKS_CATALOG
from app.trading import (
    _user_locks,
    bump_ledger_version,
    compute_user_portfolio,
    d2,
    execute_trade,
    portfolio_read_limiter,
    run_short_squeeze_supervisor,
)
from app.ws_manager import dumps_json, ws_manager

settings = get_settings()
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("genesis.api")


class _SensitiveQueryFilter(logging.Filter):
    _SECRET_RE = re.compile(r"([?&](?:token|secret|login_code|code|api_key)=)[^&\s\"]+", re.IGNORECASE)

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            msg = record.getMessage()
            if self._SECRET_RE.search(msg):
                record.msg = self._SECRET_RE.sub(r"\1[REDACTED]", msg)
                record.args = ()
        except Exception:
            pass
        return True


_sensitive_filter = _SensitiveQueryFilter()
logging.getLogger().addFilter(_sensitive_filter)
logging.getLogger("uvicorn.access").addFilter(_sensitive_filter)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpx").addFilter(_sensitive_filter)

START_TIME = time.time()

_REG_NO_RE = re.compile(r"^[A-Za-z0-9_-]{3,50}$")


def _clean_reg_no(v: str) -> str:
    cleaned = (v or "").strip().upper()
    if not _REG_NO_RE.match(cleaned):
        raise ValueError("Registration number must be 3-50 alphanumeric characters (no spaces or blanks).")
    return cleaned


def _validate_rupee_amount(v: float, *, min_val: float = 1.0, max_val: float = 500000.0) -> float:
    dec = Decimal(str(v))
    if not dec.is_finite() or dec < Decimal(str(min_val)) or dec > Decimal(str(max_val)):
        raise ValueError(f"Amount must be between ₹{min_val:.2f} and ₹{max_val:.2f}.")
    if dec.quantize(Decimal("0.01")) != dec:
        raise ValueError("Amount cannot have more than 2 decimal places.")
    return float(dec)


# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------
class StudentLoginRequest(BaseModel):
    email: EmailStr
    registration_no: str = Field(..., min_length=3, max_length=50)
    login_code: str = Field(..., min_length=4, max_length=20)
    full_name: str | None = Field(default=None, max_length=150)

    @field_validator("registration_no")
    @classmethod
    def check_reg_no(cls, v: str) -> str:
        return _clean_reg_no(v)

    @field_validator("login_code")
    @classmethod
    def check_login_code(cls, v: str) -> str:
        cleaned = (v or "").strip().upper()
        if len(cleaned) < 4:
            raise ValueError("One-time access code is required.")
        return cleaned


class AdminLoginRequest(BaseModel):
    secret_key: str = Field(..., min_length=1, max_length=256)


class TradeOrderRequest(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=10)
    action: str = Field(..., pattern="^(BUY|SELL|SHORT|COVER|buy|sell|short|cover)$")
    quantity: int = Field(..., gt=0, le=40)
    client_order_id: str = Field(..., min_length=4, max_length=64)


class TopupRequest(BaseModel):
    registration_no: str = Field(..., min_length=3, max_length=50)
    amount: float = Field(..., ge=1.0, le=500000.0)
    note: str = Field(default="Admin manual wallet top-up", max_length=200)

    @field_validator("registration_no")
    @classmethod
    def check_reg_no(cls, v: str) -> str:
        return _clean_reg_no(v)

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: float) -> float:
        return _validate_rupee_amount(v, min_val=1.0, max_val=500000.0)


class FreezeUserRequest(BaseModel):
    registration_no: str = Field(..., min_length=3, max_length=50)
    is_frozen: bool

    @field_validator("registration_no")
    @classmethod
    def check_reg_no(cls, v: str) -> str:
        return _clean_reg_no(v)


class TriggerEraRequest(BaseModel):
    era_id: str


class WhaleOrderRequest(BaseModel):
    symbol: str
    side: str = Field(..., pattern="^(BUY|SELL)$")
    quantity: int = Field(..., gt=0, le=100000)


class PriceOverrideRequest(BaseModel):
    symbol: str
    target_price: float = Field(..., ge=10.0)


class MarketPauseRequest(BaseModel):
    is_market_open: bool


class ToggleTicksRequest(BaseModel):
    ticks_enabled: bool


class BroadcastHeadlineRequest(BaseModel):
    headline: str = Field(..., min_length=2, max_length=300)


class VolatilityRegimeRequest(BaseModel):
    regime: str = Field(..., pattern="^(CALM|DYNAMIC|FRENZY)$")
    simulate_flow: bool = True


class RealUserImportItem(BaseModel):
    email: EmailStr
    registration_no: str = Field(..., min_length=3, max_length=50)
    full_name: str = Field(default="", max_length=150)

    @field_validator("registration_no")
    @classmethod
    def check_reg_no(cls, v: str) -> str:
        return _clean_reg_no(v)


class BulkImportRealUsersRequest(BaseModel):
    participants: list[RealUserImportItem] = Field(..., min_length=1, max_length=1500)
    starting_cash: float = Field(default=25000.0, ge=1.0, le=500000.0)
    issue_codes: bool = True

    @field_validator("starting_cash")
    @classmethod
    def check_starting_cash(cls, v: float) -> float:
        return _validate_rupee_amount(v, min_val=1.0, max_val=500000.0)


class CohortUpdateRequest(BaseModel):
    registration_no: str = Field(..., min_length=3, max_length=50)
    cohort: str = Field(..., pattern="^(REAL|DUMMY)$")

    @field_validator("registration_no")
    @classmethod
    def check_reg_no(cls, v: str) -> str:
        return _clean_reg_no(v)


def _require_vitb_email(email_raw: str) -> str:
    cleaned = (email_raw or "").strip().lower()
    if not cleaned.endswith("@vitbhopal.ac.in"):
        raise ValueError("Official VIT Bhopal email (@vitbhopal.ac.in) is required.")
    return cleaned


class RequestVerificationCodeRequest(BaseModel):
    email: EmailStr
    registration_no: str = Field(..., min_length=3, max_length=50)
    full_name: str | None = Field(default=None, max_length=150)

    @field_validator("email")
    @classmethod
    def check_vitb_email(cls, v: EmailStr) -> str:
        return _require_vitb_email(str(v))

    @field_validator("registration_no")
    @classmethod
    def check_reg_no(cls, v: str) -> str:
        return _clean_reg_no(v)


class SemiAdminLoginRequest(BaseModel):
    email: EmailStr
    volunteer_code: str = Field(..., min_length=4, max_length=32)

    @field_validator("email")
    @classmethod
    def check_vitb_email(cls, v: EmailStr) -> str:
        return _require_vitb_email(str(v))

    @field_validator("volunteer_code")
    @classmethod
    def check_code(cls, v: str) -> str:
        return (v or "").strip().upper()


class SemiAdminAssignRequest(BaseModel):
    email: EmailStr
    registration_no: str = Field(..., min_length=3, max_length=50)
    full_name: str | None = Field(default=None, max_length=150)

    @field_validator("email")
    @classmethod
    def check_vitb_email(cls, v: EmailStr) -> str:
        return _require_vitb_email(str(v))

    @field_validator("registration_no")
    @classmethod
    def check_reg_no(cls, v: str) -> str:
        return _clean_reg_no(v)


class SemiAdminToggleRequest(BaseModel):
    active: bool
    regenerate_code: bool = False


class SemiAdminIssueCodeRequest(BaseModel):
    email: EmailStr
    registration_no: str = Field(..., min_length=3, max_length=50)
    full_name: str | None = Field(default=None, max_length=150)

    @field_validator("email")
    @classmethod
    def check_vitb_email(cls, v: EmailStr) -> str:
        return _require_vitb_email(str(v))

    @field_validator("registration_no")
    @classmethod
    def check_reg_no(cls, v: str) -> str:
        return _clean_reg_no(v)


# ---------------------------------------------------------------------------
# Database Seeding & Snapshot Persistence Helpers
# ---------------------------------------------------------------------------
_DUMMY_FIRST_NAMES = [
    "Aarav", "Vihaan", "Ishaan", "Kabir", "Reyansh", "Advaith", "Vivaan", "Arjun", "Sai", "Devansh",
    "Anika", "Diya", "Myra", "Sara", "Kavya", "Rhea", "Pari", "Naina", "Ira", "Tara",
    "Rohan", "Pranav", "Karthik", "Siddharth", "Nikhil", "Manav", "Tanishq", "Varun", "Rishabh", "Tejas",
]
_DUMMY_LAST_NAMES = ["Mehta", "Rao", "Nair", "Kapoor", "Iyer", "Bansal", "Deshmukh", "Kulkarni", "Reddy", "Malhotra"]
DUMMY_ROSTER_NAMES = [
    f"{_DUMMY_FIRST_NAMES[i % len(_DUMMY_FIRST_NAMES)]} {_DUMMY_LAST_NAMES[(i // len(_DUMMY_FIRST_NAMES)) % len(_DUMMY_LAST_NAMES)]}"
    for i in range(150)
]


async def ensure_schema_migrations(conn) -> None:
    """Idempotently apply schema additions, per-user order-ID constraint, and P4 performance indexes."""
    dialect = conn.dialect.name
    if dialect == "sqlite":
        u_cols = {row[1] for row in (await conn.execute(text("PRAGMA table_info(users)"))).fetchall()}
        if "cohort" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN cohort VARCHAR(20) NOT NULL DEFAULT 'REAL'"))
        if "login_code_hash" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN login_code_hash VARCHAR(128)"))
        if "login_code_issued_at" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN login_code_issued_at TIMESTAMP"))
        if "is_semi_admin" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN is_semi_admin BOOLEAN NOT NULL DEFAULT 0"))
        if "semi_admin_code_hash" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN semi_admin_code_hash VARCHAR(128)"))
        if "semi_admin_code_enc" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN semi_admin_code_enc VARCHAR(256)"))
        if "active_login_code_enc" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN active_login_code_enc VARCHAR(256)"))
        if "last_login_code_hash" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN last_login_code_hash VARCHAR(128)"))
        if "last_login_code_enc" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN last_login_code_enc VARCHAR(256)"))
        if "semi_admin_issued_by" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN semi_admin_issued_by VARCHAR(255)"))
        if "verification_requested_at" not in u_cols:
            await conn.execute(text("ALTER TABLE users ADD COLUMN verification_requested_at TIMESTAMP"))

        h_cols = {row[1] for row in (await conn.execute(text("PRAGMA table_info(holdings)"))).fetchall()}
        if "locked_collateral" not in h_cols:
            await conn.execute(text("ALTER TABLE holdings ADD COLUMN locked_collateral NUMERIC(14, 2) NOT NULL DEFAULT 0.00"))

        await conn.execute(text("DROP INDEX IF EXISTS ix_transactions_client_order_id"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_transactions_client_order_id ON transactions (client_order_id)"))
        await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_tx_user_client_order_id ON transactions (user_id, client_order_id)"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_transactions_created_at ON transactions (created_at)"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_tx_user_created_at ON transactions (user_id, created_at)"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_admin_audit_log_created_at ON admin_audit_log (created_at)"))
    else:
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS cohort VARCHAR(20) NOT NULL DEFAULT 'REAL'"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_cohort ON users (cohort)"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS login_code_hash VARCHAR(128)"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS login_code_issued_at TIMESTAMPTZ"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS is_semi_admin BOOLEAN NOT NULL DEFAULT FALSE"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS semi_admin_code_hash VARCHAR(128)"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS semi_admin_code_enc VARCHAR(256)"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS active_login_code_enc VARCHAR(256)"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_code_hash VARCHAR(128)"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_code_enc VARCHAR(256)"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS semi_admin_issued_by VARCHAR(255)"))
        await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_requested_at TIMESTAMPTZ"))
        await conn.execute(text("ALTER TABLE holdings ADD COLUMN IF NOT EXISTS locked_collateral NUMERIC(14, 2) NOT NULL DEFAULT 0.00"))

        await conn.execute(text("ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_client_order_id_key"))
        await conn.execute(text("DROP INDEX IF EXISTS ix_transactions_client_order_id"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_transactions_client_order_id ON transactions (client_order_id)"))
        await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_tx_user_client_order_id ON transactions (user_id, client_order_id)"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_transactions_created_at ON transactions (created_at DESC)"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_tx_user_created_at ON transactions (user_id, created_at DESC)"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_admin_audit_log_created_at ON admin_audit_log (created_at DESC)"))


async def seed_initial_data() -> None:
    invalidate_backup_cache()
    _invalidate_overview_cache()
    async with AsyncSessionLocal() as db:
        existing_stocks_res = await db.execute(select(Stock))
        existing_stocks = {s.symbol: s for s in existing_stocks_res.scalars().all()}

        if not existing_stocks:
            for item in STOCKS_CATALOG:
                db.add(Stock(
                    symbol=item["symbol"],
                    company_name=item["company_name"],
                    sector=item["sector"],
                    current_price=d2(item["base_price"]),
                    anchor_price=d2(item["base_price"]),
                    pe_ratio=d2(item["pe_ratio"]),
                    max_shares_per_user=settings.MAX_SHARES_PER_STOCK,
                ))
            await db.flush()
            existing_stocks_res = await db.execute(select(Stock))
            existing_stocks = {s.symbol: s for s in existing_stocks_res.scalars().all()}
        else:
            # Hydrate RAM prices from DB if restarting after crash (ignore runaway out-of-range artifacts)
            for sym, st_row in existing_stocks.items():
                if sym in market_engine.stocks:
                    st_mem = market_engine.stocks[sym]
                    if float(st_row.current_price) <= st_mem._max_sane_price():
                        st_mem.current_price = st_mem._clamp_price(float(st_row.current_price))
                        st_mem.anchor_price = st_mem._clamp_price(float(st_row.anchor_price))
                    else:
                        st_row.current_price = d2(st_mem.base_price)
                        st_row.anchor_price = d2(st_mem.base_price)

        ms_res = await db.execute(select(MarketSettings).where(MarketSettings.id == 1))
        ms = ms_res.scalar_one_or_none()
        if ms is None:
            db.add(MarketSettings(id=1))
        else:
            market_engine.is_market_open = ms.is_market_open
            market_engine.is_leaderboard_frozen = ms.is_leaderboard_frozen
            market_engine.ticks_enabled = ms.ticks_enabled
            market_engine.active_era_id = ms.active_era_id
            if ms.active_era_id and ms.active_era_id != "BASE":
                market_engine.triggered_era_ids.add(ms.active_era_id)
            market_engine.active_scenario_name = ms.active_scenario_name
            market_engine.active_headline = ms.active_headline
        market_engine.mark_dirty()

        # Reclassify synthetic bot/stress registration prefixes ONLY (Bug 10: never use email prefix rules!)
        dummy_demo_reg = (settings.DUMMY_DEMO_REG_NO or "").strip().upper()
        dummy_demo_email = (settings.DUMMY_DEMO_EMAIL or "").strip().lower()
        dummy_demo_code = (settings.DUMMY_DEFAULT_ACCESS_CODE or "").strip().upper()

        all_users_res = await db.execute(select(User))
        existing_regs: set[str] = set()
        for existing_u in all_users_res.scalars().all():
            existing_regs.add(existing_u.registration_no)
            if (
                existing_u.registration_no.startswith("25STR")
                or existing_u.registration_no.startswith("25DMY")
                or existing_u.registration_no == "24BCE9001"
                or (dummy_demo_reg and existing_u.registration_no == dummy_demo_reg)
            ):
                existing_u.cohort = "DUMMY"

        # Seed dedicated dummy demo user with its default one-time access code (isolated in DUMMY cohort)
        if dummy_demo_reg and dummy_demo_email and dummy_demo_code and dummy_demo_reg not in existing_regs:
            demo_user = User(
                email=dummy_demo_email,
                registration_no=dummy_demo_reg,
                full_name="Dummy Demo Trader",
                role="PARTICIPANT",
                cohort="DUMMY",
                status="APPROVED",
                is_frozen=False,
                login_code_hash=hash_login_code(dummy_demo_code),
                login_code_issued_at=datetime.now(timezone.utc),
            )
            db.add(demo_user)
            await db.flush()
            db.add(Wallet(
                user_id=demo_user.id,
                cash_balance=d2(settings.STARTING_CASH),
                collateral_locked=Decimal("0.00"),
                total_credited=d2(settings.STARTING_CASH),
                topup_count=0,
            ))
            existing_regs.add(dummy_demo_reg)

        # Seed 150 realistic Dummy Simulation Bots isolated in DUMMY cohort (idempotent on existing DBs)
        if f"25DMY{len(DUMMY_ROSTER_NAMES):04d}" not in existing_regs and existing_stocks:
            rng = random.Random(202604)
            stock_syms = list(existing_stocks.keys())
            for idx, full_name in enumerate(DUMMY_ROSTER_NAMES, start=1):
                reg_no = f"25DMY{idx:04d}"
                if reg_no in existing_regs:
                    continue
                email = f"sim.bot{idx:02d}@dummy.genesis2026.in"
                dummy_user = User(
                    email=email,
                    registration_no=reg_no,
                    full_name=full_name,
                    role="PARTICIPANT",
                    cohort="DUMMY",
                    status="APPROVED",
                    is_frozen=False,
                )
                db.add(dummy_user)
                await db.flush()

                pick_syms = rng.sample(stock_syms, k=min(4, len(stock_syms)))
                cash_left = Decimal(str(settings.STARTING_CASH))
                for sym in pick_syms:
                    st_row = existing_stocks[sym]
                    live_p = float(market_engine.stocks[sym].current_price) if sym in market_engine.stocks else float(st_row.current_price)
                    qty = rng.randint(3, 16)
                    cost = d2(live_p * qty)
                    if cost <= cash_left * Decimal("0.30"):
                        entry_p = d2(live_p * rng.uniform(0.90, 1.09))
                        cash_left = d2(cash_left - d2(entry_p * Decimal(qty)))
                        db.add(Holding(
                            user_id=dummy_user.id,
                            stock_id=st_row.id,
                            symbol=sym,
                            position_type="LONG",
                            quantity=qty,
                            avg_entry_price=entry_p,
                        ))

                db.add(Wallet(
                    user_id=dummy_user.id,
                    cash_balance=cash_left,
                    collateral_locked=Decimal("0.00"),
                    total_credited=d2(settings.STARTING_CASH),
                    topup_count=0,
                ))

        await db.commit()


_overview_cache_payload: dict | None = None
_overview_cache_ts: float = 0.0
_OVERVIEW_CACHE_TTL_SEC = 5.0


def _invalidate_overview_cache() -> None:
    global _overview_cache_payload, _overview_cache_ts
    _overview_cache_payload = None
    _overview_cache_ts = 0.0


async def compute_admin_overview(db: AsyncSession, force: bool = False) -> dict:
    global _overview_cache_payload, _overview_cache_ts
    now = time.monotonic()
    if not force and _overview_cache_payload is not None and (now - _overview_cache_ts) < _OVERVIEW_CACHE_TTL_SEC:
        return _overview_cache_payload

    users_res = await db.execute(select(User).where(User.role == "PARTICIPANT"))
    users = users_res.scalars().all()
    wallets_res = await db.execute(select(Wallet))
    wallets = {w.user_id: w for w in wallets_res.scalars().all()}
    holdings_res = await db.execute(select(Holding))
    holdings_by_user: dict[str, list[Holding]] = {}
    stock_exposure: dict[str, dict] = {}

    for h in holdings_res.scalars().all():
        holdings_by_user.setdefault(h.user_id, []).append(h)
        exp = stock_exposure.setdefault(h.symbol, {"symbol": h.symbol, "long_shares": 0, "short_shares": 0})
        if h.position_type == "LONG":
            exp["long_shares"] += h.quantity
        else:
            exp["short_shares"] += h.quantity

    total_cash_circulation = Decimal("0.00")
    real_count = 0
    real_cash_pool = Decimal("0.00")
    real_net_worth_pool = Decimal("0.00")
    dummy_count = 0
    dummy_cash_pool = Decimal("0.00")
    dummy_net_worth_pool = Decimal("0.00")
    participants = []

    for u in users:
        w = wallets.get(u.id)
        if not w:
            continue
        cash = d2(w.cash_balance)
        collat = d2(w.collateral_locked)
        total_credited = d2(w.total_credited)
        total_cash_circulation += cash + collat

        long_val = Decimal("0.00")
        short_liab = Decimal("0.00")
        short_unrealized = Decimal("0.00")
        long_unrealized = Decimal("0.00")
        u_holdings = holdings_by_user.get(u.id, [])
        for h in u_holdings:
            p = d2(market_engine.stocks[h.symbol].current_price) if h.symbol in market_engine.stocks else d2(h.avg_entry_price)
            if h.position_type == "LONG":
                val = d2(Decimal(h.quantity) * p)
                long_val += val
                long_unrealized += d2((p - d2(h.avg_entry_price)) * Decimal(h.quantity))
            else:
                short_liab += d2(Decimal(h.quantity) * p)
                short_unrealized += d2((d2(h.avg_entry_price) - p) * Decimal(h.quantity))

        unrealized_pnl = d2(long_unrealized + short_unrealized)
        net_worth = d2(cash + long_val + collat + short_unrealized)
        net_pnl = d2(net_worth - total_credited)
        net_return_pct = float(round((net_pnl / total_credited) * Decimal("100"), 2)) if total_credited > 0 else 0.0
        cohort = getattr(u, "cohort", "REAL") or "REAL"

        if cohort == "DUMMY":
            dummy_count += 1
            dummy_cash_pool += cash + collat
            dummy_net_worth_pool += net_worth
        else:
            real_count += 1
            real_cash_pool += cash + collat
            real_net_worth_pool += net_worth

        active_code_plain = decrypt_code(getattr(u, "active_login_code_enc", None))
        req_ts = getattr(u, "verification_requested_at", None)
        is_sa = bool(getattr(u, "is_semi_admin", False))
        sa_code_hash = getattr(u, "semi_admin_code_hash", None)

        participants.append({
            "user_id": u.id,
            "email": u.email,
            "registration_no": u.registration_no,
            "full_name": u.full_name,
            "cohort": cohort,
            "is_frozen": u.is_frozen,
            "is_semi_admin": is_sa,
            "has_active_code": bool(getattr(u, "login_code_hash", None)),
            "active_code": active_code_plain,
            "issued_by": getattr(u, "semi_admin_issued_by", None),
            "verification_requested_at": req_ts.isoformat() if req_ts else None,
            "cash_balance": float(cash),
            "collateral_locked": float(collat),
            "holdings_value": float(long_val),
            "short_liability": float(short_liab),
            "unrealized_pnl": float(unrealized_pnl),
            "total_credited": float(total_credited),
            "topup_count": w.topup_count,
            "net_worth": float(net_worth),
            "net_pnl": float(net_pnl),
            "net_return_pct": net_return_pct,
            "positions_count": len(u_holdings),
        })

    semi_admins = [
        {
            "user_id": u.id,
            "email": u.email,
            "registration_no": u.registration_no,
            "full_name": u.full_name,
            "is_semi_admin": bool(getattr(u, "is_semi_admin", False)),
            "semi_admin_code": decrypt_code(getattr(u, "semi_admin_code_enc", None)),
            "is_frozen": u.is_frozen,
        }
        for u in users
        if getattr(u, "is_semi_admin", False) or getattr(u, "semi_admin_code_hash", None)
    ]

    pending_requests = sorted(
        [
            {
                "user_id": p["user_id"],
                "email": p["email"],
                "registration_no": p["registration_no"],
                "full_name": p["full_name"],
                "verification_requested_at": p["verification_requested_at"],
                "has_active_code": p["has_active_code"],
                "active_code": p["active_code"],
                "issued_by": p["issued_by"],
            }
            for p in participants
            if p["cohort"] == "REAL" and (p["verification_requested_at"] is not None or p["has_active_code"])
        ],
        key=lambda r: (bool(r["has_active_code"]), r["verification_requested_at"] or ""),
        reverse=False,
    )

    participants.sort(key=lambda x: x["net_worth"], reverse=True)
    top_stocks_exposure = sorted(
        stock_exposure.values(),
        key=lambda x: x["long_shares"] + x["short_shares"],
        reverse=True,
    )[:8]

    logs_res = await db.execute(select(AdminAuditLog).order_by(desc(AdminAuditLog.created_at)).limit(20))
    logs = [
        {
            "id": log.id,
            "action_type": log.action_type,
            "details": log.details,
            "created_at": log.created_at.isoformat(),
        }
        for log in logs_res.scalars().all()
    ]

    result = {
        "active_sockets": ws_manager.active_count,
        "total_broadcasts": ws_manager.total_broadcasts,
        "evicted_slow_clients": ws_manager.evicted_slow_clients,
        "orders_per_sec": market_engine.last_orders_per_sec,
        "registered_count": len(participants),
        "total_cash_circulation": float(total_cash_circulation),
        "cohort_summary": {
            "real_count": real_count,
            "real_cash_pool": float(real_cash_pool),
            "real_net_worth_pool": float(real_net_worth_pool),
            "dummy_count": dummy_count,
            "dummy_cash_pool": float(dummy_cash_pool),
            "dummy_net_worth_pool": float(dummy_net_worth_pool),
        },
        "is_market_open": market_engine.is_market_open,
        "ticks_enabled": market_engine.ticks_enabled,
        "volatility_regime": market_engine.volatility_regime,
        "simulate_flow_enabled": market_engine.simulate_flow_enabled,
        "active_era_id": market_engine.active_era_id,
        "triggered_era_ids": sorted(market_engine.triggered_era_ids),
        "active_scenario_name": market_engine.active_scenario_name,
        "active_headline": market_engine.active_headline,
        "event_feed": list(market_engine.event_feed),
        "chart_markers": list(market_engine.chart_markers),
        "participants": participants,
        "semi_admins": semi_admins,
        "pending_requests": pending_requests,
        "top_exposure": top_stocks_exposure,
        "recent_logs": logs,
        "backup_status": get_backup_status(),
        "eras": [
            {"id": e["id"], "order": e["order"], "name": e["name"], "severity": e["severity"]}
            for e in sorted(SCENARIOS_MAP.values(), key=lambda x: x["order"])
        ],
    }
    _overview_cache_payload = result
    _overview_cache_ts = now
    return result


# ---------------------------------------------------------------------------
# Background Tasks: 1Hz Delta Broadcaster, Tick Loop & Warm-Standby Exporter
# ---------------------------------------------------------------------------
_trade_dirty_event = asyncio.Event()


async def run_autonomous_dummy_bot_trades(db: AsyncSession) -> None:
    """Execute balanced, position-aware DUMMY bot trades when load is light."""
    if not (market_engine.is_market_open and market_engine.ticks_enabled and market_engine.simulate_flow_enabled):
        return
    if ws_manager.active_count >= 50 or market_engine.last_orders_per_sec >= 15:
        return  # Yield 100% of DB/CPU capacity to live participants during event bursts

    bot_res = await db.execute(
        select(User)
        .where(
            User.cohort == "DUMMY",
            User.is_frozen == False,  # noqa: E712
            User.email.endswith("@dummy.genesis2026.in"),
        )
        .limit(150)
    )
    bots = bot_res.scalars().all()
    if not bots:
        return

    syms = list(market_engine.stocks.keys())
    sample_bots = random.sample(bots, k=min(3, len(bots)))
    sample_ids = [b.id for b in sample_bots]
    h_res = await db.execute(select(Holding).where(Holding.user_id.in_(sample_ids)))
    holdings_by_bot: dict[str, list[Holding]] = {}
    for h in h_res.scalars().all():
        holdings_by_bot.setdefault(h.user_id, []).append(h)

    for bot in sample_bots:
        bot_holdings = holdings_by_bot.get(bot.id, [])
        if bot_holdings and random.random() < 0.55:
            h = random.choice(bot_holdings)
            sym = h.symbol
            action = "SELL" if h.position_type == "LONG" else "COVER"
            qty = max(1, min(h.quantity, random.randint(1, max(1, h.quantity))))
        else:
            sym = random.choice(syms)
            # Counter-trend weight relative to current anchor keeps order flow unpredictable, never one-sided
            st = market_engine.stocks.get(sym)
            if st and st.current_price > st.anchor_price * 1.08:
                action = random.choices(["BUY", "SHORT"], weights=[35, 65])[0]
            elif st and st.current_price < st.anchor_price * 0.92:
                action = random.choices(["BUY", "SHORT"], weights=[65, 35])[0]
            else:
                action = random.choice(["BUY", "SHORT"])
            qty = random.randint(1, 5)
        try:
            await execute_trade(
                db=db,
                user=bot,
                symbol=sym,
                action=action,
                quantity=qty,
                client_order_id=f"bot-{uuid.uuid4().hex[:18]}",
            )
        except Exception:
            await db.rollback()


async def market_tick_loop() -> None:
    tick_count = 0
    while True:
        try:
            await asyncio.sleep(settings.TICK_INTERVAL_SECONDS)
            tick_count += 1
            _trade_dirty_event.clear()

            # P3 fix: At most 1 market update per second, sending changed fields only
            if market_engine.is_restoring:
                continue
            market_engine.step_jitter_if_enabled()
            if ws_manager.market_sockets:
                payload = market_engine.build_delta_tick_payload("PRICE_TICK")
                await ws_manager.broadcast_market(payload)
            else:
                market_engine.seq += 1
                market_engine.mark_dirty()

            if tick_count % 6 == 0 and not market_engine.is_restoring:
                async with AsyncSessionLocal() as db:
                    await run_autonomous_dummy_bot_trades(db)
                    await run_short_squeeze_supervisor(db)
                    # P6 fix: Recalculate admin telemetry every 12s (within 10-15s budget)
                    if tick_count % 12 == 0 and ws_manager.admin_sockets:
                        overview = await compute_admin_overview(db, force=True)
                        await ws_manager.broadcast_admin({"event": "ADMIN_TELEMETRY", "data": overview})
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.exception("Error in market_tick_loop: %s", exc)


@asynccontextmanager
async def lifespan(app: FastAPI):
    last_db_err: Exception | None = None
    for attempt in range(1, 9):
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
                await ensure_schema_migrations(conn)
            await seed_initial_data()
            last_db_err = None
            break
        except Exception as exc:
            last_db_err = exc
            if attempt < 8:
                logger.warning("Database not ready yet on startup attempt %d/8: %s", attempt, exc)
                await asyncio.sleep(1.5)
    if last_db_err is not None:
        raise last_db_err

    recovered = await startup_auto_recover()
    if recovered:
        logger.info("Startup auto-recovery applied: %s", recovered)

    tick_task = asyncio.create_task(market_tick_loop())
    snap_task = asyncio.create_task(snapshot_exporter_loop())
    logger.info("GENESIS 2026 Exchange Engine online (30 equities, 10 eras, 150 active bots)")
    try:
        yield
    finally:
        tick_task.cancel()
        snap_task.cancel()
        await asyncio.gather(tick_task, snap_task, return_exceptions=True)


app = FastAPI(
    title="GENESIS 2026 Virtual Stock Exchange",
    version="2.0.0",
    default_response_class=ORJSONResponse,
    lifespan=lifespan,
    docs_url="/docs" if settings.ENVIRONMENT == "test" else None,
    redoc_url="/redoc" if settings.ENVIRONMENT == "test" else None,
    openapi_url="/openapi.json" if settings.ENVIRONMENT == "test" else None,
)

raw_cors = (settings.CORS_ORIGINS or "").strip()
if raw_cors == "*":
    if settings.ENVIRONMENT == "test":
        origins = ["*"]
    else:
        logger.warning("Ignoring wildcard CORS_ORIGINS='*' outside test environment; restricting to same-origin.")
        origins = []
else:
    origins = [o.strip().rstrip("/") for o in raw_cors.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=bool(origins and origins != ["*"]),
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Admin-Secret", "X-Sync-Secret"],
)


# ---------------------------------------------------------------------------
# Health Check
# ---------------------------------------------------------------------------
@app.get("/health")
async def health_check():
    return {
        "status": "ok",
        "uptime_sec": round(time.time() - START_TIME, 1),
        "active_sockets": ws_manager.active_count,
        "seq": market_engine.seq,
        "is_market_open": market_engine.is_market_open,
    }


# ---------------------------------------------------------------------------
# Pre-Registered Student Login (with Single-Use Code) & Rate-Limited Admin Auth
# ---------------------------------------------------------------------------
async def _notify_checkin_listeners(db: AsyncSession) -> None:
    """Signal Admin & active Semi-Admin Volunteer tabs immediately when verification queue changes."""
    payload = {"event": "CHECKIN_QUEUE_UPDATE"}
    await ws_manager.broadcast_admin(payload)
    sa_res = await db.execute(
        select(User.id).where(User.is_semi_admin == True, User.is_frozen == False)  # noqa: E712
    )
    sa_ids = [r[0] for r in sa_res.fetchall()]
    if sa_ids:
        await asyncio.gather(*(ws_manager.send_to_user(uid, payload) for uid in sa_ids), return_exceptions=True)


@app.get("/api/v1/auth/test-access")
async def get_test_access_info():
    """Never expose dummy credentials or test codes on the login UI unless OPEN_TEST_ACCESS_CODE is explicitly set."""
    open_code = (settings.OPEN_TEST_ACCESS_CODE or "").strip().upper()
    if not open_code:
        return {"open_test_enabled": False}
    return {
        "open_test_enabled": True,
        "test_code": open_code,
    }


MAX_SELF_REGISTERED_REAL_USERS = 1600


@app.post("/api/v1/auth/request-code")
async def request_verification_code(
    body: RequestVerificationCodeRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Allow an attendee on the login screen with @vitbhopal.ac.in email to join the Volunteer/Admin verification queue."""
    email = body.email
    reg_no = body.registration_no
    client_ip = get_client_key(request)
    ip_key = f"req_code:{client_ip}"
    reg_key = f"req_code_reg:{reg_no}"
    create_key = f"req_code_create:{client_ip}"
    request_code_ip_limiter.check_or_raise(ip_key)
    request_code_reg_limiter.check_or_raise(reg_key)

    dummy_demo_reg = (settings.DUMMY_DEMO_REG_NO or "").strip().upper()
    if (
        email.endswith("@dummy.genesis2026.in")
        or reg_no.startswith("25DMY")
        or reg_no.startswith("25STR")
        or reg_no == "24BCE9001"
        or (dummy_demo_reg and reg_no == dummy_demo_reg)
    ):
        request_code_ip_limiter.record_failure(ip_key)
        raise HTTPException(
            status_code=403,
            detail="Bot or dummy demo accounts cannot request volunteer verification codes.",
        )

    u_reg = (await db.execute(select(User).where(User.registration_no == reg_no))).scalar_one_or_none()
    u_email = (await db.execute(select(User).where(func.lower(User.email) == email))).scalar_one_or_none()
    if u_reg is not None and u_email is not None and u_reg.id != u_email.id:
        request_code_ip_limiter.record_failure(ip_key)
        raise HTTPException(
            status_code=409,
            detail="Registration number and university email belong to different accounts.",
        )
    if u_reg is not None and u_reg.email.lower() != email:
        request_code_ip_limiter.record_failure(ip_key)
        raise HTTPException(
            status_code=401,
            detail="Email does not match the registered account for this Registration Number.",
        )
    if u_email is not None and u_email.registration_no != reg_no:
        request_code_ip_limiter.record_failure(ip_key)
        raise HTTPException(
            status_code=409,
            detail="This university email is already linked to a different Registration Number.",
        )

    now = datetime.now(timezone.utc)
    user = u_reg or u_email
    if user is not None:
        if user.cohort != "REAL" or user.role != "PARTICIPANT":
            raise HTTPException(status_code=403, detail="Administrative or bot accounts cannot check in here.")
        if body.full_name and body.full_name.strip() and not user.full_name:
            user.full_name = body.full_name.strip()
        user.verification_requested_at = now
        request_code_reg_limiter.record_failure(reg_key)
    else:
        request_code_create_limiter.check_or_raise(create_key)
        real_total = (
            await db.execute(
                select(func.count(User.id)).where(User.cohort == "REAL", User.role == "PARTICIPANT")
            )
        ).scalar() or 0
        if real_total >= MAX_SELF_REGISTERED_REAL_USERS:
            raise HTTPException(
                status_code=403,
                detail="Self-registration capacity reached. Please check in directly at the Volunteer Desk.",
            )
        request_code_create_limiter.record_failure(create_key)
        request_code_reg_limiter.record_failure(reg_key)
        user = User(
            email=email,
            registration_no=reg_no,
            full_name=(body.full_name or "").strip() or reg_no,
            role="PARTICIPANT",
            cohort="REAL",
            status="APPROVED",
            is_frozen=False,
            verification_requested_at=now,
        )
        db.add(user)
        await db.flush()
        db.add(Wallet(
            user_id=user.id,
            cash_balance=d2(settings.STARTING_CASH),
            collateral_locked=Decimal("0.00"),
            total_credited=d2(settings.STARTING_CASH),
            topup_count=0,
        ))

    await db.commit()
    _invalidate_overview_cache()
    bump_ledger_version()
    await _notify_checkin_listeners(db)
    return {
        "status": "REQUESTED",
        "registration_no": user.registration_no,
        "email": user.email,
        "has_active_code": bool(user.login_code_hash),
        "message": "Verification requested! A GENESIS volunteer or check-in desk will issue your unique code shortly.",
    }


@app.post("/api/v1/auth/semi-admin-login")
async def semi_admin_login(
    body: SemiAdminLoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Sign in to an assigned Event Volunteer (Semi-Admin) Check-In Desk using official email + special volunteer code."""
    email = body.email
    client_ip = get_client_key(request)
    ip_key = f"sa_ip:{client_ip}"
    acct_key = f"sa_acct:{email}"
    semi_admin_code_limiter.check_or_raise(ip_key)
    semi_admin_code_limiter.check_or_raise(acct_key)

    user = (
        await db.execute(
            select(User).where(func.lower(User.email) == email).execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if (
        user is None
        or user.role != "PARTICIPANT"
        or user.is_frozen
        or not bool(getattr(user, "is_semi_admin", False))
        or not verify_login_code(body.volunteer_code, getattr(user, "semi_admin_code_hash", None))
    ):
        semi_admin_code_limiter.record_failure(ip_key)
        semi_admin_code_limiter.record_failure(acct_key)
        raise HTTPException(
            status_code=403,
            detail="Invalid volunteer email/code, or Semi-Admin access is currently paused by Main Admin.",
        )

    semi_admin_code_limiter.clear(ip_key)
    semi_admin_code_limiter.clear(acct_key)
    token = create_access_token(user.id, user.email, user.registration_no, "PARTICIPANT")
    portfolio = await compute_user_portfolio(db, user.id)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "email": user.email,
            "registration_no": user.registration_no,
            "full_name": user.full_name,
            "cohort": user.cohort,
            "role": "PARTICIPANT",
            "is_frozen": user.is_frozen,
            "is_semi_admin": True,
        },
        "portfolio": portfolio,
    }


@app.post("/api/v1/auth/login")
async def student_login(body: StudentLoginRequest, request: Request, db: AsyncSession = Depends(get_db)):
    email = body.email.strip().lower()
    reg_no = body.registration_no
    submitted_code = (body.login_code or "").strip().upper()
    open_code = (settings.OPEN_TEST_ACCESS_CODE or "").strip().upper()
    using_open_test_code = bool(open_code) and hmac.compare_digest(submitted_code, open_code)

    client_ip = get_client_key(request)
    rate_key = f"login:{reg_no}"
    ip_reg_key = f"login:{client_ip}:{reg_no}"
    ip_key = f"login_ip:{client_ip}"

    student_ip_reg_limiter.check_or_raise(ip_reg_key)
    student_ip_limiter.check_or_raise(ip_key)
    student_code_limiter.check_or_raise(rate_key)

    def _record_login_failure() -> None:
        student_ip_reg_limiter.record_failure(ip_reg_key)
        student_ip_limiter.record_failure(ip_key)
        student_code_limiter.record_failure(rate_key)

    dummy_demo_reg = (settings.DUMMY_DEMO_REG_NO or "").strip().upper()
    is_bot_identity = (
        email.endswith("@dummy.genesis2026.in")
        or ((reg_no.startswith("25DMY") or reg_no.startswith("25STR") or reg_no == "24BCE9001") and reg_no != dummy_demo_reg)
    )
    if is_bot_identity:
        _record_login_failure()
        raise HTTPException(
            status_code=403,
            detail="Bot or administrative accounts cannot sign in via student floor login.",
        )

    res_reg = await db.execute(select(User).where(User.registration_no == reg_no))
    user = res_reg.scalar_one_or_none()

    if user is None and using_open_test_code:
        # Open testing floor when explicitly enabled in .env
        res_em = await db.execute(select(User).where(func.lower(User.email) == email))
        existing_by_email = res_em.scalar_one_or_none()
        if existing_by_email is not None:
            _record_login_failure()
            raise HTTPException(
                status_code=409,
                detail="This email is already registered under a different Registration Number.",
            )
        new_user = User(
            email=email,
            registration_no=reg_no,
            full_name=(body.full_name or "").strip() or reg_no,
            role="PARTICIPANT",
            cohort="REAL",
            status="APPROVED",
            is_frozen=False,
        )
        try:
            db.add(new_user)
            await db.flush()
            db.add(Wallet(
                user_id=new_user.id,
                cash_balance=d2(settings.STARTING_CASH),
                collateral_locked=Decimal("0.00"),
                total_credited=d2(settings.STARTING_CASH),
                topup_count=0,
            ))
            await db.commit()
            user = new_user
            _invalidate_overview_cache()
        except IntegrityError:
            await db.rollback()
            res_retry = await db.execute(select(User).where(User.registration_no == reg_no))
            user = res_retry.scalar_one_or_none()
            if user is None:
                _record_login_failure()
                raise HTTPException(
                    status_code=409,
                    detail="Account registration conflict. Verify your email and registration number.",
                )

    if user is None:
        _record_login_failure()
        raise HTTPException(
            status_code=403,
            detail="Not on the pre-registered participant list. Click 'Request Verification Code' first or visit the volunteer desk.",
        )

    is_configured_dummy_demo = (
        user.cohort == "DUMMY"
        and user.role == "PARTICIPANT"
        and (bool((settings.DUMMY_DEFAULT_ACCESS_CODE or "").strip()) or using_open_test_code)
        and user.registration_no == dummy_demo_reg
    )
    if (user.cohort != "REAL" and not is_configured_dummy_demo) or user.role != "PARTICIPANT":
        _record_login_failure()
        raise HTTPException(
            status_code=403,
            detail="Bot or administrative accounts cannot sign in via student floor login.",
        )
    if user.email.lower() != email:
        _record_login_failure()
        raise HTTPException(
            status_code=401,
            detail="Email does not match the pre-registered account for this Registration Number.",
        )

    is_private_dummy_demo_code = (
        is_configured_dummy_demo
        and user.email.lower() == (settings.DUMMY_DEMO_EMAIL or "").strip().lower()
        and bool((settings.DUMMY_DEFAULT_ACCESS_CODE or "").strip())
        and hmac.compare_digest(submitted_code, settings.DUMMY_DEFAULT_ACCESS_CODE.strip().upper())
    )

    is_sqlite = db.bind.dialect.name == "sqlite" if db.bind else False
    async with _user_locks[user.id]:
        # populate_existing ensures we never read a stale cached login_code_hash from AsyncSession's identity map
        u_stmt = select(User).where(User.id == user.id).execution_options(populate_existing=True)
        if not is_sqlite:
            u_stmt = u_stmt.with_for_update()
        locked_user = (await db.execute(u_stmt)).scalar_one_or_none()
        if locked_user is None:
            _record_login_failure()
            raise HTTPException(
                status_code=401,
                detail="Invalid, missing, or already-used one-time access code. Request a code from a volunteer.",
            )

        if not using_open_test_code and not is_private_dummy_demo_code:
            if not verify_login_code(submitted_code, locked_user.login_code_hash):
                _record_login_failure()
                raise HTTPException(
                    status_code=401,
                    detail="Invalid, missing, or already-used one-time access code. Request a code from a volunteer.",
                )

            # Consume the one-time access code atomically with WHERE check before issuing JWT
            # Save as last_login_code_* so an explicit Sign Out restores re-entry with their verified code.
            expected_hash = locked_user.login_code_hash
            expected_enc = getattr(locked_user, "active_login_code_enc", None)
            upd_res = await db.execute(
                update(User)
                .where(User.id == locked_user.id, User.login_code_hash == expected_hash)
                .values(
                    login_code_hash=None,
                    active_login_code_enc=None,
                    last_login_code_hash=expected_hash,
                    last_login_code_enc=expected_enc,
                    semi_admin_issued_by=None,
                    login_code_issued_at=None,
                    verification_requested_at=None,
                )
            )
            if upd_res.rowcount != 1:
                await db.rollback()
                _record_login_failure()
                raise HTTPException(
                    status_code=401,
                    detail="Invalid, missing, or already-used one-time access code. Request a code from a volunteer.",
                )
            locked_user.login_code_hash = None
            locked_user.active_login_code_enc = None
            locked_user.last_login_code_hash = expected_hash
            locked_user.last_login_code_enc = expected_enc
            locked_user.semi_admin_issued_by = None
            locked_user.login_code_issued_at = None
            locked_user.verification_requested_at = None

        if body.full_name and body.full_name.strip() and not locked_user.full_name:
            locked_user.full_name = body.full_name.strip()

        w_check = await db.execute(select(Wallet.id).where(Wallet.user_id == locked_user.id))
        if w_check.scalar_one_or_none() is None:
            db.add(Wallet(
                user_id=locked_user.id,
                cash_balance=d2(settings.STARTING_CASH),
                collateral_locked=Decimal("0.00"),
                total_credited=d2(settings.STARTING_CASH),
                topup_count=0,
            ))

        await db.commit()
        student_ip_reg_limiter.clear(ip_reg_key)
        student_code_limiter.clear(rate_key)
        _invalidate_overview_cache()
        bump_ledger_version()

    token = create_access_token(locked_user.id, locked_user.email, locked_user.registration_no, "PARTICIPANT")
    portfolio = await compute_user_portfolio(db, locked_user.id)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": locked_user.id,
            "email": locked_user.email,
            "registration_no": locked_user.registration_no,
            "full_name": locked_user.full_name,
            "cohort": locked_user.cohort,
            "role": "PARTICIPANT",
            "is_frozen": locked_user.is_frozen,
            "is_semi_admin": bool(getattr(locked_user, "is_semi_admin", False)),
        },
        "portfolio": portfolio,
    }


@app.post("/api/v1/auth/logout")
async def student_logout(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Restore a verified participant's login pass on explicit Sign Out so they can log back in smoothly."""
    if user.role == "PARTICIPANT" and user.cohort == "REAL":
        async with _user_locks[user.id]:
            u_stmt = select(User).where(User.id == user.id).execution_options(populate_existing=True)
            locked = (await db.execute(u_stmt)).scalar_one_or_none()
            if locked is not None:
                if getattr(locked, "last_login_code_hash", None) and not locked.login_code_hash:
                    locked.login_code_hash = locked.last_login_code_hash
                    locked.active_login_code_enc = getattr(locked, "last_login_code_enc", None)
                    locked.login_code_issued_at = datetime.now(timezone.utc)
                elif not locked.login_code_hash and getattr(locked, "verification_requested_at", None) is None:
                    locked.verification_requested_at = datetime.now(timezone.utc)
                await db.commit()
                student_code_limiter.clear(f"login:{locked.registration_no}")
                student_ip_reg_limiter.clear_matching(f":{locked.registration_no}")
                _invalidate_overview_cache()
                bump_ledger_version()
                await _notify_checkin_listeners(db)
    return {"status": "LOGGED_OUT"}


@app.post("/api/v1/auth/admin-login")
async def admin_login(body: AdminLoginRequest, request: Request):
    client_key = get_client_key(request)
    if hmac.compare_digest(body.secret_key, settings.ADMIN_SECRET_KEY):
        admin_auth_limiter.clear(client_key)
        token = create_access_token("admin-root", "admin@genesis2026.in", "ADMIN", "ADMIN")
        return {"access_token": token, "token_type": "bearer", "role": "ADMIN"}
    admin_auth_limiter.check_or_raise(client_key)
    admin_auth_limiter.record_failure(client_key)
    raise HTTPException(status_code=403, detail="Invalid Admin Secret Key")


# ---------------------------------------------------------------------------
# Authoritative State Bootstrap & HTTP Polling Fallback
# ---------------------------------------------------------------------------
@app.get("/api/v1/bootstrap")
async def bootstrap_terminal(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    portfolio_read_limiter.check_or_raise(user.id)
    portfolio = await compute_user_portfolio(db, user.id)
    tx_res = await db.execute(
        select(Transaction)
        .where(Transaction.user_id == user.id)
        .order_by(desc(Transaction.created_at))
        .limit(40)
    )
    tx_list = [
        {
            "id": t.id,
            "symbol": t.symbol,
            "action": t.action,
            "quantity": t.quantity,
            "execution_price": float(t.execution_price),
            "total_amount": float(t.total_amount),
            "realized_pnl": float(t.realized_pnl),
            "created_at": t.created_at.isoformat(),
        }
        for t in tx_res.scalars().all()
    ]

    meta_bytes = orjson.dumps({
        "server_time_ms": int(time.time() * 1000),
        "seq": market_engine.seq,
        "is_market_open": market_engine.is_market_open,
        "ticks_enabled": market_engine.ticks_enabled,
        "volatility_regime": market_engine.volatility_regime,
        "simulate_flow_enabled": market_engine.simulate_flow_enabled,
        "active_era_id": market_engine.active_era_id,
        "active_scenario_name": market_engine.active_scenario_name,
        "active_headline": market_engine.active_headline,
        "event_feed": list(market_engine.event_feed),
        "chart_markers": list(market_engine.chart_markers),
        "user": {
            "id": user.id,
            "email": user.email,
            "registration_no": user.registration_no,
            "full_name": user.full_name,
            "cohort": getattr(user, "cohort", "REAL"),
            "is_frozen": user.is_frozen,
            "is_semi_admin": bool(getattr(user, "is_semi_admin", False)),
        },
        "portfolio": portfolio,
        "transactions": tx_list,
    })
    catalog_bytes = market_engine.get_bootstrap_catalog_json()
    combined = meta_bytes[:-1] + b',"stocks":' + catalog_bytes + b"}"
    return Response(content=combined, media_type="application/json")


@app.get("/api/v1/market/ticks")
async def poll_market_ticks(since_seq: int = Query(default=0)):
    """Cached HTTP Port 443 fallback when campus firewall blocks WSS upgrades."""
    return Response(
        content=market_engine.get_poll_ticks_json(since_seq),
        media_type="application/json",
        headers={"Cache-Control": "public, max-age=1"},
    )


@app.get("/api/v1/market/candles")
async def get_market_candles(since_ts: int = Query(default=0, ge=0)):
    """Return candle bars >= since_ts to seamlessly backfill chart gaps after reconnects."""
    return Response(
        content=market_engine.get_candles_since_json(since_ts),
        media_type="application/json",
        headers={"Cache-Control": "public, max-age=2"},
    )


# ---------------------------------------------------------------------------
# Trading & Portfolio Endpoints
# ---------------------------------------------------------------------------
@app.post("/api/v1/trade/order")
async def place_order(
    body: TradeOrderRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await execute_trade(
        db=db,
        user=user,
        symbol=body.symbol,
        action=body.action,
        quantity=body.quantity,
        client_order_id=body.client_order_id,
    )
    _trade_dirty_event.set()
    return result


@app.get("/api/v1/portfolio/me")
async def my_portfolio(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    portfolio_read_limiter.check_or_raise(user.id)
    portfolio = await compute_user_portfolio(db, user.id)
    portfolio["is_frozen"] = user.is_frozen
    portfolio["is_semi_admin"] = bool(getattr(user, "is_semi_admin", False))
    return portfolio


# ---------------------------------------------------------------------------
# Admin Command Center (Live Telemetry + Real-Time Student Push)
# ---------------------------------------------------------------------------
@app.get("/api/v1/admin/overview")
async def admin_overview(_admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    return await compute_admin_overview(db)


@app.get("/api/v1/admin/tally")
async def admin_cohort_tally(_admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    """Separate official tally & ledger export for Real Participants vs Dummy Bots."""
    overview = await compute_admin_overview(db)
    real_tally = [p for p in overview["participants"] if p["cohort"] == "REAL"]
    dummy_tally = [p for p in overview["participants"] if p["cohort"] == "DUMMY"]
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "summary": overview["cohort_summary"],
        "real_tally": real_tally,
        "dummy_tally": dummy_tally,
    }


@app.post("/api/v1/admin/users/import-real")
async def admin_import_real_users(
    body: BulkImportRealUsersRequest,
    _admin=Depends(verify_admin),
    db: AsyncSession = Depends(get_db),
):
    """Pre-register or upsert Real Participants and issue single-use access codes."""
    seen_regs: dict[str, str] = {}
    seen_emails: dict[str, str] = {}
    normalized_items: list[tuple[str, str, str]] = []

    for item in body.participants:
        email = item.email.strip().lower()
        reg_no = item.registration_no
        name_val = (item.full_name or reg_no).strip()
        if reg_no in seen_regs and seen_regs[reg_no] != email:
            raise HTTPException(
                status_code=409,
                detail=f"Duplicate registration {reg_no} in import with conflicting emails ({seen_regs[reg_no]} vs {email}).",
            )
        if email in seen_emails and seen_emails[email] != reg_no:
            raise HTTPException(
                status_code=409,
                detail=f"Duplicate email {email} in import assigned to multiple registrations ({seen_emails[email]} vs {reg_no}).",
            )
        if reg_no not in seen_regs:
            seen_regs[reg_no] = email
            seen_emails[email] = reg_no
            normalized_items.append((reg_no, email, name_val))

    created = 0
    updated = 0
    issued_codes: list[dict[str, str]] = []
    starting = d2(body.starting_cash)

    for reg_no, email, name_val in normalized_items:
        u_reg = (await db.execute(select(User).where(User.registration_no == reg_no))).scalar_one_or_none()
        u_email = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()

        if u_reg is not None and u_email is not None and u_reg.id != u_email.id:
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail=f"Conflict: {reg_no} and {email} are already registered to different accounts.",
            )

        user = u_reg or u_email
        if user is not None:
            user.email = email
            user.registration_no = reg_no
            if name_val and name_val != reg_no:
                user.full_name = name_val
            user.cohort = "REAL"
            user.status = "APPROVED"
            if body.issue_codes and not user.login_code_hash:
                raw_code = generate_one_time_code()
                user.login_code_hash = hash_login_code(raw_code)
                user.active_login_code_enc = encrypt_code(raw_code)
                user.semi_admin_issued_by = "MAIN_ADMIN"
                user.login_code_issued_at = datetime.now(timezone.utc)
                user.verification_requested_at = None
                issued_codes.append({
                    "registration_no": reg_no,
                    "email": email,
                    "full_name": user.full_name,
                    "login_code": raw_code,
                })
            updated += 1
        else:
            raw_code = generate_one_time_code() if body.issue_codes else None
            user = User(
                email=email,
                registration_no=reg_no,
                full_name=name_val,
                role="PARTICIPANT",
                cohort="REAL",
                status="APPROVED",
                is_frozen=False,
                login_code_hash=hash_login_code(raw_code) if raw_code else None,
                active_login_code_enc=encrypt_code(raw_code) if raw_code else None,
                semi_admin_issued_by="MAIN_ADMIN" if raw_code else None,
                login_code_issued_at=datetime.now(timezone.utc) if raw_code else None,
            )
            db.add(user)
            await db.flush()
            db.add(Wallet(
                user_id=user.id,
                cash_balance=starting,
                collateral_locked=Decimal("0.00"),
                total_credited=starting,
                topup_count=0,
            ))
            if raw_code:
                issued_codes.append({
                    "registration_no": reg_no,
                    "email": email,
                    "full_name": name_val,
                    "login_code": raw_code,
                })
            created += 1

    db.add(AdminAuditLog(
        action_type="IMPORT_REAL_USERS",
        details=f"Imported/updated REAL cohort (created={created}, updated={updated}, codes={len(issued_codes)})",
    ))
    await db.commit()
    invalidate_backup_cache()
    bump_ledger_version()
    _invalidate_overview_cache()
    return {
        "status": "IMPORTED",
        "created": created,
        "updated": updated,
        "issued_codes": issued_codes,
    }


@app.post("/api/v1/admin/user/{reg_no}/issue-code")
async def admin_issue_login_code(reg_no: str, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    try:
        clean_reg = _clean_reg_no(reg_no)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    user = (await db.execute(select(User).where(User.registration_no == clean_reg))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail=f"Student {clean_reg} not found")
    dummy_demo_reg = (settings.DUMMY_DEMO_REG_NO or "").strip().upper()
    is_demo_dummy = user.cohort == "DUMMY" and (
        user.registration_no == dummy_demo_reg or not user.email.endswith("@dummy.genesis2026.in")
    )
    if (user.cohort != "REAL" and not is_demo_dummy) or user.role != "PARTICIPANT":
        raise HTTPException(status_code=400, detail="One-time codes cannot be issued for autonomous market bots")

    raw_code = generate_one_time_code()
    user.login_code_hash = hash_login_code(raw_code)
    user.active_login_code_enc = encrypt_code(raw_code)
    user.semi_admin_issued_by = "MAIN_ADMIN"
    user.login_code_issued_at = datetime.now(timezone.utc)
    user.verification_requested_at = None
    db.add(AdminAuditLog(
        action_type="ISSUE_LOGIN_CODE",
        target_user_id=user.id,
        details=f"Issued fresh one-time login code for {clean_reg}",
    ))
    await db.commit()
    student_code_limiter.clear(f"login:{clean_reg}")
    student_ip_reg_limiter.clear_matching(f":{clean_reg}")
    bump_ledger_version()
    _invalidate_overview_cache()
    await _notify_checkin_listeners(db)
    return {
        "registration_no": clean_reg,
        "email": user.email,
        "full_name": user.full_name,
        "login_code": raw_code,
    }


@app.delete("/api/v1/admin/user/{reg_no}")
async def admin_delete_user(
    reg_no: str,
    _admin=Depends(verify_admin),
    db: AsyncSession = Depends(get_db),
):
    """Remove a REAL test/participant account cleanly so they can re-register from scratch."""
    try:
        clean_reg = _clean_reg_no(reg_no)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    user = (await db.execute(select(User).where(User.registration_no == clean_reg))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail=f"Participant {clean_reg} not found")
    if user.role != "PARTICIPANT" or user.cohort != "REAL":
        raise HTTPException(status_code=400, detail="Only REAL participant accounts can be removed here")

    await db.execute(delete(Transaction).where(Transaction.user_id == user.id))
    await db.execute(delete(Holding).where(Holding.user_id == user.id))
    await db.execute(delete(Wallet).where(Wallet.user_id == user.id))
    await db.execute(delete(User).where(User.id == user.id))
    db.add(AdminAuditLog(
        action_type="DELETE_PARTICIPANT",
        details=f"Removed test/participant {clean_reg} ({user.email})",
    ))
    await db.commit()
    student_code_limiter.clear(f"login:{clean_reg}")
    student_ip_reg_limiter.clear_matching(f":{clean_reg}")
    invalidate_backup_cache()
    bump_ledger_version()
    _invalidate_overview_cache()
    await _notify_checkin_listeners(db)
    return {"status": "DELETED", "registration_no": clean_reg}


@app.post("/api/v1/admin/semi-admin/assign")
async def admin_assign_semi_admin(
    body: SemiAdminAssignRequest,
    _admin=Depends(verify_admin),
    db: AsyncSession = Depends(get_db),
):
    """Assign volunteer Semi-Admin onboarding access & special volunteer code to an official email."""
    email = body.email
    reg_no = body.registration_no
    name_val = (body.full_name or reg_no).strip()

    u_reg = (await db.execute(select(User).where(User.registration_no == reg_no))).scalar_one_or_none()
    u_email = (await db.execute(select(User).where(func.lower(User.email) == email))).scalar_one_or_none()
    if u_reg is not None and u_email is not None and u_reg.id != u_email.id:
        raise HTTPException(
            status_code=409,
            detail=f"Conflict: {reg_no} and {email} belong to different accounts.",
        )

    user = u_reg or u_email
    raw_sa_code = generate_one_time_code(8)
    if user is not None:
        if user.cohort != "REAL" or user.role != "PARTICIPANT":
            raise HTTPException(status_code=400, detail="Only REAL participant accounts can hold Semi-Admin access.")
        user.email = email
        user.registration_no = reg_no
        if name_val and name_val != reg_no:
            user.full_name = name_val
        user.is_semi_admin = True
        user.semi_admin_code_hash = hash_login_code(raw_sa_code)
        user.semi_admin_code_enc = encrypt_code(raw_sa_code)
    else:
        user = User(
            email=email,
            registration_no=reg_no,
            full_name=name_val,
            role="PARTICIPANT",
            cohort="REAL",
            status="APPROVED",
            is_frozen=False,
            is_semi_admin=True,
            semi_admin_code_hash=hash_login_code(raw_sa_code),
            semi_admin_code_enc=encrypt_code(raw_sa_code),
        )
        db.add(user)
        await db.flush()
        db.add(Wallet(
            user_id=user.id,
            cash_balance=d2(settings.STARTING_CASH),
            collateral_locked=Decimal("0.00"),
            total_credited=d2(settings.STARTING_CASH),
            topup_count=0,
        ))

    db.add(AdminAuditLog(
        action_type="SEMI_ADMIN_ASSIGN",
        target_user_id=user.id,
        details=f"Granted Semi-Admin onboarding access to {email} ({user.registration_no})",
    ))
    await db.commit()
    semi_admin_code_limiter.clear(f"sa_acct:{email}")
    bump_ledger_version()
    _invalidate_overview_cache()
    market_engine.bump_account_event()
    await ws_manager.send_to_user(user.id, {
        "event": "SEMI_ADMIN_STATUS",
        "is_semi_admin": True,
        "message": "Volunteer Semi-Admin access granted by Main Admin.",
    })
    return {
        "user_id": user.id,
        "email": user.email,
        "registration_no": user.registration_no,
        "full_name": user.full_name,
        "is_semi_admin": True,
        "semi_admin_code": raw_sa_code,
    }


@app.post("/api/v1/admin/semi-admin/{reg_no}/toggle")
async def admin_toggle_semi_admin(
    reg_no: str,
    body: SemiAdminToggleRequest,
    _admin=Depends(verify_admin),
    db: AsyncSession = Depends(get_db),
):
    """Pause (revoke to normal participant) or resume Semi-Admin volunteer access live without page refresh."""
    try:
        clean_reg = _clean_reg_no(reg_no)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    user = (await db.execute(select(User).where(User.registration_no == clean_reg))).scalar_one_or_none()
    if user is None or user.role != "PARTICIPANT" or user.cohort != "REAL":
        raise HTTPException(status_code=404, detail=f"Volunteer participant {clean_reg} not found")

    user.is_semi_admin = body.active
    new_code: str | None = None
    if body.regenerate_code or (body.active and not user.semi_admin_code_hash):
        new_code = generate_one_time_code(8)
        user.semi_admin_code_hash = hash_login_code(new_code)
        user.semi_admin_code_enc = encrypt_code(new_code)

    db.add(AdminAuditLog(
        action_type="SEMI_ADMIN_RESUME" if body.active else "SEMI_ADMIN_PAUSE",
        target_user_id=user.id,
        details=f"{'Resumed' if body.active else 'Paused -> Normal Participant'} Semi-Admin for {clean_reg}",
    ))
    await db.commit()
    semi_admin_code_limiter.clear(f"sa_acct:{user.email.lower()}")
    bump_ledger_version()
    _invalidate_overview_cache()
    market_engine.bump_account_event()
    await ws_manager.send_to_user(user.id, {
        "event": "SEMI_ADMIN_STATUS",
        "is_semi_admin": body.active,
        "message": (
            "Volunteer Semi-Admin access resumed by Main Admin!"
            if body.active
            else "Volunteer Semi-Admin access paused by Main Admin — operating as normal participant."
        ),
    })
    return {
        "registration_no": clean_reg,
        "email": user.email,
        "is_semi_admin": body.active,
        "semi_admin_code": new_code or decrypt_code(getattr(user, "semi_admin_code_enc", None)),
    }


@app.get("/api/v1/semi-admin/queue")
async def semi_admin_checkin_queue(
    volunteer: User = Depends(verify_semi_admin),
    db: AsyncSession = Depends(get_db),
):
    """Live participant check-in & verification request queue scoped strictly to onboarding volunteers."""
    res = await db.execute(
        select(User).where(User.role == "PARTICIPANT", User.cohort == "REAL")
    )
    users = res.scalars().all()
    items = []
    for u in users:
        req_ts = getattr(u, "verification_requested_at", None)
        has_code = bool(getattr(u, "login_code_hash", None))
        if req_ts is None and not has_code:
            continue
        issued_by = getattr(u, "semi_admin_issued_by", None)
        items.append({
            "user_id": u.id,
            "registration_no": u.registration_no,
            "email": u.email,
            "full_name": u.full_name,
            "verification_requested_at": req_ts.isoformat() if req_ts else None,
            "has_active_code": has_code,
            "issued_by": issued_by,
            # Volunteers only see unredeemed codes that they themselves issued (Main Admin retains all codes)
            "my_issued_code": (
                decrypt_code(getattr(u, "active_login_code_enc", None))
                if has_code and issued_by == volunteer.email
                else None
            ),
        })
    items.sort(key=lambda r: (bool(r["has_active_code"]), r["verification_requested_at"] or ""))
    return {
        "volunteer": {
            "email": volunteer.email,
            "registration_no": volunteer.registration_no,
            "full_name": volunteer.full_name,
            "is_semi_admin": True,
        },
        "queue": items,
    }


@app.post("/api/v1/semi-admin/issue-code")
async def semi_admin_issue_student_code(
    body: SemiAdminIssueCodeRequest,
    volunteer: User = Depends(verify_semi_admin),
    db: AsyncSession = Depends(get_db),
):
    """Issue a unique single-use participant check-in code (Volunteer / Semi-Admin onboarding only)."""
    email = body.email
    reg_no = body.registration_no
    name_val = (body.full_name or reg_no).strip()

    dummy_demo_reg = (settings.DUMMY_DEMO_REG_NO or "").strip().upper()
    if (
        email.endswith("@dummy.genesis2026.in")
        or reg_no.startswith("25DMY")
        or reg_no.startswith("25STR")
        or reg_no == "24BCE9001"
        or (dummy_demo_reg and reg_no == dummy_demo_reg)
    ):
        raise HTTPException(status_code=403, detail="Semi-Admins can only onboard REAL event participants.")

    u_reg = (await db.execute(select(User).where(User.registration_no == reg_no))).scalar_one_or_none()
    u_email = (await db.execute(select(User).where(func.lower(User.email) == email))).scalar_one_or_none()
    if u_reg is not None and u_email is not None and u_reg.id != u_email.id:
        raise HTTPException(
            status_code=409,
            detail=f"Conflict: {reg_no} and {email} belong to different accounts.",
        )

    user = u_reg or u_email
    raw_code = generate_one_time_code()
    now = datetime.now(timezone.utc)
    if user is not None:
        if user.cohort != "REAL" or user.role != "PARTICIPANT":
            raise HTTPException(status_code=403, detail="Cannot issue volunteer check-in code for non-participant account.")
        if user.email.lower() != email or user.registration_no != reg_no:
            raise HTTPException(
                status_code=409,
                detail="Registered email / registration number mismatch for this participant.",
            )
        if name_val and name_val != reg_no and not user.full_name:
            user.full_name = name_val
        user.login_code_hash = hash_login_code(raw_code)
        user.active_login_code_enc = encrypt_code(raw_code)
        user.last_login_code_hash = None
        user.last_login_code_enc = None
        user.semi_admin_issued_by = volunteer.email
        user.login_code_issued_at = now
        user.verification_requested_at = None
    else:
        user = User(
            email=email,
            registration_no=reg_no,
            full_name=name_val,
            role="PARTICIPANT",
            cohort="REAL",
            status="APPROVED",
            is_frozen=False,
            login_code_hash=hash_login_code(raw_code),
            active_login_code_enc=encrypt_code(raw_code),
            semi_admin_issued_by=volunteer.email,
            login_code_issued_at=now,
        )
        db.add(user)
        await db.flush()
        db.add(Wallet(
            user_id=user.id,
            cash_balance=d2(settings.STARTING_CASH),
            collateral_locked=Decimal("0.00"),
            total_credited=d2(settings.STARTING_CASH),
            topup_count=0,
        ))

    db.add(AdminAuditLog(
        action_type="SEMI_ADMIN_ISSUE_CODE",
        target_user_id=user.id,
        details=f"Volunteer {volunteer.email} issued one-time code for {reg_no}",
    ))
    await db.commit()
    student_code_limiter.clear(f"login:{reg_no}")
    student_ip_reg_limiter.clear_matching(f":{reg_no}")
    bump_ledger_version()
    _invalidate_overview_cache()
    await _notify_checkin_listeners(db)
    return {
        "registration_no": user.registration_no,
        "email": user.email,
        "full_name": user.full_name,
        "login_code": raw_code,
        "issued_by": volunteer.email,
    }


@app.patch("/api/v1/admin/user/cohort")
async def admin_set_user_cohort(
    body: CohortUpdateRequest,
    _admin=Depends(verify_admin),
    db: AsyncSession = Depends(get_db),
):
    clean_reg = body.registration_no
    res = await db.execute(select(User).where(User.registration_no == clean_reg))
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail=f"User {clean_reg} not found")
    user.cohort = body.cohort
    db.add(AdminAuditLog(
        action_type="COHORT_UPDATE",
        target_user_id=user.id,
        details=f"Moved {clean_reg} to cohort={body.cohort}",
    ))
    await db.commit()
    bump_ledger_version()
    _invalidate_overview_cache()
    return {"registration_no": clean_reg, "cohort": user.cohort}


@app.get("/api/v1/admin/user/{reg_no}")
async def admin_user_lookup(reg_no: str, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    try:
        clean_reg = _clean_reg_no(reg_no)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    res = await db.execute(select(User).where(User.registration_no == clean_reg))
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail=f"Registration {clean_reg} not found")

    portfolio = await compute_user_portfolio(db, user.id)
    tx_res = await db.execute(
        select(Transaction).where(Transaction.user_id == user.id).order_by(desc(Transaction.created_at)).limit(50)
    )
    return {
        "user": {
            "id": user.id,
            "email": user.email,
            "registration_no": user.registration_no,
            "full_name": user.full_name,
            "cohort": getattr(user, "cohort", "REAL"),
            "is_frozen": user.is_frozen,
            "has_active_code": bool(getattr(user, "login_code_hash", None)),
        },
        "portfolio": portfolio,
        "transactions": [
            {
                "id": t.id,
                "symbol": t.symbol,
                "action": t.action,
                "quantity": t.quantity,
                "execution_price": float(t.execution_price),
                "total_amount": float(t.total_amount),
                "realized_pnl": float(t.realized_pnl),
                "created_at": t.created_at.isoformat(),
            }
            for t in tx_res.scalars().all()
        ],
    }


@app.post("/api/v1/admin/topup")
async def admin_topup(body: TopupRequest, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    clean_reg = body.registration_no
    res = await db.execute(select(User).where(User.registration_no == clean_reg))
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail=f"Student {clean_reg} not registered yet")

    amt = d2(body.amount)
    is_sqlite = db.bind.dialect.name == "sqlite" if db.bind else False
    # Bug 6 fix: Serialize topups & trades with per-user asyncio lock + row FOR UPDATE lock
    async with _user_locks[user.id]:
        w_stmt = select(Wallet).where(Wallet.user_id == user.id)
        if not is_sqlite:
            w_stmt = w_stmt.with_for_update()
        wallet = (await db.execute(w_stmt)).scalar_one_or_none()
        if wallet is None:
            raise HTTPException(status_code=404, detail="Wallet not initialized")

        wallet.cash_balance = d2(wallet.cash_balance + amt)
        wallet.total_credited = d2(wallet.total_credited + amt)
        wallet.topup_count += 1
        new_cash = float(wallet.cash_balance)

        db.add(AdminAuditLog(
            action_type="CASH_TOPUP",
            target_user_id=user.id,
            details=f"Credited +₹{amt} to {clean_reg} ({body.note})",
        ))
        await db.commit()
        bump_ledger_version()
        market_engine.bump_account_event()
        _invalidate_overview_cache()
        portfolio = await compute_user_portfolio(db, user.id)

    delivered = await ws_manager.send_to_user(user.id, {
        "event": "CASH_TOPUP",
        "amount": float(amt),
        "message": f"Admin credited +₹{float(amt):,.2f} to your trading wallet!",
        "portfolio": portfolio,
    })

    return {
        "status": "TOPUP_SUCCESS",
        "registration_no": clean_reg,
        "credited_amount": float(amt),
        "new_cash_balance": new_cash,
        "ws_delivered_tabs": delivered,
    }


@app.post("/api/v1/admin/user/freeze")
async def admin_freeze_user(body: FreezeUserRequest, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    clean_reg = body.registration_no
    res = await db.execute(select(User).where(User.registration_no == clean_reg))
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail=f"Student {clean_reg} not found")

    user.is_frozen = body.is_frozen
    state_label = "FROZEN" if body.is_frozen else "UNFROZEN"
    db.add(AdminAuditLog(
        action_type="ACCOUNT_STATUS",
        target_user_id=user.id,
        details=f"Set account {clean_reg} -> {state_label}",
    ))
    await db.commit()
    bump_ledger_version()
    market_engine.bump_account_event()
    _invalidate_overview_cache()

    await ws_manager.send_to_user(user.id, {
        "event": "ACCOUNT_STATUS",
        "is_frozen": body.is_frozen,
        "message": "Your trading account was frozen by Admin." if body.is_frozen else "Your trading account has been restored by Admin.",
    })
    return {"registration_no": clean_reg, "is_frozen": body.is_frozen}


@app.post("/api/v1/admin/scenario/trigger")
async def admin_trigger_era(body: TriggerEraRequest, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    try:
        era = market_engine.trigger_era(body.era_id)
    except ValueError as exc:
        msg = str(exc)
        status_code = 409 if "already been triggered" in msg else 400
        raise HTTPException(status_code=status_code, detail=msg) from exc

    stocks_res = await db.execute(select(Stock))
    for srow in stocks_res.scalars().all():
        if srow.symbol in market_engine.stocks:
            st = market_engine.stocks[srow.symbol]
            srow.current_price = d2(st.current_price)
            srow.anchor_price = d2(st.anchor_price)

    ms_res = await db.execute(select(MarketSettings).where(MarketSettings.id == 1))
    ms = ms_res.scalar_one_or_none()
    if ms:
        ms.active_era_id = market_engine.active_era_id
        ms.active_scenario_name = market_engine.active_scenario_name
        ms.active_headline = market_engine.active_headline

    db.add(AdminAuditLog(action_type="ERA_TRIGGER", details=f"Triggered {era['name']}"))
    await db.commit()
    _invalidate_overview_cache()

    liquidations = await run_short_squeeze_supervisor(db)
    payload = market_engine.build_tick_payload("ERA_SHOCK")
    await ws_manager.broadcast_market(payload)

    return {
        "status": "ERA_APPLIED",
        "era": era["name"],
        "headline": era["headline"],
        "liquidations_triggered": len(liquidations),
    }


@app.post("/api/v1/admin/whale")
async def admin_inject_whale(body: WhaleOrderRequest, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    try:
        res = market_engine.inject_whale(body.symbol.upper(), body.side.upper(), body.quantity)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    db.add(AdminAuditLog(
        action_type="WHALE_ORDER",
        details=f"{body.side} {body.quantity} {body.symbol} (₹{res['before']} -> ₹{res['after']})",
    ))
    await db.commit()
    _invalidate_overview_cache()
    await ws_manager.broadcast_market(market_engine.build_tick_payload("WHALE_ALERT"))
    return res


@app.post("/api/v1/admin/price-override")
async def admin_price_override(body: PriceOverrideRequest, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    sym = body.symbol.upper()
    if sym not in market_engine.stocks:
        raise HTTPException(status_code=404, detail="Stock not found")
    new_p = market_engine.stocks[sym].force_price(body.target_price)
    market_engine.mark_dirty()
    db.add(AdminAuditLog(action_type="PRICE_OVERRIDE", details=f"Forced {sym} to ₹{new_p}"))
    await db.commit()
    _invalidate_overview_cache()
    await ws_manager.broadcast_market(market_engine.build_delta_tick_payload("PRICE_TICK"))
    return {"symbol": sym, "price": new_p}


@app.patch("/api/v1/admin/market/pause")
async def admin_market_pause(body: MarketPauseRequest, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    market_engine.is_market_open = body.is_market_open
    market_engine.mark_dirty()
    ms_res = await db.execute(select(MarketSettings).where(MarketSettings.id == 1))
    ms = ms_res.scalar_one_or_none()
    if ms:
        ms.is_market_open = body.is_market_open
    db.add(AdminAuditLog(action_type="MARKET_STATUS", details=f"Market open={body.is_market_open}"))
    await db.commit()
    _invalidate_overview_cache()
    await ws_manager.broadcast_market(market_engine.build_tick_payload("MARKET_STATUS"))
    return {"is_market_open": market_engine.is_market_open}


@app.patch("/api/v1/admin/ticks/toggle")
async def admin_toggle_ticks(body: ToggleTicksRequest, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    market_engine.ticks_enabled = body.ticks_enabled
    market_engine.mark_dirty()
    ms_res = await db.execute(select(MarketSettings).where(MarketSettings.id == 1))
    ms = ms_res.scalar_one_or_none()
    if ms:
        ms.ticks_enabled = body.ticks_enabled
    await db.commit()
    _invalidate_overview_cache()
    await ws_manager.broadcast_market(market_engine.build_delta_tick_payload("PRICE_TICK"))
    return {"ticks_enabled": market_engine.ticks_enabled}


@app.post("/api/v1/admin/broadcast")
async def admin_broadcast_headline(body: BroadcastHeadlineRequest, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    market_engine.add_broadcast_event(body.headline)
    ms_res = await db.execute(select(MarketSettings).where(MarketSettings.id == 1))
    ms = ms_res.scalar_one_or_none()
    if ms:
        ms.active_headline = body.headline
    db.add(AdminAuditLog(action_type="GLOBAL_ALERT", details=body.headline))
    await db.commit()
    _invalidate_overview_cache()
    await ws_manager.broadcast_market(market_engine.build_tick_payload("GLOBAL_ALERT"))
    return {"active_headline": body.headline}


@app.post("/api/v1/admin/market/reset-prices")
async def admin_reset_market_prices(
    reset_real: bool = Query(default=False),
    _admin=Depends(verify_admin),
    db: AsyncSession = Depends(get_db),
):
    """Reset all 30 equities, clear bloated DUMMY bot holdings/wallets (and optionally REAL participants), and broadcast reset."""
    market_engine.reset_market_to_base()
    stocks_res = await db.execute(select(Stock))
    for srow in stocks_res.scalars().all():
        if srow.symbol in market_engine.stocks:
            st = market_engine.stocks[srow.symbol]
            srow.current_price = d2(st.current_price)
            srow.anchor_price = d2(st.anchor_price)

    dummy_ids_res = await db.execute(select(User.id).where(User.cohort == "DUMMY"))
    dummy_ids = {r[0] for r in dummy_ids_res.fetchall()}
    dummies_reset = 0
    if dummy_ids:
        await db.execute(delete(Holding).where(Holding.user_id.in_(dummy_ids)))
        await db.execute(delete(Transaction).where(Transaction.user_id.in_(dummy_ids)))
        dw_res = await db.execute(select(Wallet).where(Wallet.user_id.in_(dummy_ids)))
        for dw in dw_res.scalars().all():
            dw.cash_balance = d2(settings.STARTING_CASH)
            dw.collateral_locked = Decimal("0.00")
            dw.total_credited = d2(settings.STARTING_CASH)
            dw.topup_count = 0
            dummies_reset += 1

    real_reset = 0
    if reset_real:
        real_ids_res = await db.execute(
            select(User.id).where(User.role == "PARTICIPANT", User.cohort == "REAL")
        )
        real_ids = {r[0] for r in real_ids_res.fetchall()}
        if real_ids:
            await db.execute(delete(Holding).where(Holding.user_id.in_(real_ids)))
            await db.execute(delete(Transaction).where(Transaction.user_id.in_(real_ids)))
            rw_res = await db.execute(select(Wallet).where(Wallet.user_id.in_(real_ids)))
            for rw in rw_res.scalars().all():
                rw.cash_balance = d2(settings.STARTING_CASH)
                rw.collateral_locked = Decimal("0.00")
                rw.total_credited = d2(settings.STARTING_CASH)
                rw.topup_count = 0
                real_reset += 1

    ms_res = await db.execute(select(MarketSettings).where(MarketSettings.id == 1))
    ms = ms_res.scalar_one_or_none()
    if ms:
        ms.active_era_id = market_engine.active_era_id
        ms.active_scenario_name = market_engine.active_scenario_name
        ms.active_headline = market_engine.active_headline

    db.add(AdminAuditLog(
        action_type="MARKET_RESET_FULL" if reset_real else "MARKET_RESET_BASE",
        details=(
            f"Reset {len(market_engine.stocks)} stocks, wiped {dummies_reset} DUMMY bots"
            + (f", reset {real_reset} REAL participants" if reset_real else "")
        ),
    ))
    await db.commit()
    invalidate_backup_cache()
    bump_ledger_version()
    _invalidate_overview_cache()
    await ws_manager.broadcast_market(market_engine.build_reset_payload())
    request_background_backup(checkpoint=True)
    return {
        "status": "RESET_COMPLETE",
        "stocks_reset": len(market_engine.stocks),
        "dummies_reset": dummies_reset,
        "real_reset": real_reset,
    }


@app.patch("/api/v1/admin/volatility")
async def admin_set_volatility(body: VolatilityRegimeRequest, _admin=Depends(verify_admin), db: AsyncSession = Depends(get_db)):
    market_engine.set_volatility_regime(body.regime, body.simulate_flow)
    db.add(AdminAuditLog(
        action_type="VOLATILITY_REGIME",
        details=f"Set market regime={body.regime}, simulate_flow={body.simulate_flow}",
    ))
    await db.commit()
    _invalidate_overview_cache()
    await ws_manager.broadcast_market(market_engine.build_delta_tick_payload("PRICE_TICK"))
    return {"volatility_regime": body.regime, "simulate_flow": body.simulate_flow}


# ---------------------------------------------------------------------------
# System Snapshot & Warm-Standby Failover Endpoints
# ---------------------------------------------------------------------------
@app.get("/api/v1/system/snapshot")
async def system_snapshot(
    _auth=Depends(verify_sync_or_admin),
    db: AsyncSession = Depends(get_db),
):
    return await build_full_snapshot(db, incremental_tx=False)


@app.post("/api/v1/system/restore")
async def system_restore(
    snapshot: dict,
    confirm: bool = Query(default=False),
    force: bool = Query(default=False),
    replicate: bool = Query(default=False),
    _auth=Depends(verify_sync_or_admin),
    db: AsyncSession = Depends(get_db),
):
    try:
        from app.backup_manager import validate_snapshot_payload
        validate_snapshot_payload(snapshot)
    except SnapshotValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    is_standby_replication = bool(replicate and _auth.get("via") == "sync")
    real_count = (await db.execute(select(func.count()).select_from(User).where(User.cohort == "REAL"))).scalar_one()
    tx_count = (await db.execute(select(func.count()).select_from(Transaction))).scalar_one()
    if (real_count > 0 or tx_count > 0) and not confirm and not is_standby_replication:
        raise HTTPException(
            status_code=409,
            detail="Confirmation required before restoring over live accounts. A pre-restore backup will be saved first.",
        )

    try:
        res = await apply_snapshot_restore(
            db,
            snapshot,
            allow_downgrade=force or is_standby_replication,
            backup_first=not is_standby_replication,
        )
    except SnapshotValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SnapshotConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    _invalidate_overview_cache()
    await ws_manager.broadcast_market(market_engine.build_reset_payload())
    return res


@app.get("/api/v1/system/backup/status")
async def system_backup_status(_auth=Depends(verify_sync_or_admin)):
    return get_backup_status()


@app.post("/api/v1/system/backup/now")
async def system_backup_now(_admin=Depends(verify_admin)):
    result = await execute_full_backup_cycle(save_checkpoint=True, force=True)
    _invalidate_overview_cache()
    return {"backup": result, "status": get_backup_status()}


@app.post("/api/v1/system/backup/restore-supabase")
async def system_restore_from_supabase(
    confirm: bool = Query(default=False),
    force: bool = Query(default=False),
    _admin=Depends(verify_admin),
    db: AsyncSession = Depends(get_db),
):
    snap = await pull_latest_from_supabase()
    if not snap:
        raise HTTPException(
            status_code=404,
            detail="No snapshot found in Supabase Vault (check SUPABASE_DB_URL / SUPABASE_URL & SUPABASE_SERVICE_KEY).",
        )
    real_count = (await db.execute(select(func.count()).select_from(User).where(User.cohort == "REAL"))).scalar_one()
    tx_count = (await db.execute(select(func.count()).select_from(Transaction))).scalar_one()
    if (real_count > 0 or tx_count > 0) and not confirm:
        raise HTTPException(
            status_code=409,
            detail="Confirmation required before restoring from Supabase Vault over live accounts.",
        )

    try:
        res = await apply_snapshot_restore(db, snap, allow_downgrade=force, backup_first=True)
    except SnapshotValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SnapshotConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    _invalidate_overview_cache()
    await ws_manager.broadcast_market(market_engine.build_reset_payload())
    return {"source": "SUPABASE_VAULT", **res}


MAX_MARKET_SOCKETS = 2500
MAX_UNAUTH_MARKET_SOCKETS = 150
UNAUTH_MARKET_WS_TIMEOUT_SEC = 12.0


def _is_allowed_ws_origin(websocket: WebSocket) -> bool:
    """Reject cross-site WebSocket hijacking (CSWSH) when a browser Origin header is present."""
    origin = (websocket.headers.get("origin") or "").strip().rstrip("/")
    if not origin:
        return True
    parsed_origin = urlparse(origin)
    origin_netloc = parsed_origin.netloc.lower()
    host_header = (websocket.headers.get("host") or "").strip().lower()
    if origin_netloc and host_header and origin_netloc == host_header:
        return True
    if origin in origins:
        return True
    return False


# ---------------------------------------------------------------------------
# WebSockets (/ws/market & /ws/admin — Frame-based auth, zero keys in URLs)
# ---------------------------------------------------------------------------
@app.websocket("/ws/market")
async def market_websocket(websocket: WebSocket):
    if not _is_allowed_ws_origin(websocket):
        await websocket.close(code=1008, reason="Cross-site WebSocket origin rejected")
        return
    if "token" in websocket.query_params or "secret" in websocket.query_params:
        await websocket.close(code=1008, reason="Tokens must be sent in WebSocket auth frame, not URL query")
        return
    if ws_manager.active_count >= MAX_MARKET_SOCKETS:
        await websocket.close(code=1013, reason="Exchange WebSocket capacity reached")
        return
    unauth_count = sum(1 for uid in ws_manager.market_sockets.values() if uid is None)
    if unauth_count >= MAX_UNAUTH_MARKET_SOCKETS:
        await websocket.close(code=1013, reason="Authentication handshake queue busy; retry shortly")
        return

    await ws_manager.connect_market(websocket, user_id=None)
    try:
        await websocket.send_text(market_engine.get_snapshot_json())

        while True:
            is_unauth = ws_manager.market_sockets.get(websocket) is None
            raw = await asyncio.wait_for(
                websocket.receive_text(),
                timeout=UNAUTH_MARKET_WS_TIMEOUT_SEC if is_unauth else 120.0,
            )
            try:
                msg = json.loads(raw)
                mtype = msg.get("type")
                if mtype == "auth":
                    token = msg.get("token")
                    if not isinstance(token, str) or not token:
                        await websocket.send_text(dumps_json({"event": "AUTH_EXPIRED", "detail": "Missing token"}))
                        await websocket.close(code=4401, reason="Unauthorized")
                        break
                    try:
                        payload = decode_token(token)
                        uid = payload.get("sub")
                        exp_val = payload.get("exp")
                        exp_ts = float(exp_val) if exp_val is not None else None
                        if not uid:
                            raise HTTPException(status_code=401, detail="Invalid token")
                        ws_manager.bind_market_user(websocket, uid, exp_ts=exp_ts)
                        await websocket.send_text(dumps_json({"event": "AUTH_OK"}))
                    except HTTPException:
                        await websocket.send_text(dumps_json({
                            "event": "AUTH_EXPIRED",
                            "detail": "Session expired or invalid. Please sign in again.",
                        }))
                        await websocket.close(code=4401, reason="Token expired")
                        break
                elif mtype == "ping":
                    exp_ts = ws_manager.market_socket_exp.get(websocket)
                    if exp_ts is not None and time.time() > exp_ts:
                        await websocket.send_text(dumps_json({
                            "event": "AUTH_EXPIRED",
                            "detail": "Session expired. Please sign in again.",
                        }))
                        await websocket.close(code=4401, reason="Token expired")
                        break
                    await websocket.send_text(dumps_json({"type": "pong", "ts": int(time.time() * 1000)}))
                elif mtype == "resync" and ws_manager.market_sockets.get(websocket) is not None:
                    await websocket.send_text(market_engine.get_snapshot_json())
            except WebSocketDisconnect:
                raise
            except Exception:
                pass
    except asyncio.TimeoutError:
        try:
            if ws_manager.market_sockets.get(websocket) is None:
                await websocket.send_text(dumps_json({"event": "AUTH_EXPIRED", "detail": "WebSocket authentication timeout"}))
                await websocket.close(code=4401, reason="Authentication timeout")
            else:
                await websocket.close(code=1001, reason="Idle timeout")
        except Exception:
            pass
        ws_manager.disconnect_market(websocket)
    except WebSocketDisconnect:
        ws_manager.disconnect_market(websocket)
    except Exception:
        ws_manager.disconnect_market(websocket)


@app.websocket("/ws/admin")
async def admin_websocket(websocket: WebSocket):
    if not _is_allowed_ws_origin(websocket):
        await websocket.close(code=1008, reason="Cross-site WebSocket origin rejected")
        return
    if "secret" in websocket.query_params or "token" in websocket.query_params:
        await websocket.close(code=1008, reason="Admin credentials disallowed in URL")
        return

    await websocket.accept()
    client_host = get_ws_client_key(websocket)
    authorized = False
    try:
        raw_auth = await asyncio.wait_for(websocket.receive_text(), timeout=5.0)
        auth_msg = json.loads(raw_auth)
        if auth_msg.get("type") == "auth":
            tok = auth_msg.get("token")
            sec = auth_msg.get("secret")
            if isinstance(tok, str) and tok:
                try:
                    payload = decode_token(tok)
                    authorized = payload.get("role") == "ADMIN"
                except HTTPException:
                    authorized = False
            elif isinstance(sec, str) and sec:
                admin_auth_limiter.check_or_raise(client_host)
                if hmac.compare_digest(sec, settings.ADMIN_SECRET_KEY):
                    admin_auth_limiter.clear(client_host)
                    authorized = True
                else:
                    admin_auth_limiter.record_failure(client_host)
                    authorized = False
    except Exception:
        authorized = False

    if not authorized:
        try:
            await websocket.close(code=1008, reason="Unauthorized")
        except Exception:
            pass
        return

    await ws_manager.connect_admin(websocket)
    try:
        async with AsyncSessionLocal() as db:
            overview = await compute_admin_overview(db)
            await websocket.send_text(dumps_json({"event": "ADMIN_TELEMETRY", "data": overview}))

        while True:
            raw = await websocket.receive_text()
            if '"ping"' in raw:
                await websocket.send_text('{"type":"pong"}')
    except WebSocketDisconnect:
        ws_manager.disconnect_admin(websocket)
    except Exception:
        ws_manager.disconnect_admin(websocket)
