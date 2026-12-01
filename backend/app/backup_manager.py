"""GENESIS 2026 Multi-Tier Backup, Warm-Standby Sync & Supabase Cloud Vault Manager."""

import asyncio
from collections import deque
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from decimal import Decimal
import json
import logging
import os
from pathlib import Path
import ssl
import time
from typing import Any

import asyncpg
import httpx
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import AsyncSessionLocal
from app.market_engine import market_engine
from app.models import AdminAuditLog, Holding, MarketSettings, Stock, Transaction, User, Wallet
from app.trading import bump_ledger_version, d2, get_ledger_version
from app.ws_manager import dumps_json

settings = get_settings()
logger = logging.getLogger("genesis.backup")

_backup_trigger_event = asyncio.Event()
_force_checkpoint_flag = False
_last_checkpoint_ts = 0.0
_last_backed_up_ledger_version = -1
_last_backed_up_seq = -1
_cached_tx_rows: deque[dict[str, Any]] = deque(maxlen=10000)
_cached_tx_ids: set[str] = set()
_last_tx_watermark: datetime | None = None
_restore_lock = asyncio.Lock()
_last_pulled_primary_marker: tuple[str | None, int] | None = None


def invalidate_backup_cache() -> None:
    global _last_backed_up_ledger_version, _last_backed_up_seq, _last_tx_watermark
    _last_backed_up_ledger_version = -1
    _last_backed_up_seq = -1
    _last_tx_watermark = None
    _cached_tx_rows.clear()
    _cached_tx_ids.clear()


class SnapshotValidationError(ValueError):
    """Raised when an uploaded snapshot payload fails structural or integrity validation."""


class SnapshotConflictError(ValueError):
    """Raised when restoring a snapshot would unexpectedly downgrade newer state without confirmation."""


@dataclass
class BackupRuntimeStatus:
    snapshot_interval_sec: float
    local_dir: str
    local_latest_seq: int
    local_latest_at: str | None
    local_history_count: int
    standby_push_url: str
    standby_last_status: str
    standby_last_at: str | None
    standby_last_error: str | None
    primary_pull_url: str
    pull_last_status: str
    pull_last_at: str | None
    supabase_mode: str
    supabase_last_status: str
    supabase_last_seq: int
    supabase_last_at: str | None
    supabase_last_error: str | None


backup_status = BackupRuntimeStatus(
    snapshot_interval_sec=settings.SNAPSHOT_INTERVAL_SECONDS,
    local_dir=settings.BACKUP_DIR,
    local_latest_seq=0,
    local_latest_at=None,
    local_history_count=0,
    standby_push_url=settings.STANDBY_SYNC_URL,
    standby_last_status="DISABLED" if not settings.STANDBY_SYNC_URL else "PENDING",
    standby_last_at=None,
    standby_last_error=None,
    primary_pull_url=settings.PRIMARY_SYNC_URL,
    pull_last_status="DISABLED" if not settings.PRIMARY_SYNC_URL else "PENDING",
    pull_last_at=None,
    supabase_mode=(
        "DUAL"
        if settings.SUPABASE_DB_URL and settings.SUPABASE_URL and settings.SUPABASE_SERVICE_KEY
        else "POSTGRES_URI"
        if settings.SUPABASE_DB_URL
        else "HTTPS_REST"
        if settings.SUPABASE_URL and settings.SUPABASE_SERVICE_KEY
        else "DISABLED"
    ),
    supabase_last_status=(
        "PENDING"
        if (settings.SUPABASE_DB_URL or (settings.SUPABASE_URL and settings.SUPABASE_SERVICE_KEY))
        else "DISABLED"
    ),
    supabase_last_seq=0,
    supabase_last_at=None,
    supabase_last_error=None,
)


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def request_background_backup(checkpoint: bool = False) -> None:
    """Signal the background snapshot exporter to flush immediately without blocking HTTP requests."""
    global _force_checkpoint_flag
    if checkpoint:
        _force_checkpoint_flag = True
    _backup_trigger_event.set()


def _parse_iso_dt(value: str | None) -> datetime:
    if not value:
        return datetime.now(timezone.utc)
    try:
        dt = datetime.fromisoformat(value)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return datetime.now(timezone.utc)


def _serialize_tx(t: Transaction) -> dict[str, Any]:
    return {
        "id": t.id,
        "client_order_id": t.client_order_id,
        "user_id": t.user_id,
        "stock_id": t.stock_id,
        "symbol": t.symbol,
        "action": t.action,
        "quantity": t.quantity,
        "execution_price": str(t.execution_price),
        "total_amount": str(t.total_amount),
        "realized_pnl": str(t.realized_pnl),
        "created_at": t.created_at.isoformat() if t.created_at else _utc_iso(),
    }


async def build_full_snapshot(db: AsyncSession, incremental_tx: bool = True) -> dict[str, Any]:
    """Export authoritative ledger (users, wallets, holdings, incremental transactions) + RAM candles."""
    global _last_tx_watermark
    users_res = await db.execute(select(User))
    wallets_res = await db.execute(select(Wallet))
    holdings_res = await db.execute(select(Holding))

    if not incremental_tx or _last_tx_watermark is None:
        _cached_tx_rows.clear()
        _cached_tx_ids.clear()
        tx_res = await db.execute(
            select(Transaction).order_by(desc(Transaction.created_at)).limit(10000)
        )
        rows = list(reversed(tx_res.scalars().all()))
        for t in rows:
            if t.id not in _cached_tx_ids:
                _cached_tx_rows.append(_serialize_tx(t))
                _cached_tx_ids.add(t.id)
        if rows and rows[-1].created_at:
            _last_tx_watermark = rows[-1].created_at
    else:
        tx_res = await db.execute(
            select(Transaction)
            .where(Transaction.created_at >= _last_tx_watermark)
            .order_by(Transaction.created_at)
        )
        new_rows = tx_res.scalars().all()
        for t in new_rows:
            if t.id not in _cached_tx_ids:
                if len(_cached_tx_rows) == _cached_tx_rows.maxlen and _cached_tx_rows:
                    evicted = _cached_tx_rows[0]
                    _cached_tx_ids.discard(evicted["id"])
                _cached_tx_rows.append(_serialize_tx(t))
                _cached_tx_ids.add(t.id)
        if new_rows and new_rows[-1].created_at:
            _last_tx_watermark = new_rows[-1].created_at

    return {
        "schema_version": 2,
        "exported_at": _utc_iso(),
        "seq": market_engine.seq,
        "market_runtime": market_engine.export_runtime_state(),
        "users": [
            {
                "id": u.id,
                "email": u.email,
                "registration_no": u.registration_no,
                "full_name": u.full_name,
                "role": u.role,
                "cohort": getattr(u, "cohort", "REAL") or "REAL",
                "status": u.status,
                "is_frozen": u.is_frozen,
                "is_semi_admin": bool(getattr(u, "is_semi_admin", False)),
                "semi_admin_code_hash": getattr(u, "semi_admin_code_hash", None),
                "semi_admin_code_enc": getattr(u, "semi_admin_code_enc", None),
                "login_code_hash": getattr(u, "login_code_hash", None),
                "active_login_code_enc": getattr(u, "active_login_code_enc", None),
                "last_login_code_hash": getattr(u, "last_login_code_hash", None),
                "last_login_code_enc": getattr(u, "last_login_code_enc", None),
                "semi_admin_issued_by": getattr(u, "semi_admin_issued_by", None),
                "login_code_issued_at": u.login_code_issued_at.isoformat() if getattr(u, "login_code_issued_at", None) else None,
                "verification_requested_at": u.verification_requested_at.isoformat() if getattr(u, "verification_requested_at", None) else None,
            }
            for u in users_res.scalars().all()
        ],
        "wallets": [
            {
                "id": w.id,
                "user_id": w.user_id,
                "cash_balance": str(w.cash_balance),
                "collateral_locked": str(w.collateral_locked),
                "total_credited": str(w.total_credited),
                "topup_count": w.topup_count,
            }
            for w in wallets_res.scalars().all()
        ],
        "holdings": [
            {
                "id": h.id,
                "user_id": h.user_id,
                "stock_id": h.stock_id,
                "symbol": h.symbol,
                "position_type": h.position_type,
                "quantity": h.quantity,
                "avg_entry_price": str(h.avg_entry_price),
                "locked_collateral": str(getattr(h, "locked_collateral", Decimal("0.00")) or Decimal("0.00")),
            }
            for h in holdings_res.scalars().all()
        ],
        "transactions": list(_cached_tx_rows),
    }


def validate_snapshot_payload(snap: Any) -> None:
    """Strictly validate schema v2 snapshot before any DB state is touched."""
    if not isinstance(snap, dict):
        raise SnapshotValidationError("Snapshot payload must be a JSON object.")
    if snap.get("schema_version") != 2:
        raise SnapshotValidationError(f"Unsupported or missing schema_version (expected 2, got {snap.get('schema_version')!r}).")

    seq = snap.get("seq")
    if isinstance(seq, bool) or not isinstance(seq, int) or seq < 0:
        raise SnapshotValidationError("Snapshot 'seq' must be a non-negative integer.")

    exported_at = snap.get("exported_at")
    if not isinstance(exported_at, str) or not exported_at.strip():
        raise SnapshotValidationError("Snapshot missing valid 'exported_at' timestamp.")
    try:
        datetime.fromisoformat(exported_at)
    except Exception as exc:
        raise SnapshotValidationError("Snapshot 'exported_at' is not a valid ISO timestamp.") from exc

    market_runtime = snap.get("market_runtime")
    if not isinstance(market_runtime, dict) or not isinstance(market_runtime.get("stocks"), dict):
        raise SnapshotValidationError("Snapshot missing valid 'market_runtime.stocks' section.")

    users = snap.get("users")
    wallets = snap.get("wallets")
    holdings = snap.get("holdings")
    transactions = snap.get("transactions")
    if not all(isinstance(x, list) for x in (users, wallets, holdings, transactions)):
        raise SnapshotValidationError("Snapshot must contain list fields: 'users', 'wallets', 'holdings', 'transactions'.")
    if len(users) == 0:
        raise SnapshotValidationError("Snapshot contains zero users; refusing empty/corrupted restore.")

    valid_user_ids: set[str] = set()
    for idx, u in enumerate(users):
        if not isinstance(u, dict):
            raise SnapshotValidationError(f"Invalid user entry at index {idx}.")
        uid = u.get("id")
        email = u.get("email")
        reg = u.get("registration_no")
        role = u.get("role", "PARTICIPANT")
        if not isinstance(uid, str) or not uid.strip():
            raise SnapshotValidationError(f"User at index {idx} missing valid 'id'.")
        if not isinstance(email, str) or "@" not in email:
            raise SnapshotValidationError(f"User at index {idx} missing valid 'email'.")
        if not isinstance(reg, str) or not reg.strip():
            raise SnapshotValidationError(f"User at index {idx} missing valid 'registration_no'.")
        if role != "PARTICIPANT":
            raise SnapshotValidationError(f"Unauthorized user role {role!r} inside snapshot at index {idx}.")
        valid_user_ids.add(uid)

    for idx, w in enumerate(wallets):
        if not isinstance(w, dict):
            raise SnapshotValidationError(f"Invalid wallet entry at index {idx}.")
        if w.get("user_id") not in valid_user_ids:
            raise SnapshotValidationError(f"Wallet at index {idx} references unknown user_id.")
        try:
            cash = Decimal(str(w["cash_balance"]))
            collat = Decimal(str(w["collateral_locked"]))
            credited = Decimal(str(w["total_credited"]))
            topups = int(w["topup_count"])
        except Exception as exc:
            raise SnapshotValidationError(f"Wallet at index {idx} has malformed balance fields.") from exc
        if cash < 0 or collat < 0 or credited < 0 or topups < 0:
            raise SnapshotValidationError(f"Wallet at index {idx} has negative values.")

    for idx, h in enumerate(holdings):
        if not isinstance(h, dict):
            raise SnapshotValidationError(f"Invalid holding entry at index {idx}.")
        if h.get("user_id") not in valid_user_ids:
            raise SnapshotValidationError(f"Holding at index {idx} references unknown user_id.")
        pos_type = h.get("position_type")
        if pos_type not in ("LONG", "SHORT"):
            raise SnapshotValidationError(f"Holding at index {idx} has invalid position_type {pos_type!r}.")
        sym = h.get("symbol")
        if not isinstance(sym, str) or not sym.strip():
            raise SnapshotValidationError(f"Holding at index {idx} missing valid symbol.")
        try:
            qty = int(h["quantity"])
            avg_p = Decimal(str(h["avg_entry_price"]))
        except Exception as exc:
            raise SnapshotValidationError(f"Holding at index {idx} has malformed quantity/price.") from exc
        if qty <= 0 or avg_p <= 0:
            raise SnapshotValidationError(f"Holding at index {idx} must have positive quantity and entry price.")

    for idx, t in enumerate(transactions):
        if not isinstance(t, dict):
            raise SnapshotValidationError(f"Invalid transaction entry at index {idx}.")
        if not isinstance(t.get("client_order_id"), str) or not t.get("client_order_id"):
            raise SnapshotValidationError(f"Transaction at index {idx} missing client_order_id.")
        if t.get("user_id") not in valid_user_ids:
            raise SnapshotValidationError(f"Transaction at index {idx} references unknown user_id.")
        if t.get("action") not in ("BUY", "SELL", "SHORT", "COVER", "LIQUIDATE"):
            raise SnapshotValidationError(f"Transaction at index {idx} has invalid action.")


async def write_pre_restore_backup(db: AsyncSession) -> Path | None:
    """Save an emergency snapshot of live DB + RAM before applying any restore."""
    users_count = (await db.execute(select(func.count()).select_from(User))).scalar_one()
    if users_count == 0:
        return None
    snap = await build_full_snapshot(db, incremental_tx=False)
    backup_dir = Path(settings.BACKUP_DIR)
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
    target = backup_dir / f"pre_restore_{stamp}.json"
    tmp = backup_dir / f"pre_restore_{stamp}.json.tmp"
    tmp.write_bytes(dumps_json(snap).encode("utf-8"))
    os.replace(tmp, target)
    # Keep pre-restore safety backups bounded so disk never fills up
    old_pre = sorted(backup_dir.glob("pre_restore_*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    for stale in old_pre[5:]:
        stale.unlink(missing_ok=True)
    return target


async def check_snapshot_downgrade(db: AsyncSession, snap: dict[str, Any]) -> dict[str, Any] | None:
    """Detect whether restoring this snapshot is older than current live state."""
    snap_seq = int(snap.get("seq", 0))
    snap_dt = _parse_iso_dt(snap.get("exported_at"))

    latest_tx_dt = (await db.execute(select(func.max(Transaction.created_at)))).scalar_one_or_none()
    if latest_tx_dt is not None:
        if latest_tx_dt.tzinfo is None:
            latest_tx_dt = latest_tx_dt.replace(tzinfo=timezone.utc)
    newer_tx_count = 0
    if latest_tx_dt is not None and latest_tx_dt > snap_dt:
        newer_tx_count = (
            await db.execute(select(func.count()).select_from(Transaction).where(Transaction.created_at > snap_dt))
        ).scalar_one()

    snap_regs = {str(u.get("registration_no", "")).strip().upper() for u in snap.get("users", [])}
    db_real_regs = {
        r[0].strip().upper()
        for r in (await db.execute(select(User.registration_no).where(User.cohort == "REAL"))).fetchall()
    }
    missing_real = len(db_real_regs - snap_regs)

    # Seq check only applies when live engine has progressed meaningfully past the snapshot
    seq_older = snap_seq < market_engine.seq and (newer_tx_count > 0 or missing_real > 0 or (market_engine.seq - snap_seq) > 5)

    if newer_tx_count > 0 or missing_real > 0 or seq_older:
        return {
            "snap_seq": snap_seq,
            "current_seq": market_engine.seq,
            "newer_tx_count": newer_tx_count,
            "missing_real_users": missing_real,
            "snap_exported_at": snap.get("exported_at"),
        }
    return None


async def apply_snapshot_restore(
    db: AsyncSession,
    snap: dict[str, Any],
    *,
    allow_downgrade: bool = True,
    backup_first: bool = True,
) -> dict[str, Any]:
    """Pause trading, validate, optionally guard against older backups, commit DB first, then update RAM."""
    validate_snapshot_payload(snap)

    async with _restore_lock:
        if not allow_downgrade:
            conflict = await check_snapshot_downgrade(db, snap)
            if conflict is not None:
                raise SnapshotConflictError(
                    f"Snapshot (seq #{conflict['snap_seq']}) is older than current live state "
                    f"(seq #{conflict['current_seq']}, {conflict['newer_tx_count']} newer trades, "
                    f"{conflict['missing_real_users']} newer real students). Confirm override to restore."
                )

        if backup_first:
            await write_pre_restore_backup(db)

        prev_market_open = market_engine.is_market_open
        market_engine.is_restoring = True
        market_engine.is_market_open = False
        try:
            res = await _apply_snapshot_restore_db(db, snap, prev_market_open=prev_market_open)
            if "market_runtime" in snap:
                market_engine.restore_runtime_state(snap["market_runtime"])
            else:
                market_engine.is_market_open = prev_market_open
                market_engine.bump_account_event()
            return res
        except Exception:
            await db.rollback()
            market_engine.is_market_open = prev_market_open
            raise
        finally:
            market_engine.is_restoring = False


async def _apply_snapshot_restore_db(
    db: AsyncSession,
    snap: dict[str, Any],
    *,
    prev_market_open: bool,
) -> dict[str, Any]:
    runtime = snap.get("market_runtime") or {}
    runtime_stocks = runtime.get("stocks") or {}

    stocks_res = await db.execute(select(Stock))
    stock_by_sym = {s.symbol: s for s in stocks_res.scalars().all()}
    for sym, st_mem in market_engine.stocks.items():
        if sym in stock_by_sym:
            sdata = runtime_stocks.get(sym)
            if sdata and float(sdata.get("current_price", 0)) <= st_mem._max_sane_price():
                target_cur = st_mem._clamp_price(float(sdata["current_price"]))
                target_anc = st_mem._clamp_price(float(sdata.get("anchor_price", target_cur)))
            else:
                target_cur = st_mem.current_price
                target_anc = st_mem.anchor_price
            stock_by_sym[sym].current_price = d2(target_cur)
            stock_by_sym[sym].anchor_price = d2(target_anc)

    # Remap snapshot user_id -> existing DB user.id by id or registration_no/email (prevents dummy UUID conflicts)
    existing_users_res = await db.execute(select(User))
    all_existing_users = existing_users_res.scalars().all()
    by_id = {u.id: u for u in all_existing_users}
    by_reg = {u.registration_no.upper(): u for u in all_existing_users}
    by_email = {u.email.lower(): u for u in all_existing_users}
    user_id_map: dict[str, str] = {}
    restored_user_ids: set[str] = set()

    for udata in snap.get("users", []):
        old_id = udata["id"]
        reg_key = str(udata["registration_no"]).strip().upper()
        email_key = str(udata["email"]).strip().lower()
        target = by_id.get(old_id) or by_reg.get(reg_key) or by_email.get(email_key)
        if target is not None:
            target.is_frozen = bool(udata.get("is_frozen", False))
            target.status = udata.get("status", "APPROVED")
            target.role = "PARTICIPANT"
            if "is_semi_admin" in udata:
                target.is_semi_admin = bool(udata["is_semi_admin"])
            if "semi_admin_code_hash" in udata:
                target.semi_admin_code_hash = udata["semi_admin_code_hash"]
            if "semi_admin_code_enc" in udata:
                target.semi_admin_code_enc = udata["semi_admin_code_enc"]
            if udata.get("full_name"):
                target.full_name = udata["full_name"]
            if "cohort" in udata:
                target.cohort = udata["cohort"]
            if "login_code_hash" in udata:
                target.login_code_hash = udata["login_code_hash"]
            if "active_login_code_enc" in udata:
                target.active_login_code_enc = udata["active_login_code_enc"]
            if "last_login_code_hash" in udata:
                target.last_login_code_hash = udata["last_login_code_hash"]
            if "last_login_code_enc" in udata:
                target.last_login_code_enc = udata["last_login_code_enc"]
            if "semi_admin_issued_by" in udata:
                target.semi_admin_issued_by = udata["semi_admin_issued_by"]
            if "verification_requested_at" in udata:
                target.verification_requested_at = _parse_iso_dt(udata["verification_requested_at"]) if udata.get("verification_requested_at") else None
            user_id_map[old_id] = target.id
            restored_user_ids.add(target.id)
        else:
            new_u = User(
                id=old_id,
                email=email_key,
                registration_no=reg_key,
                full_name=udata.get("full_name", ""),
                role="PARTICIPANT",
                cohort=udata.get("cohort", "REAL"),
                status=udata.get("status", "APPROVED"),
                is_frozen=bool(udata.get("is_frozen", False)),
                is_semi_admin=bool(udata.get("is_semi_admin", False)),
                semi_admin_code_hash=udata.get("semi_admin_code_hash"),
                semi_admin_code_enc=udata.get("semi_admin_code_enc"),
                login_code_hash=udata.get("login_code_hash"),
                active_login_code_enc=udata.get("active_login_code_enc"),
                last_login_code_hash=udata.get("last_login_code_hash"),
                last_login_code_enc=udata.get("last_login_code_enc"),
                semi_admin_issued_by=udata.get("semi_admin_issued_by"),
                login_code_issued_at=_parse_iso_dt(udata["login_code_issued_at"]) if udata.get("login_code_issued_at") else None,
                verification_requested_at=_parse_iso_dt(udata["verification_requested_at"]) if udata.get("verification_requested_at") else None,
            )
            db.add(new_u)
            by_id[old_id] = new_u
            by_reg[reg_key] = new_u
            by_email[email_key] = new_u
            user_id_map[old_id] = old_id
            restored_user_ids.add(old_id)

    await db.flush()

    existing_wallets_res = await db.execute(select(Wallet))
    existing_wallets = {w.user_id: w for w in existing_wallets_res.scalars().all()}
    for wdata in snap.get("wallets", []):
        mapped_uid = user_id_map.get(wdata["user_id"], wdata["user_id"])
        restored_user_ids.add(mapped_uid)
        if mapped_uid in existing_wallets:
            w = existing_wallets[mapped_uid]
            w.cash_balance = Decimal(wdata["cash_balance"])
            w.collateral_locked = Decimal(wdata["collateral_locked"])
            w.total_credited = Decimal(wdata["total_credited"])
            w.topup_count = int(wdata["topup_count"])
        else:
            w = Wallet(
                id=wdata["id"],
                user_id=mapped_uid,
                cash_balance=Decimal(wdata["cash_balance"]),
                collateral_locked=Decimal(wdata["collateral_locked"]),
                total_credited=Decimal(wdata["total_credited"]),
                topup_count=int(wdata["topup_count"]),
            )
            db.add(w)
            existing_wallets[mapped_uid] = w

    # Replace holdings ONLY for users covered by the snapshot so newer students never lose shares without losing charges (Bug 5 fix)
    if restored_user_ids:
        existing_holdings_res = await db.execute(
            select(Holding).where(Holding.user_id.in_(restored_user_ids))
        )
        for eh in existing_holdings_res.scalars().all():
            await db.delete(eh)
        await db.flush()

    for hdata in snap.get("holdings", []):
        sym = hdata["symbol"]
        mapped_stock_id = stock_by_sym[sym].id if sym in stock_by_sym else hdata["stock_id"]
        mapped_uid = user_id_map.get(hdata["user_id"], hdata["user_id"])
        db.add(Holding(
            id=hdata["id"],
            user_id=mapped_uid,
            stock_id=mapped_stock_id,
            symbol=sym,
            position_type=hdata["position_type"],
            quantity=int(hdata["quantity"]),
            avg_entry_price=Decimal(hdata["avg_entry_price"]),
            locked_collateral=Decimal(hdata.get("locked_collateral", "0.00")),
        ))

    # Merge missing transactions idempotently by (user_id, client_order_id) and tx.id
    restored_tx_count = 0
    if snap.get("transactions"):
        existing_coid_res = await db.execute(select(Transaction.user_id, Transaction.client_order_id))
        existing_user_coids = {(row[0], row[1]) for row in existing_coid_res.fetchall()}
        existing_txid_res = await db.execute(select(Transaction.id))
        existing_txids = {row[0] for row in existing_txid_res.fetchall()}

        for tdata in snap["transactions"]:
            coid = tdata["client_order_id"]
            tid = tdata["id"]
            mapped_uid = user_id_map.get(tdata["user_id"], tdata["user_id"])
            if (mapped_uid, coid) in existing_user_coids or tid in existing_txids:
                continue
            sym = tdata["symbol"]
            mapped_stock_id = stock_by_sym[sym].id if sym in stock_by_sym else tdata["stock_id"]
            db.add(Transaction(
                id=tid,
                client_order_id=coid,
                user_id=mapped_uid,
                stock_id=mapped_stock_id,
                symbol=sym,
                action=tdata["action"],
                quantity=int(tdata["quantity"]),
                execution_price=Decimal(tdata["execution_price"]),
                total_amount=Decimal(tdata["total_amount"]),
                realized_pnl=Decimal(tdata.get("realized_pnl", "0.00")),
                created_at=_parse_iso_dt(tdata.get("created_at")),
            ))
            existing_user_coids.add((mapped_uid, coid))
            existing_txids.add(tid)
            restored_tx_count += 1

    restored_seq = int(runtime.get("seq", snap.get("seq", market_engine.seq)))
    ms_res = await db.execute(select(MarketSettings).where(MarketSettings.id == 1))
    ms = ms_res.scalar_one_or_none()
    if ms:
        ms.is_market_open = bool(runtime.get("is_market_open", prev_market_open))
        ms.is_leaderboard_frozen = bool(runtime.get("is_leaderboard_frozen", market_engine.is_leaderboard_frozen))
        ms.ticks_enabled = bool(runtime.get("ticks_enabled", market_engine.ticks_enabled))
        ms.active_era_id = runtime.get("active_era_id", market_engine.active_era_id)
        ms.active_scenario_name = runtime.get("active_scenario_name", market_engine.active_scenario_name)
        ms.active_headline = runtime.get("active_headline", market_engine.active_headline)

    db.add(AdminAuditLog(
        action_type="SNAPSHOT_RESTORE",
        details=f"Restored seq={restored_seq}, users={len(snap.get('users', []))}, tx={restored_tx_count}",
    ))
    await db.commit()
    invalidate_backup_cache()
    bump_ledger_version()
    return {
        "restored_users": len(snap.get("users", [])),
        "restored_holdings": len(snap.get("holdings", [])),
        "restored_transactions": restored_tx_count,
        "seq": restored_seq,
    }


def write_local_snapshot(snapshot: dict[str, Any], save_checkpoint: bool = False) -> Path:
    """Atomically write latest_snapshot.json and optional rolling checkpoint files."""
    backup_dir = Path(settings.BACKUP_DIR)
    backup_dir.mkdir(parents=True, exist_ok=True)
    raw_bytes = dumps_json(snapshot).encode("utf-8")

    target_path = backup_dir / "latest_snapshot.json"
    tmp_path = backup_dir / "latest_snapshot.json.tmp"
    tmp_path.write_bytes(raw_bytes)
    os.replace(tmp_path, target_path)

    history_dir = backup_dir / "history"
    history_dir.mkdir(parents=True, exist_ok=True)
    if save_checkpoint:
        seq = int(snapshot.get("seq", 0))
        stamp = datetime.now(timezone.utc).strftime("%H%M%S")
        ckpt_path = history_dir / f"snap_{seq:07d}_{stamp}.json"
        ckpt_tmp = history_dir / f"snap_{seq:07d}_{stamp}.json.tmp"
        ckpt_tmp.write_bytes(raw_bytes)
        os.replace(ckpt_tmp, ckpt_path)

        # Keep latest 30 checkpoints bounded on disk
        checkpoints = sorted(history_dir.glob("snap_*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        for old in checkpoints[30:]:
            old.unlink(missing_ok=True)

    backup_status.local_dir = str(backup_dir)
    backup_status.local_latest_seq = int(snapshot.get("seq", 0))
    backup_status.local_latest_at = snapshot.get("exported_at")
    backup_status.local_history_count = len(list(history_dir.glob("snap_*.json")))
    return target_path


def load_local_snapshot() -> dict[str, Any] | None:
    target = Path(settings.BACKUP_DIR) / "latest_snapshot.json"
    if not target.exists():
        return None
    try:
        return json.loads(target.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning("Failed to parse local latest_snapshot.json: %s", exc)
        return None


def _normalize_supabase_dsn(url: str) -> str:
    clean = url.strip()
    if clean.startswith("postgresql+asyncpg://"):
        clean = "postgresql://" + clean[len("postgresql+asyncpg://"):]
    elif clean.startswith("postgres://"):
        clean = "postgresql://" + clean[len("postgres://"):]
    return clean


async def _ensure_supabase_pg_schema(conn: asyncpg.Connection) -> None:
    await conn.execute(
        """
        CREATE TABLE IF NOT EXISTS genesis_snapshots (
            id TEXT PRIMARY KEY,
            seq BIGINT NOT NULL DEFAULT 0,
            era_id TEXT NOT NULL DEFAULT 'BASE',
            user_count INTEGER NOT NULL DEFAULT 0,
            exported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            payload JSONB NOT NULL
        );
        """
    )


async def push_snapshot_to_supabase(snapshot: dict[str, Any], save_rolling_slot: bool = False) -> bool:
    """Mirror latest full snapshot asynchronously to Supabase Cloud Vault (Postgres URI and/or HTTPS REST)."""
    has_pg = bool(settings.SUPABASE_DB_URL.strip())
    has_rest = bool(settings.SUPABASE_URL.strip() and settings.SUPABASE_SERVICE_KEY.strip())
    if not (has_pg or has_rest):
        return False

    seq = int(snapshot.get("seq", 0))
    era_id = str(snapshot.get("market_runtime", {}).get("active_era_id", "BASE"))
    user_count = len(snapshot.get("users", []))
    exported_at = snapshot.get("exported_at") or _utc_iso()
    payload_str = dumps_json(snapshot)
    errors: list[str] = []
    pushed = False

    if has_pg:
        try:
            dsn = _normalize_supabase_dsn(settings.SUPABASE_DB_URL)
            ssl_ctx = ssl.create_default_context()
            conn = await asyncpg.connect(
                dsn=dsn,
                timeout=6.0,
                statement_cache_size=0,  # Required for Supabase PgBouncer Transaction Pooler (port 6543)
                ssl=ssl_ctx,
            )
            try:
                await _ensure_supabase_pg_schema(conn)
                await conn.execute(
                    """
                    INSERT INTO genesis_snapshots (id, seq, era_id, user_count, exported_at, payload)
                    VALUES ($1, $2, $3, $4, $5::timestamptz, $6::jsonb)
                    ON CONFLICT (id) DO UPDATE SET
                        seq = EXCLUDED.seq,
                        era_id = EXCLUDED.era_id,
                        user_count = EXCLUDED.user_count,
                        exported_at = EXCLUDED.exported_at,
                        payload = EXCLUDED.payload
                    """,
                    "latest",
                    seq,
                    era_id,
                    user_count,
                    exported_at,
                    payload_str,
                )
                if save_rolling_slot:
                    slot_id = f"ckpt_{seq % 10}"
                    await conn.execute(
                        """
                        INSERT INTO genesis_snapshots (id, seq, era_id, user_count, exported_at, payload)
                        VALUES ($1, $2, $3, $4, $5::timestamptz, $6::jsonb)
                        ON CONFLICT (id) DO UPDATE SET
                            seq = EXCLUDED.seq,
                            era_id = EXCLUDED.era_id,
                            user_count = EXCLUDED.user_count,
                            exported_at = EXCLUDED.exported_at,
                            payload = EXCLUDED.payload
                        """,
                        slot_id,
                        seq,
                        era_id,
                        user_count,
                        exported_at,
                        payload_str,
                    )
                pushed = True
            finally:
                await conn.close()
        except Exception as exc:
            errors.append(f"PG: {exc}")

    if has_rest and (not pushed or backup_status.supabase_mode == "DUAL"):
        try:
            base = settings.SUPABASE_URL.strip().rstrip("/")
            table = settings.SUPABASE_SNAPSHOT_TABLE.strip() or "genesis_snapshots"
            key = settings.SUPABASE_SERVICE_KEY.strip()
            headers = {
                "apikey": key,
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
                "Prefer": "resolution=merge-duplicates,return=minimal",
            }
            rows = [
                {
                    "id": "latest",
                    "seq": seq,
                    "era_id": era_id,
                    "user_count": user_count,
                    "exported_at": exported_at,
                    "payload": snapshot,
                }
            ]
            if save_rolling_slot:
                rows.append({
                    "id": f"ckpt_{seq % 10}",
                    "seq": seq,
                    "era_id": era_id,
                    "user_count": user_count,
                    "exported_at": exported_at,
                    "payload": snapshot,
                })
            async with httpx.AsyncClient(timeout=8.0) as client:
                resp = await client.post(
                    f"{base}/rest/v1/{table}?on_conflict=id",
                    json=rows,
                    headers=headers,
                )
                if resp.status_code not in (200, 201, 204):
                    raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:180]}")
                pushed = True
        except Exception as exc:
            errors.append(f"REST: {exc}")

    if pushed:
        backup_status.supabase_last_status = "SYNCED"
        backup_status.supabase_last_seq = seq
        backup_status.supabase_last_at = _utc_iso()
        backup_status.supabase_last_error = "; ".join(errors) if errors else None
    else:
        backup_status.supabase_last_status = "ERROR"
        backup_status.supabase_last_error = "; ".join(errors) or "Unknown error"
    return pushed


async def pull_latest_from_supabase() -> dict[str, Any] | None:
    """Fetch the newest authoritative snapshot from Supabase Cloud Vault."""
    if settings.SUPABASE_DB_URL.strip():
        try:
            dsn = _normalize_supabase_dsn(settings.SUPABASE_DB_URL)
            conn = await asyncpg.connect(
                dsn=dsn,
                timeout=6.0,
                statement_cache_size=0,
                ssl=ssl.create_default_context(),
            )
            try:
                row = await conn.fetchrow(
                    "SELECT payload FROM genesis_snapshots ORDER BY seq DESC LIMIT 1"
                )
                if row and row["payload"]:
                    raw = row["payload"]
                    return json.loads(raw) if isinstance(raw, str) else dict(raw)
            finally:
                await conn.close()
        except Exception as exc:
            logger.warning("Supabase PG pull failed: %s", exc)

    if settings.SUPABASE_URL.strip() and settings.SUPABASE_SERVICE_KEY.strip():
        try:
            base = settings.SUPABASE_URL.strip().rstrip("/")
            table = settings.SUPABASE_SNAPSHOT_TABLE.strip() or "genesis_snapshots"
            key = settings.SUPABASE_SERVICE_KEY.strip()
            headers = {
                "apikey": key,
                "Authorization": f"Bearer {key}",
            }
            async with httpx.AsyncClient(timeout=8.0) as client:
                resp = await client.get(
                    f"{base}/rest/v1/{table}?select=payload&order=seq.desc&limit=1",
                    headers=headers,
                )
                if resp.status_code == 200:
                    rows = resp.json()
                    if rows and isinstance(rows[0].get("payload"), dict):
                        return rows[0]["payload"]
        except Exception as exc:
            logger.warning("Supabase REST pull failed: %s", exc)

    return None


async def push_snapshot_to_standby(snapshot: dict[str, Any]) -> bool:
    if not settings.STANDBY_SYNC_URL.strip():
        return False
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                f"{settings.STANDBY_SYNC_URL.strip().rstrip('/')}/api/v1/system/restore?confirm=true&force=true&replicate=true",
                content=dumps_json(snapshot).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "X-Sync-Secret": settings.STANDBY_SYNC_SECRET,
                },
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:160]}")
        backup_status.standby_last_status = "SYNCED"
        backup_status.standby_last_at = _utc_iso()
        backup_status.standby_last_error = None
        return True
    except Exception as exc:
        backup_status.standby_last_status = "UNREACHABLE"
        backup_status.standby_last_error = str(exc)
        return False


async def pull_snapshot_from_primary() -> dict[str, Any] | None:
    if not settings.PRIMARY_SYNC_URL.strip():
        return None
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(
                f"{settings.PRIMARY_SYNC_URL.strip().rstrip('/')}/api/v1/system/snapshot",
                headers={"X-Sync-Secret": settings.STANDBY_SYNC_SECRET},
            )
            if resp.status_code != 200:
                raise RuntimeError(f"HTTP {resp.status_code}")
            snap = resp.json()
        backup_status.pull_last_status = "SYNCED"
        backup_status.pull_last_at = _utc_iso()
        return snap
    except Exception as exc:
        backup_status.pull_last_status = f"PRIMARY_DOWN ({exc})"
        return None


async def execute_full_backup_cycle(save_checkpoint: bool = False, force: bool = False) -> dict[str, Any]:
    """Capture snapshot and dispatch across Local + Standby + Supabase only when changes exist."""
    global _last_checkpoint_ts, _last_backed_up_ledger_version, _last_backed_up_seq
    now = time.time()
    cur_ledger_ver = get_ledger_version()
    do_ckpt = save_checkpoint or (now - _last_checkpoint_ts >= 120.0)

    # P4 fix: Skip redundant DB export and remote uploads if neither ledger nor checkpoint changed
    if not force and not do_ckpt and cur_ledger_ver == _last_backed_up_ledger_version:
        return {
            "skipped": True,
            "seq": market_engine.seq,
            "reason": "no_ledger_changes",
        }

    if not force and cur_ledger_ver == _last_backed_up_ledger_version and market_engine.seq == _last_backed_up_seq:
        return {
            "skipped": True,
            "seq": market_engine.seq,
            "reason": "unchanged",
        }

    if do_ckpt:
        _last_checkpoint_ts = now

    async with AsyncSessionLocal() as db:
        stocks_res = await db.execute(select(Stock))
        for srow in stocks_res.scalars().all():
            if srow.symbol in market_engine.stocks:
                srow.current_price = d2(market_engine.stocks[srow.symbol].current_price)
                srow.anchor_price = d2(market_engine.stocks[srow.symbol].anchor_price)
        await db.commit()
        snapshot = await build_full_snapshot(db, incremental_tx=True)

    _last_backed_up_ledger_version = cur_ledger_ver
    _last_backed_up_seq = snapshot["seq"]

    write_local_snapshot(snapshot, save_checkpoint=do_ckpt)

    # Push remote mirrors only when ledger mutated or forced/checkpointed
    if force or do_ckpt or cur_ledger_ver >= 0:
        results = await asyncio.gather(
            push_snapshot_to_standby(snapshot),
            push_snapshot_to_supabase(snapshot, save_rolling_slot=do_ckpt),
            return_exceptions=True,
        )
        standby_ok = results[0] is True
        supa_ok = results[1] is True
    else:
        standby_ok = False
        supa_ok = False

    return {
        "seq": snapshot["seq"],
        "exported_at": snapshot["exported_at"],
        "users": len(snapshot["users"]),
        "holdings": len(snapshot["holdings"]),
        "transactions": len(snapshot["transactions"]),
        "standby_synced": standby_ok,
        "supabase_synced": supa_ok,
    }


async def startup_auto_recover() -> dict[str, Any] | None:
    """Self-heal database & RAM market state automatically on boot/failover."""
    if not settings.AUTO_RESTORE_ON_BOOT or settings.ENVIRONMENT == "test":
        return None

    async with AsyncSessionLocal() as db:
        real_users_res = await db.execute(
            select(User.id).where(User.role == "PARTICIPANT", User.cohort == "REAL")
        )
        real_count = len(real_users_res.fetchall())

    candidates: list[tuple[str, dict[str, Any]]] = []
    local_snap = load_local_snapshot()
    if local_snap:
        candidates.append(("LOCAL_DISK", local_snap))

    remote_results = await asyncio.gather(
        pull_snapshot_from_primary(),
        pull_latest_from_supabase(),
        return_exceptions=True,
    )
    if isinstance(remote_results[0], dict):
        candidates.append(("PRIMARY_SYNC", remote_results[0]))
    if isinstance(remote_results[1], dict):
        candidates.append(("SUPABASE_VAULT", remote_results[1]))

    valid_candidates: list[tuple[str, dict[str, Any]]] = []
    for src, cand in candidates:
        try:
            validate_snapshot_payload(cand)
            valid_candidates.append((src, cand))
        except Exception as exc:
            logger.warning("Ignoring invalid auto-recovery snapshot from %s: %s", src, exc)

    if not valid_candidates:
        return None

    # Pick snapshot with highest sequence number (and non-trivial state)
    best_source, best_snap = max(
        valid_candidates,
        key=lambda item: (int(item[1].get("seq", 0)), len(item[1].get("users", []))),
    )
    best_seq = int(best_snap.get("seq", 0))
    best_real = sum(1 for u in best_snap.get("users", []) if u.get("cohort", "REAL") == "REAL")

    # Case 1: Fresh/wiped DB with zero real participants -> full DB + RAM disaster recovery
    if real_count == 0 and (best_real > 0 or best_seq > 5):
        async with AsyncSessionLocal() as db:
            res = await apply_snapshot_restore(db, best_snap, allow_downgrade=True, backup_first=False)
        logger.info("AUTO-RECOVERED wiped/fresh DB from %s (seq=%s, users=%s)", best_source, best_seq, res["restored_users"])
        return {"source": best_source, "mode": "FULL_RECOVERY", **res}

    # Case 2: Postgres survived a backend process restart -> preserve Postgres ledger, hydrate RAM candles/seq/events
    if best_seq > market_engine.seq and "market_runtime" in best_snap:
        market_engine.restore_runtime_state(best_snap["market_runtime"])
        logger.info("HYDRATED RAM candles & market_runtime on boot from %s (seq=%s)", best_source, best_seq)
        return {"source": best_source, "mode": "RUNTIME_CANDLES_ONLY", "seq": best_seq}

    return None


async def snapshot_exporter_loop() -> None:
    """Periodic + event-driven backup exporter (or pull loop when running as Tier-2 Standby)."""
    global _force_checkpoint_flag, _last_pulled_primary_marker
    Path(settings.BACKUP_DIR).mkdir(parents=True, exist_ok=True)
    while True:
        try:
            interval = max(10.0, settings.SNAPSHOT_INTERVAL_SECONDS)
            try:
                await asyncio.wait_for(
                    _backup_trigger_event.wait(),
                    timeout=interval,
                )
            except asyncio.TimeoutError:
                pass
            _backup_trigger_event.clear()
            ckpt = _force_checkpoint_flag
            _force_checkpoint_flag = False

            if settings.PRIMARY_SYNC_URL.strip():
                snap = await pull_snapshot_from_primary()
                if snap:
                    marker = (snap.get("exported_at"), int(snap.get("seq", 0)))
                    if marker != _last_pulled_primary_marker:
                        async with AsyncSessionLocal() as db:
                            await apply_snapshot_restore(db, snap, allow_downgrade=True, backup_first=False)
                        write_local_snapshot(snap, save_checkpoint=False)
                        _last_pulled_primary_marker = marker
                continue

            await execute_full_backup_cycle(save_checkpoint=ckpt, force=ckpt)
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.warning("Snapshot exporter warning (non-fatal): %s", exc)


def get_backup_status() -> dict[str, Any]:
    return asdict(backup_status)
