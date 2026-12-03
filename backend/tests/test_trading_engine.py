"""Rigorous unit, guardrail, race-condition, WebSocket, and failover tests for GENESIS 2026."""

import asyncio
import os
from pathlib import Path
import pytest
from httpx import ASGITransport, AsyncClient

# Ensure isolated test SQLite DB before importing app
TEST_DB_PATH = Path("/tmp/genesis_pytest.db")
if TEST_DB_PATH.exists():
    TEST_DB_PATH.unlink()

os.environ["ENVIRONMENT"] = "test"
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{TEST_DB_PATH}"
os.environ["BACKUP_DIR"] = "/tmp/genesis_test_backups"
os.environ["ORDER_RATE_LIMIT_MAX_ORDERS"] = "50"  # Allow burst testing in unit suite
os.environ["SECRET_KEY"] = "test_only_unique_jwt_secret_key_for_pytest_suite_9876"
os.environ["ADMIN_SECRET_KEY"] = "test_only_unique_admin_secret_key_for_pytest_5432"
os.environ["STANDBY_SYNC_SECRET"] = "test_only_unique_standby_sync_secret_for_pytest_1234"
os.environ["OPEN_TEST_ACCESS_CODE"] = ""  # Strict single-use mode for baseline tests; DUMMY26 open mode tested explicitly below

from app.auth import (  # noqa: E402
    admin_auth_limiter,
    student_code_limiter,
    student_ip_limiter,
    student_ip_reg_limiter,
)
from app.config import Settings, validate_security_settings  # noqa: E402
from app.main import app, seed_initial_data  # noqa: E402
from app.db import Base, engine  # noqa: E402
from app.market_engine import market_engine  # noqa: E402
from app.models import Holding, User, Wallet  # noqa: E402

ADMIN_TEST_KEY = os.environ["ADMIN_SECRET_KEY"]
SYNC_TEST_KEY = os.environ["STANDBY_SYNC_SECRET"]


async def _register_and_login(
    ac: AsyncClient,
    email: str,
    registration_no: str,
    full_name: str = "",
) -> dict:
    admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}
    imp = await ac.post("/api/v1/admin/users/import-real", headers=admin_headers, json={
        "participants": [{
            "email": email,
            "registration_no": registration_no,
            "full_name": full_name or registration_no,
        }],
    })
    assert imp.status_code == 200, imp.text
    codes = imp.json().get("issued_codes", [])
    if codes:
        code = codes[0]["login_code"]
    else:
        issued = await ac.post(f"/api/v1/admin/user/{registration_no}/issue-code", headers=admin_headers)
        assert issued.status_code == 200, issued.text
        code = issued.json()["login_code"]

    login = await ac.post("/api/v1/auth/login", json={
        "email": email,
        "registration_no": registration_no,
        "login_code": code,
    })
    assert login.status_code == 200, login.text
    return login.json()


@pytest.fixture(autouse=True)
async def reset_db():
    admin_auth_limiter._failures.clear()
    admin_auth_limiter._global_failures.clear()
    student_code_limiter._failures.clear()
    student_ip_reg_limiter._failures.clear()
    student_ip_limiter._failures.clear()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    market_engine.init_from_catalog()
    market_engine.is_market_open = True
    market_engine.ticks_enabled = True
    await seed_initial_data()
    yield


@pytest.mark.asyncio
async def test_preregistered_list_one_time_code_and_dummy_block():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

        # Unregistered student cannot self-register (Bug 7)
        unreg = await ac.post("/api/v1/auth/login", json={
            "email": "stranger@vitbhopal.ac.in",
            "registration_no": "25BCE99999",
            "login_code": "ABC123",
        })
        assert unreg.status_code == 403

        # Guessing bot account is rejected (Bug 7)
        bot_try = await ac.post("/api/v1/auth/login", json={
            "email": "sim.bot01@dummy.genesis2026.in",
            "registration_no": "25DMY0001",
            "login_code": "ABC123",
        })
        assert bot_try.status_code == 403

        # Admin pre-registers student & gets single-use access code
        imp = await ac.post("/api/v1/admin/users/import-real", headers=admin_headers, json={
            "participants": [{"email": "aaditya@vitbhopal.ac.in", "registration_no": "25bce10001"}],
        })
        assert imp.status_code == 200
        code = imp.json()["issued_codes"][0]["login_code"]

        # Wrong code fails
        bad_code = await ac.post("/api/v1/auth/login", json={
            "email": "aaditya@vitbhopal.ac.in",
            "registration_no": "25BCE10001",
            "login_code": "ZZZZZZ",
        })
        assert bad_code.status_code == 401

        # Wrong email fails
        bad_email = await ac.post("/api/v1/auth/login", json={
            "email": "attacker@vitbhopal.ac.in",
            "registration_no": "25BCE10001",
            "login_code": code,
        })
        assert bad_email.status_code == 401

        # Code is permanent & reusable for that participant (even across multiple logins)
        res = await ac.post("/api/v1/auth/login", json={
            "email": "aaditya@vitbhopal.ac.in",
            "registration_no": "25BCE10001",
            "login_code": code,
        })
        assert res.status_code == 200
        data = res.json()
        assert data["user"]["registration_no"] == "25BCE10001"
        assert len(code) == 5
        assert data["portfolio"]["cash_balance"] == 25000.0
        token = data["access_token"]

        # Reusing the exact same permanent 5-char assigned code succeeds every time
        reuse_ok = await ac.post("/api/v1/auth/login", json={
            "email": "aaditya@vitbhopal.ac.in",
            "registration_no": "25BCE10001",
            "login_code": code,
        })
        assert reuse_ok.status_code == 200
        assert reuse_ok.json()["user"]["id"] == data["user"]["id"]

        # Admin can rotate/issue a new 5-char permanent code -> new code works cleanly while old code is invalidated
        reissue = await ac.post("/api/v1/admin/user/25BCE10001/issue-code", headers=admin_headers)
        assert reissue.status_code == 200
        new_code = reissue.json()["login_code"]
        assert len(new_code) == 5
        old_rejected = await ac.post("/api/v1/auth/login", json={
            "email": "aaditya@vitbhopal.ac.in",
            "registration_no": "25BCE10001",
            "login_code": code,
        })
        assert old_rejected.status_code == 401
        res2 = await ac.post("/api/v1/auth/login", json={
            "email": "aaditya@vitbhopal.ac.in",
            "registration_no": "25BCE10001",
            "login_code": new_code,
        })
        assert res2.status_code == 200
        assert res2.json()["user"]["id"] == data["user"]["id"]

        # Bootstrap hydration returns 30 stocks + candles via cached ORJSONResponse
        boot = await ac.get("/api/v1/bootstrap", headers={"Authorization": f"Bearer {token}"})
        assert boot.status_code == 200
        bdata = boot.json()
        assert len(bdata["stocks"]) == 30
        assert len(bdata["stocks"][0]["candles"]) >= 36


@pytest.mark.asyncio
async def test_no_free_money_round_trip_and_guardrails():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        data = await _register_and_login(ac, "trader1@vitbhopal.ac.in", "25BCE10002")
        headers = {"Authorization": f"Bearer {data['access_token']}"}

        # Attempt > 35% cap -> reject
        cap_fail = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "VIST", "action": "BUY", "quantity": 11, "client_order_id": "ord-cap-1"
        })
        assert cap_fail.status_code == 400
        assert "35%" in cap_fail.json()["detail"]

        # Instant BUY then SELL cannot yield free profit (Bug 1)
        buy_rt = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "TMND", "action": "BUY", "quantity": 20, "client_order_id": "rt-buy-1"
        })
        assert buy_rt.status_code == 200
        sell_rt = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "TMND", "action": "SELL", "quantity": 20, "client_order_id": "rt-sell-1"
        })
        assert sell_rt.status_code == 200
        assert sell_rt.json()["realized_pnl"] < 0
        assert sell_rt.json()["portfolio"]["cash_balance"] < 25000.0

        # Instant SHORT then COVER cannot yield free profit either (Bug 1)
        short_rt = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "OMNA", "action": "SHORT", "quantity": 15, "client_order_id": "rt-short-1"
        })
        assert short_rt.status_code == 200
        cover_rt = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "OMNA", "action": "COVER", "quantity": 15, "client_order_id": "rt-cover-1"
        })
        assert cover_rt.status_code == 200
        assert cover_rt.json()["realized_pnl"] < 0
        assert cover_rt.json()["portfolio"]["collateral_locked"] == 0.0

        # Buy 40 shares of RVB -> OK, 41st rejected
        ok_buy = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "RVB", "action": "BUY", "quantity": 40, "client_order_id": "ord-rvb-40"
        })
        assert ok_buy.status_code == 200
        post_cash = ok_buy.json()["portfolio"]["cash_balance"]
        assert ok_buy.json()["execution_price"] > 65.0

        cap40_fail = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "RVB", "action": "BUY", "quantity": 1, "client_order_id": "ord-rvb-41"
        })
        assert cap40_fail.status_code == 400
        assert "40-share" in cap40_fail.json()["detail"]

        # Idempotent replay returns exact original transaction without deducting cash twice
        replay = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "RVB", "action": "BUY", "quantity": 40, "client_order_id": "ord-rvb-40"
        })
        assert replay.status_code == 200
        assert replay.json()["idempotent_replay"] is True
        assert replay.json()["portfolio"]["cash_balance"] == post_cash


@pytest.mark.asyncio
async def test_short_selling_era_shock_and_forced_liquidation():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        data = await _register_and_login(ac, "bear@vitbhopal.ac.in", "25BCE10003")
        headers = {"Authorization": f"Bearer {data['access_token']}"}
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

        # Multi-lot short at slightly different prices then full cover leaves 0.00 collateral (Small bug: ₹0.05 locked)
        s1 = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "TMND", "action": "SHORT", "quantity": 7, "client_order_id": "short-lot-1"
        })
        assert s1.status_code == 200
        s2 = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "TMND", "action": "SHORT", "quantity": 13, "client_order_id": "short-lot-2"
        })
        assert s2.status_code == 200
        p = s2.json()["portfolio"]
        assert p["collateral_locked"] > 3500.0

        # Trigger ERA 1 DOT COM (TMND crashes -65%) -> Short should gain massive profit!
        era_res = await ac.post("/api/v1/admin/scenario/trigger", headers=admin_headers, json={
            "era_id": "ERA_1_DOT_COM"
        })
        assert era_res.status_code == 200

        # Repeating same era is blocked with 409 (Bug 14)
        era_repeat = await ac.post("/api/v1/admin/scenario/trigger", headers=admin_headers, json={
            "era_id": "ERA_1_DOT_COM"
        })
        assert era_repeat.status_code == 409

        port_after = (await ac.get("/api/v1/portfolio/me", headers=headers)).json()
        assert port_after["net_worth"] > 27000.0

        # Partial cover then final cover -> exact zero collateral_locked remaining!
        cov1 = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "TMND", "action": "COVER", "quantity": 5, "client_order_id": "cover-part-1"
        })
        assert cov1.status_code == 200
        cov2 = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "TMND", "action": "COVER", "quantity": 15, "client_order_id": "cover-part-2"
        })
        assert cov2.status_code == 200
        assert cov2.json()["realized_pnl"] > 1500.0
        assert cov2.json()["portfolio"]["collateral_locked"] == 0.0

        # Test +80% Short Squeeze forced cover on PAYB
        p_payb = market_engine.stocks["PAYB"].current_price
        await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "PAYB", "action": "SHORT", "quantity": 10, "client_order_id": "short-payb"
        })
        await ac.post("/api/v1/admin/price-override", headers=admin_headers, json={
            "symbol": "PAYB", "target_price": round(p_payb * 1.9, 2)
        })
        from app.db import AsyncSessionLocal
        from app.trading import run_short_squeeze_supervisor
        async with AsyncSessionLocal() as db:
            liqs = await run_short_squeeze_supervisor(db)
            assert len(liqs) == 1
            assert liqs[0]["symbol"] == "PAYB"
            port_liq = (await ac.get("/api/v1/portfolio/me", headers=headers)).json()
            assert port_liq["collateral_locked"] == 0.0


@pytest.mark.asyncio
async def test_admin_topup_freeze_and_snapshot_restore():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        data = await _register_and_login(ac, "student@vitbhopal.ac.in", "25BCE10099")
        headers = {"Authorization": f"Bearer {data['access_token']}"}
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

        # Admin top-up +5,000
        topup = await ac.post("/api/v1/admin/topup", headers=admin_headers, json={
            "registration_no": "25BCE10099",
            "amount": 5000.0,
            "note": "Paid cash topup desk",
        })
        assert topup.status_code == 200
        assert topup.json()["new_cash_balance"] == 30000.0

        # Verify bootstrap reflects new cash immediately
        boot = (await ac.get("/api/v1/bootstrap", headers=headers)).json()
        assert boot["portfolio"]["cash_balance"] == 30000.0

        # Place a trade so v2 snapshot preserves order history + idempotency
        buy = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "TMND", "action": "BUY", "quantity": 5, "client_order_id": "snap-tx-1"
        })
        assert buy.status_code == 200
        post_buy_cash = buy.json()["portfolio"]["cash_balance"]

        bnow = await ac.post("/api/v1/system/backup/now", headers=admin_headers)
        assert bnow.status_code == 200
        assert bnow.json()["status"]["local_latest_seq"] >= 0

        # Export snapshot before wiping DB
        snap = (await ac.get("/api/v1/system/snapshot", headers=admin_headers)).json()
        assert snap["schema_version"] == 2
        assert len(snap["market_runtime"]["stocks"]["TMND"]["candles"]) >= 360  # Recovery 40m (not capped to 120)
        real_snap_users = [u for u in snap["users"] if u.get("cohort") == "REAL"]
        assert len(real_snap_users) == 1
        assert len(snap["users"]) == 152
        assert any(t["client_order_id"] == "snap-tx-1" for t in snap["transactions"])

        # Bug 4: Unrelated JSON rejected with 400 WITHOUT wiping holdings
        bad_restore = await ac.post("/api/v1/system/restore?confirm=true", headers=admin_headers, json={"unrelated": True})
        assert bad_restore.status_code == 400
        # Escalation role="ADMIN" inside snapshot rejected with 400
        evil_snap = dict(snap)
        evil_snap["users"] = [dict(snap["users"][0], role="ADMIN")]
        evil_res = await ac.post("/api/v1/system/restore?confirm=true", headers=admin_headers, json=evil_snap)
        assert evil_res.status_code == 400

        # Check holdings still intact
        after_bad_boot = (await ac.get("/api/v1/bootstrap", headers=headers)).json()
        assert len(after_bad_boot["portfolio"]["holdings"]) == 1

        # Bug 5: Add a newer student who trades AFTER `snap` -> older restore without force=true is blocked (409),
        # and even with force=true, newer student keeps BOTH their shares AND cash!
        newer = await _register_and_login(ac, "newer@vitbhopal.ac.in", "25BCE10998")
        newer_headers = {"Authorization": f"Bearer {newer['access_token']}"}
        newer_buy = await ac.post("/api/v1/trade/order", headers=newer_headers, json={
            "symbol": "TMND", "action": "BUY", "quantity": 10, "client_order_id": "newer-tx-1"
        })
        assert newer_buy.status_code == 200

        blocked_old = await ac.post("/api/v1/system/restore?confirm=true", headers=admin_headers, json=snap)
        assert blocked_old.status_code == 409

        forced_old = await ac.post("/api/v1/system/restore?confirm=true&force=true", headers=admin_headers, json=snap)
        assert forced_old.status_code == 200
        newer_after = (await ac.get("/api/v1/portfolio/me", headers=newer_headers)).json()
        assert len(newer_after["holdings"]) == 1
        assert newer_after["holdings"][0]["quantity"] == 10

        # Freeze account -> trading blocked with 403
        await ac.post("/api/v1/admin/user/freeze", headers=admin_headers, json={
            "registration_no": "25BCE10099",
            "is_frozen": True,
        })
        blocked = await ac.post("/api/v1/trade/order", headers=headers, json={
            "symbol": "TMND", "action": "BUY", "quantity": 5, "client_order_id": "frozen-buy"
        })
        assert blocked.status_code == 403

        # Restore snapshot onto fresh DB state
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)
        await seed_initial_data()

        restore_res = await ac.post("/api/v1/system/restore", headers=admin_headers, json=snap)
        assert restore_res.status_code == 200
        assert restore_res.json()["restored_users"] == 152
        assert restore_res.json()["restored_transactions"] >= 1

        restored_boot = (await ac.get("/api/v1/bootstrap", headers=headers)).json()
        assert restored_boot["portfolio"]["cash_balance"] == post_buy_cash
        assert any(tx["symbol"] == "TMND" for tx in restored_boot["transactions"])

        reset_res = await ac.post("/api/v1/admin/market/reset-prices", headers=admin_headers)
        assert reset_res.status_code == 200
        assert reset_res.json()["stocks_reset"] == 30


def test_15000_tick_long_run_price_bounded_stability():
    """Prove Log-OU microstructure stays volatile yet strictly bounded across 15,000 ticks (~4.1 hrs)."""
    market_engine.init_from_catalog()
    market_engine.is_market_open = True
    market_engine.ticks_enabled = True
    market_engine.set_volatility_regime("DYNAMIC", simulate_flow=True)

    for step in range(15000):
        # Advance across simulated 1-second buckets
        now_sec = 1795800000 + step
        market_engine._refresh_sector_rotations(float(now_sec))
        mult = market_engine._get_vol_multiplier()
        for st in market_engine.stocks.values():
            st.apply_dynamic_tick(
                now_sec,
                vol_multiplier=mult,
                simulate_flow=True,
                sector_drift=market_engine.sector_waves.get(st.sector, 0.0),
            )

    for sym, st in market_engine.stocks.items():
        assert 10.0 <= st.current_price <= max(st.base_price * 2.5, 2500.0), f"{sym} escaped bounds: {st.current_price}"
        assert st.anchor_price == st.base_price


@pytest.mark.asyncio
async def test_concurrent_double_spend_and_topup_wallet_locking():
    """Verify wallet row locking prevents lost top-ups and double spends."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}
        data = await _register_and_login(ac, "racer@vitbhopal.ac.in", "25BCE10888")
        token = data["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        # Bug 6: 20 concurrent top-ups must never lose a rupee
        topup_res = await asyncio.gather(*(
            ac.post("/api/v1/admin/topup", headers=admin_headers, json={
                "registration_no": "25BCE10888",
                "amount": 100.0,
            })
            for _ in range(20)
        ))
        assert all(r.status_code == 200 for r in topup_res)
        port_topup = (await ac.get("/api/v1/portfolio/me", headers=headers)).json()
        assert port_topup["cash_balance"] == 27000.0
        assert port_topup["topup_count"] == 20

        symbols = ["OMNA", "TMND", "KVACH", "BCHIP", "APEX", "CPBK", "PLFE", "SANJ", "MCRH", "TRSH"]

        async def fire_buy(sym: str, idx: int):
            qty = min(40, int(6500 // market_engine.stocks[sym].current_price))
            return await ac.post("/api/v1/trade/order", headers=headers, json={
                "symbol": sym,
                "action": "BUY",
                "quantity": max(1, qty),
                "client_order_id": f"race-{idx}",
            })

        responses = await asyncio.gather(*(fire_buy(s, i) for i, s in enumerate(symbols)))
        succeeded = [r for r in responses if r.status_code == 200]
        assert 1 <= len(succeeded) <= 5

        port = (await ac.get("/api/v1/portfolio/me", headers=headers)).json()
        assert port["cash_balance"] >= 0.0


@pytest.mark.asyncio
async def test_shared_order_id_between_users_and_security_controls():
    """Verify Bug 8 (per-user order IDs), Bug 9 (admin rate limit), Bug 10 (dummy email), Bug 16 (validation), Bug 2 (default keys)."""
    # Bug 2: Refuse default keys outside test environment
    with pytest.raises(RuntimeError):
        validate_security_settings(Settings(ENVIRONMENT="production", SECRET_KEY="genesis_jwt_secret_2026_prod_change_me"))
    with pytest.raises(RuntimeError):
        validate_security_settings(Settings(ENVIRONMENT="production", ADMIN_SECRET_KEY="genesis_admin_master_2026", SECRET_KEY="unique_long_secret_key_for_check_123456"))

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

        # Bug 10: A real student with email starting "dummy..." stays in REAL cohort across restart/seed
        u1 = await _register_and_login(ac, "dummy.student@vitbhopal.ac.in", "25BCE10111")
        u2 = await _register_and_login(ac, "other.student@vitbhopal.ac.in", "25BCE10112")
        await seed_initial_data()
        tally = (await ac.get("/api/v1/admin/tally", headers=admin_headers)).json()
        real_regs = {p["registration_no"] for p in tally["real_tally"]}
        assert "25BCE10111" in real_regs

        # Bug 8: Same client_order_id from two different users fills independently for both!
        r1 = await ac.post(
            "/api/v1/trade/order",
            headers={"Authorization": f"Bearer {u1['access_token']}"},
            json={"symbol": "TMND", "action": "BUY", "quantity": 5, "client_order_id": "same-order-1"},
        )
        r2 = await ac.post(
            "/api/v1/trade/order",
            headers={"Authorization": f"Bearer {u2['access_token']}"},
            json={"symbol": "VIST", "action": "BUY", "quantity": 3, "client_order_id": "same-order-1"},
        )
        assert r1.status_code == 200 and r2.status_code == 200
        assert r1.json()["symbol"] == "TMND"
        assert r2.json()["symbol"] == "VIST"
        assert r2.json()["idempotent_replay"] is False

        # Bug 16: Input validation (blank reg_no, ₹0.001 topup, clashing emails in roster import)
        blank_topup = await ac.post("/api/v1/admin/topup", headers=admin_headers, json={
            "registration_no": "   ",
            "amount": 500.0,
        })
        assert blank_topup.status_code == 422

        tiny_topup = await ac.post("/api/v1/admin/topup", headers=admin_headers, json={
            "registration_no": "25BCE10111",
            "amount": 0.001,
        })
        assert tiny_topup.status_code == 422

        clash_import = await ac.post("/api/v1/admin/users/import-real", headers=admin_headers, json={
            "participants": [
                {"registration_no": "25BCE10111", "email": "other.student@vitbhopal.ac.in"},
            ],
        })
        assert clash_import.status_code == 409

        # Bug 9: Rate limit stops admin secret brute force
        results = []
        for i in range(15):
            r = await ac.post("/api/v1/auth/admin-login", json={"secret_key": f"wrong-{i}"})
            results.append(r.status_code)
        assert results.count(429) >= 5
        assert results.count(403) <= 5


@pytest.mark.asyncio
async def test_dynamic_market_whale_persistence_and_event_history():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        data = await _register_and_login(ac, "relogin@vitbhopal.ac.in", "25BCE10777")
        headers = {"Authorization": f"Bearer {data['access_token']}"}
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

        # Set FRENZY regime and inject a whale surge on VIST
        vol_res = await ac.patch("/api/v1/admin/volatility", headers=admin_headers, json={
            "regime": "FRENZY", "simulate_flow": True
        })
        assert vol_res.status_code == 200
        assert vol_res.json()["volatility_regime"] == "FRENZY"

        before_vist = market_engine.stocks["VIST"].current_price
        whale = await ac.post("/api/v1/admin/whale", headers=admin_headers, json={
            "symbol": "VIST", "side": "BUY", "quantity": 10000
        })
        assert whale.status_code == 200
        after_vist = whale.json()["after"]
        assert after_vist > before_vist
        assert market_engine.stocks["VIST"].anchor_price > before_vist

        # Trigger 2 different eras -> verify event_feed preserves non-overlapping timeline
        await ac.post("/api/v1/admin/scenario/trigger", headers=admin_headers, json={"era_id": "ERA_1_DOT_COM"})
        await ac.post("/api/v1/admin/scenario/trigger", headers=admin_headers, json={"era_id": "ERA_2_CAPEX"})

        # Simulate re-login bootstrap -> preserves full candles, event_feed, and chart_markers
        boot = await ac.get("/api/v1/bootstrap", headers=headers)
        assert boot.status_code == 200
        b = boot.json()
        assert len(b["event_feed"]) >= 3
        assert len(b["chart_markers"]) >= 2
        assert len(b["stocks"][0]["candles"]) >= 48


@pytest.mark.asyncio
async def test_cohort_separation_real_import_and_tally():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

        # Pre-register / import 2 Real Participants separately from dummy bots
        imp = await ac.post("/api/v1/admin/users/import-real", headers=admin_headers, json={
            "participants": [
                {
                    "email": "real.one@vitbhopal.ac.in",
                    "registration_no": "25BCE10991",
                    "full_name": "Rohan Sharma",
                },
                {
                    "email": "real.two@vitbhopal.ac.in",
                    "registration_no": "25BAI10992",
                    "full_name": "Ananya Verma",
                },
            ],
            "starting_cash": 30000.0,
        })
        assert imp.status_code == 200
        imp_data = imp.json()
        assert imp_data["created"] >= 2 or imp_data["updated"] >= 2

        await _register_and_login(ac, "cohort.test@vitbhopal.ac.in", "25BCE10777")
        cohort_res = await ac.patch("/api/v1/admin/user/cohort", headers=admin_headers, json={
            "registration_no": "25BCE10777",
            "cohort": "DUMMY",
        })
        assert cohort_res.status_code == 200
        assert cohort_res.json()["cohort"] == "DUMMY"

        tally_res = await ac.get("/api/v1/admin/tally", headers=admin_headers)
        assert tally_res.status_code == 200
        tally = tally_res.json()
        real_regs = {p["registration_no"] for p in tally["real_tally"]}
        dummy_regs = {p["registration_no"] for p in tally["dummy_tally"]}
        assert "25BCE10991" in real_regs
        assert "25BAI10992" in real_regs
        assert "25BCE10991" not in dummy_regs
        assert "25BCE10777" in dummy_regs
        assert tally["summary"]["real_count"] == len(tally["real_tally"])
        assert tally["summary"]["dummy_count"] == len(tally["dummy_tally"])


def test_ws_frame_auth_delta_ticks_cors_and_poll_cache():
    """Verify Bug 9 (no URL keys on WS), P3 (delta ticks), P5 (poll cache), P6 (single admin), CORS restriction."""
    from starlette.testclient import TestClient

    with TestClient(app) as client:
        # CORS blocks untrusted third-party origin outside test wildcard
        # Note: in ENVIRONMENT=test origins=['*']; verify delta tick omits unchanged stocks after first snapshot
        market_engine._last_broadcast_stocks.clear()
        full_delta = market_engine.build_delta_tick_payload("PRICE_TICK")
        assert len(full_delta["stocks"]) == 30
        empty_delta = market_engine.build_delta_tick_payload("PRICE_TICK")
        assert len(empty_delta["stocks"]) == 0  # Nothing changed -> 0 stocks emitted!

        # /api/v1/market/ticks returns cached payload without bumping seq
        seq_before = market_engine.seq
        poll = client.get("/api/v1/market/ticks?since_seq=0")
        assert poll.status_code == 200
        assert market_engine.seq == seq_before

        # Bug 9: URL query secret/token on WebSockets is rejected immediately
        with pytest.raises(Exception):
            with client.websocket_connect(f"/ws/admin?secret={ADMIN_TEST_KEY}"):
                pass
        with pytest.raises(Exception):
            with client.websocket_connect("/ws/market?token=leaked-jwt"):
                pass

        # Valid /ws/admin frame auth works cleanly and returns telemetry
        admin_login = client.post("/api/v1/auth/admin-login", json={"secret_key": ADMIN_TEST_KEY})
        assert admin_login.status_code == 200
        admin_jwt = admin_login.json()["access_token"]

        with client.websocket_connect("/ws/admin") as ws:
            ws.send_json({"type": "auth", "token": admin_jwt})
            telemetry = ws.receive_json()
            assert telemetry["event"] == "ADMIN_TELEMETRY"
            assert "triggered_era_ids" in telemetry["data"]

        # Valid /ws/market connects, receives SNAPSHOT, rejects expired/invalid token on auth frame
        with client.websocket_connect("/ws/market") as mws:
            snap = mws.receive_json()
            assert snap["event"] == "SNAPSHOT"
            mws.send_json({"type": "auth", "token": "invalid.jwt.token"})
            err = mws.receive_json()
            assert err["event"] == "AUTH_EXPIRED"

        # Multiple admin screens stay connected simultaneously & receive telemetry
        with client.websocket_connect("/ws/admin") as ws1:
            ws1.send_json({"type": "auth", "token": admin_jwt})
            t1 = ws1.receive_json()
            assert t1["event"] == "ADMIN_TELEMETRY"
            with client.websocket_connect("/ws/admin") as ws2:
                ws2.send_json({"type": "auth", "token": admin_jwt})
                t2 = ws2.receive_json()
                assert t2["event"] == "ADMIN_TELEMETRY"
                ws1.send_json({"type": "ping"})
                assert ws1.receive_json()["type"] == "pong"

        # Verify Cross-Site WebSocket Hijacking (CSWSH) Origin header check on /ws/market and /ws/admin
        with pytest.raises(Exception):
            with client.websocket_connect("/ws/market", headers={"Origin": "https://evil.example"}):
                pass
        with pytest.raises(Exception):
            with client.websocket_connect("/ws/admin", headers={"Origin": "https://evil.example"}):
                pass
        with client.websocket_connect("/ws/market", headers={"Origin": "http://testserver"}) as ws_ok:
            assert ws_ok.receive_json()["event"] == "SNAPSHOT"


@pytest.mark.asyncio
async def test_concurrent_same_stock_orders_concurrent_code_login_and_auth_lockouts():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

        # Pre-register 1 student and issue 1 permanent 5-char code -> 5 simultaneous logins all succeed cleanly!
        imp_single = await ac.post("/api/v1/admin/users/import-real", headers=admin_headers, json={
            "participants": [{"email": "race.login@vitbhopal.ac.in", "registration_no": "25BCE20001"}],
        })
        assert imp_single.status_code == 200
        single_code = imp_single.json()["issued_codes"][0]["login_code"]
        assert len(single_code) == 5

        race_logins = await asyncio.gather(*[
            ac.post("/api/v1/auth/login", json={
                "email": "race.login@vitbhopal.ac.in",
                "registration_no": "25BCE20001",
                "login_code": single_code,
            })
            for _ in range(5)
        ])
        assert all(r.status_code == 200 for r in race_logins)

        # Blocker 6: Attacker guessing 8+ wrong codes from one IP+reg gets 429 on that IP+reg, real phone on another IP works
        imp_victim = await ac.post("/api/v1/admin/users/import-real", headers=admin_headers, json={
            "participants": [{"email": "victim@vitbhopal.ac.in", "registration_no": "25BCE20002"}],
        })
        victim_code = imp_victim.json()["issued_codes"][0]["login_code"]
        for _ in range(9):
            bad = await ac.post(
                "/api/v1/auth/login",
                headers={"X-Real-IP": "203.0.113.10"},
                json={"email": "victim@vitbhopal.ac.in", "registration_no": "25BCE20002", "login_code": "BAD99"},
            )
        assert bad.status_code == 429
        victim_ok = await ac.post(
            "/api/v1/auth/login",
            headers={"X-Real-IP": "203.0.113.20"},
            json={"email": "victim@vitbhopal.ac.in", "registration_no": "25BCE20002", "login_code": victim_code},
        )
        assert victim_ok.status_code == 200

        # Campus NAT resilience: 40 distinct students mistyping behind 1 shared campus NAT IP never lock out student #41!
        shared_nat = {"X-Real-IP": "103.55.120.2"}
        for idx in range(40):
            nat_bad = await ac.post(
                "/api/v1/auth/login",
                headers=shared_nat,
                json={"email": f"nat{idx}@vitbhopal.ac.in", "registration_no": f"25NAT{idx:04d}", "login_code": "BAD11"},
            )
            assert nat_bad.status_code in (401, 403)
        nat_ok = await ac.post(
            "/api/v1/auth/login",
            headers=shared_nat,
            json={"email": "victim@vitbhopal.ac.in", "registration_no": "25BCE20002", "login_code": victim_code},
        )
        assert nat_ok.status_code == 200

        # Blocker 5: After 5 wrong admin guesses trigger 429, correct admin key STILL succeeds
        for i in range(6):
            r = await ac.post(
                "/api/v1/auth/admin-login",
                headers={"X-Real-IP": "198.51.100.5"},
                json={"secret_key": f"wrong-{i}"},
            )
        assert r.status_code == 429
        valid_admin = await ac.post(
            "/api/v1/auth/admin-login",
            headers={"X-Real-IP": "198.51.100.5"},
            json={"secret_key": ADMIN_TEST_KEY},
        )
        assert valid_admin.status_code == 200

        # Medium Bug 3: 5 simultaneous BUY orders on the same stock serialize price impact cleanly
        traders = []
        for idx in range(5):
            u = await _register_and_login(ac, f"group{idx}@vitbhopal.ac.in", f"25BCE2010{idx}")
            traders.append(u["access_token"])

        fills = await asyncio.gather(*[
            ac.post(
                "/api/v1/trade/order",
                headers={"Authorization": f"Bearer {tok}"},
                json={"symbol": "TMND", "action": "BUY", "quantity": 15, "client_order_id": f"sim-{i}"},
            )
            for i, tok in enumerate(traders)
        ])
        assert all(f.status_code == 200 for f in fills), [f.text for f in fills]
        fill_prices = sorted(f.json()["execution_price"] for f in fills)
        # All 5 fill prices must reflect incremental price impact, not the same frozen old quote
        assert len(set(fill_prices)) == 5

        # account_event_seq & candle gap backfill endpoint work cleanly
        before_ticks = (await ac.get("/api/v1/market/ticks?since_seq=0")).json()
        await ac.post("/api/v1/admin/topup", headers=admin_headers, json={"registration_no": "25BCE20100", "amount": 500.0})
        after_ticks = (await ac.get("/api/v1/market/ticks?since_seq=0")).json()
        assert after_ticks["account_event_seq"] > before_ticks["account_event_seq"]

        candles_res = await ac.get("/api/v1/market/candles?since_ts=0")
        assert candles_res.status_code == 200
        assert len(candles_res.json()["candles"]["TMND"]) >= 10


@pytest.mark.asyncio
async def test_standby_replication_pruning_and_atomic_restore_failure():
    from app.backup_manager import apply_snapshot_restore, write_pre_restore_backup
    from app.db import AsyncSessionLocal

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}
        sync_headers = {"X-Sync-Secret": SYNC_TEST_KEY}
        await _register_and_login(ac, "rep.user@vitbhopal.ac.in", "25BCE30001")

        snap = (await ac.get("/api/v1/system/snapshot", headers=admin_headers)).json()

        # Standby ahead of primary by >5 ticks does NOT permanently reject ?replicate=true
        snap["seq"] = 10
        market_engine.seq = 500
        backup_dir = Path(os.environ["BACKUP_DIR"])
        for old_pre in backup_dir.glob("pre_restore_*.json"):
            old_pre.unlink(missing_ok=True)

        rep = await ac.post(
            "/api/v1/system/restore?confirm=true&force=true&replicate=true",
            headers=sync_headers,
            json=snap,
        )
        assert rep.status_code == 200, rep.text
        # Automated standby replication must NOT create pre_restore_*.json files on every cycle
        assert len(list(backup_dir.glob("pre_restore_*.json"))) == 0

        # Manual pre-restore backups are bounded to at most 5 files
        async with AsyncSessionLocal() as db:
            for _ in range(7):
                await write_pre_restore_backup(db)
        assert len(list(backup_dir.glob("pre_restore_*.json"))) <= 5

        # Failed DB restore leaves live market_engine prices and is_market_open untouched
        live_price_before = market_engine.stocks["TMND"].current_price
        market_engine.is_market_open = True
        bad_snap = (await ac.get("/api/v1/system/snapshot", headers=admin_headers)).json()
        bad_snap["market_runtime"]["stocks"]["TMND"]["current_price"] = 99.00
        # Inject duplicate primary key id into wallets to force DB flush/commit IntegrityError
        if len(bad_snap["wallets"]) >= 1:
            dup_w = dict(bad_snap["wallets"][0])
            dup_w["user_id"] = "00000000-0000-0000-0000-000000000999"
            bad_snap["users"].append({
                **bad_snap["users"][0],
                "id": "00000000-0000-0000-0000-000000000999",
                "registration_no": "25BCE30999",
                "email": "dup@vitbhopal.ac.in",
            })
            bad_snap["wallets"].append(dup_w)

        async with AsyncSessionLocal() as db:
            with pytest.raises(Exception):
                await apply_snapshot_restore(db, bad_snap, allow_downgrade=True, backup_first=False)
        assert market_engine.stocks["TMND"].current_price == live_price_before
        assert market_engine.is_market_open is True
        assert market_engine.is_restoring is False


@pytest.mark.asyncio
async def test_dummy_demo_default_one_time_access_code():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

        # Wrong code for dummy demo username fails with 401
        wrong = await ac.post("/api/v1/auth/login", json={
            "email": "dummy@vitbhopal.ac.in",
            "registration_no": "25DMY0000",
            "login_code": "WRONG9",
        })
        assert wrong.status_code == 401

        # Default one-time access code succeeds on first login and places user in DUMMY cohort
        ok = await ac.post("/api/v1/auth/login", json={
            "email": "dummy@vitbhopal.ac.in",
            "registration_no": "25DMY0000",
            "login_code": "DUMMY26",
        })
        assert ok.status_code == 200, ok.text
        assert ok.json()["user"]["registration_no"] == "25DMY0000"
        assert ok.json()["user"]["cohort"] == "DUMMY"

        # Hardcoded organizer dummy demo works persistently on backend (while never exposed on UI)
        test_info = await ac.get("/api/v1/auth/test-access")
        assert test_info.status_code == 200
        assert test_info.json()["open_test_enabled"] is False
        assert "dummy_email" not in test_info.json()

        reuse = await ac.post("/api/v1/auth/login", json={
            "email": "dummy@vitbhopal.ac.in",
            "registration_no": "25DMY0000",
            "login_code": "DUMMY26",
        })
        assert reuse.status_code == 200

        # Autonomous bots (25DMY0001) remain blocked even with DUMMY26
        bot_attempt = await ac.post("/api/v1/auth/login", json={
            "email": "sim.bot01@dummy.genesis2026.in",
            "registration_no": "25DMY0001",
            "login_code": "DUMMY26",
        })
        assert bot_attempt.status_code == 403

        # Admin can issue a fresh 1-time code for 25DMY0000, while bots stay rejected
        reissue = await ac.post("/api/v1/admin/user/25DMY0000/issue-code", headers=admin_headers)
        assert reissue.status_code == 200
        fresh_code = reissue.json()["login_code"]
        relogin = await ac.post("/api/v1/auth/login", json={
            "email": "dummy@vitbhopal.ac.in",
            "registration_no": "25DMY0000",
            "login_code": fresh_code,
        })
        assert relogin.status_code == 200

        bot_issue = await ac.post("/api/v1/admin/user/25DMY0001/issue-code", headers=admin_headers)
        assert bot_issue.status_code == 400

        # Confirm 25DMY0000 stays isolated in DUMMY cohort and out of real_tally
        tally = (await ac.get("/api/v1/admin/tally", headers=admin_headers)).json()
        assert "25DMY0000" not in {p["registration_no"] for p in tally["real_tally"]}
        assert "25DMY0000" in {p["registration_no"] for p in tally["dummy_tally"]}


@pytest.mark.asyncio
async def test_security_hardening_cswsh_injection_privilege_and_forged_jwt():
    """Defensive regression tests covering CSWSH, forged JWTs, privilege escalation, SQLi, & bounds."""
    import base64
    import json as json_mod

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        student = await _register_and_login(ac, "sec.student@vitbhopal.ac.in", "25BCE88001")
        st_headers = {"Authorization": f"Bearer {student['access_token']}"}

        # 1. Forged alg=none JWT and wrong-signature JWT must return 401
        hdr_b64 = base64.urlsafe_b64encode(b'{"alg":"none","typ":"JWT"}').decode().rstrip("=")
        pay_b64 = base64.urlsafe_b64encode(
            json_mod.dumps({"sub": student["user"]["id"], "role": "ADMIN"}).encode()
        ).decode().rstrip("=")
        alg_none_tok = f"{hdr_b64}.{pay_b64}."
        assert (await ac.get("/api/v1/bootstrap", headers={"Authorization": f"Bearer {alg_none_tok}"})).status_code == 401
        assert (await ac.get("/api/v1/admin/overview", headers={"Authorization": f"Bearer {alg_none_tok}"})).status_code == 401

        # 2. Student JWT cannot access admin or system backup/restore endpoints
        for method, path in [
            ("GET", "/api/v1/admin/overview"),
            ("GET", "/api/v1/admin/tally"),
            ("GET", "/api/v1/system/snapshot"),
            ("POST", "/api/v1/admin/market/reset-prices"),
        ]:
            resp = await ac.request(method, path, headers=st_headers)
            assert resp.status_code == 403, f"Expected 403 on {method} {path}, got {resp.status_code}"

        # 3. SQLi / path traversal / negative / overflow order & topup inputs are rejected cleanly
        admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}
        assert (await ac.get("/api/v1/admin/user/' OR '1'='1", headers=admin_headers)).status_code == 422
        assert (await ac.post("/api/v1/admin/topup", headers=admin_headers, json={
            "registration_no": "25BCE88001", "amount": -500.0
        })).status_code == 422
        assert (await ac.post("/api/v1/admin/topup", headers=admin_headers, json={
            "registration_no": "25BCE88001", "amount": 100.123
        })).status_code == 422
        assert (await ac.post("/api/v1/trade/order", headers=st_headers, json={
            "symbol": "TMND", "action": "BUY", "quantity": -1, "client_order_id": "neg-1"
        })).status_code == 422
        assert (await ac.post("/api/v1/trade/order", headers=st_headers, json={
            "symbol": "TMND", "action": "BUY", "quantity": 999, "client_order_id": "over-1"
        })).status_code == 422


@pytest.mark.asyncio
async def test_open_test_access_code_and_full_market_reset(monkeypatch):
    """Verify OPEN_TEST_ACCESS_CODE (DUMMY26) admits anyone + dummy demo repeatedly, and reset wipes bot bloat."""
    from sqlalchemy import select
    from app.db import AsyncSessionLocal
    from app.main import settings

    monkeypatch.setattr(settings, "OPEN_TEST_ACCESS_CODE", "DUMMY26")
    transport = ASGITransport(app=app)
    admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        info = await ac.get("/api/v1/auth/test-access")
        assert info.status_code == 200
        assert info.json()["open_test_enabled"] is True
        assert info.json()["test_code"] == "DUMMY26"

        # Any unregistered tester can enter repeatedly with DUMMY26
        r1 = await ac.post("/api/v1/auth/login", json={
            "email": "walkin.tester@vitbhopal.ac.in",
            "registration_no": "25BCE55501",
            "login_code": "DUMMY26",
        })
        assert r1.status_code == 200, r1.text
        tok1 = r1.json()["access_token"]

        r1_again = await ac.post("/api/v1/auth/login", json={
            "email": "walkin.tester@vitbhopal.ac.in",
            "registration_no": "25BCE55501",
            "login_code": "DUMMY26",
        })
        assert r1_again.status_code == 200

        # Dedicated dummy account also logs in repeatedly with DUMMY26
        d1 = await ac.post("/api/v1/auth/login", json={
            "email": "dummy@vitbhopal.ac.in",
            "registration_no": "25DMY0000",
            "login_code": "DUMMY26",
        })
        assert d1.status_code == 200, d1.text
        d2_login = await ac.post("/api/v1/auth/login", json={
            "email": "dummy@vitbhopal.ac.in",
            "registration_no": "25DMY0000",
            "login_code": "DUMMY26",
        })
        assert d2_login.status_code == 200

        # Background sim bots must remain blocked from student login
        bot_login = await ac.post("/api/v1/auth/login", json={
            "email": "sim.bot01@dummy.genesis2026.in",
            "registration_no": "25DMY0001",
            "login_code": "DUMMY26",
        })
        assert bot_login.status_code == 403

        # Simulate bloated dummy bot holding + distorted price + real trade
        trade = await ac.post(
            "/api/v1/trade/order",
            headers={"Authorization": f"Bearer {tok1}"},
            json={"symbol": "TMND", "action": "BUY", "quantity": 2, "client_order_id": "open-reset-1"},
        )
        assert trade.status_code == 200

        market_engine.stocks["TMND"].current_price = 999.0
        market_engine.stocks["TMND"].anchor_price = 999.0

        reset_res = await ac.post("/api/v1/admin/market/reset-prices", headers=admin_headers)
        assert reset_res.status_code == 200
        rj = reset_res.json()
        assert rj["status"] == "RESET_COMPLETE"
        assert rj["dummies_reset"] >= 150
        assert market_engine.stocks["TMND"].current_price == market_engine.stocks["TMND"].base_price

        async with AsyncSessionLocal() as db:
            bot_u = (await db.execute(select(User).where(User.registration_no == "25DMY0001"))).scalar_one()
            bot_h = (await db.execute(select(Holding).where(Holding.user_id == bot_u.id))).scalars().all()
            bot_w = (await db.execute(select(Wallet).where(Wallet.user_id == bot_u.id))).scalar_one()
            assert bot_h == []
            assert float(bot_w.cash_balance) == float(settings.STARTING_CASH)

        # Full reset also restores REAL testers cleanly back to STARTING_CASH
        full_reset = await ac.post("/api/v1/admin/market/reset-prices?reset_real=true", headers=admin_headers)
        assert full_reset.status_code == 200
        assert full_reset.json()["real_reset"] >= 1
        boot = await ac.get("/api/v1/bootstrap", headers={"Authorization": f"Bearer {tok1}"})
        assert boot.status_code == 200
        assert boot.json()["portfolio"]["holdings"] == []
        assert float(boot.json()["portfolio"]["cash_balance"]) == float(settings.STARTING_CASH)


@pytest.mark.asyncio
async def test_permanent_excel_codes_5_default_codes_and_semi_admin_removed(monkeypatch):
    """Verify permanent 5-char codes (with pending email binding), 5 universal default codes, and complete semi-admin removal."""
    import app.config as cfg_mod
    import app.main as main_mod

    transport = ASGITransport(app=app)
    admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}
    five_defaults = "DEF01,DEF02,DEF03,DEF04,DEF05"
    monkeypatch.setattr(main_mod.settings, "DEFAULT_ACCESS_CODES", five_defaults)
    monkeypatch.setattr(cfg_mod.get_settings(), "DEFAULT_ACCESS_CODES", five_defaults)

    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        # 1. Removed semi-admin & self-request endpoints return 404
        assert (await ac.post("/api/v1/auth/request-code", json={"email": "a@vitbhopal.ac.in", "registration_no": "25BCE77701"})).status_code == 404
        assert (await ac.post("/api/v1/auth/semi-admin-login", json={"email": "a@vitbhopal.ac.in", "volunteer_code": "ABCD1234"})).status_code == 404
        assert (await ac.get("/api/v1/semi-admin/queue")).status_code == 404
        assert (await ac.post("/api/v1/semi-admin/issue-code", json={})).status_code == 404
        assert (await ac.post("/api/v1/admin/semi-admin/assign", headers=admin_headers, json={})).status_code == 404

        # 2. Spreadsheet import without emails seeds @pending.genesis2026.in + exact custom 5-char code
        imp = await ac.post("/api/v1/admin/users/import-real", headers=admin_headers, json={
            "participants": [{"registration_no": "25BCE77701", "full_name": "Anya Sharma", "login_code": "K7M9P"}],
        })
        assert imp.status_code == 200, imp.text
        assert imp.json()["issued_codes"][0]["login_code"] == "K7M9P"

        # Wrong code does NOT claim/bind email
        bad_try = await ac.post("/api/v1/auth/login", json={
            "email": "anya.sharma2025@vitbhopal.ac.in",
            "registration_no": "25BCE77701",
            "login_code": "WRONG",
        })
        assert bad_try.status_code == 401

        # First valid login binds her real @vitbhopal.ac.in email & succeeds cleanly
        st_login = await ac.post("/api/v1/auth/login", json={
            "email": "anya.sharma2025@vitbhopal.ac.in",
            "registration_no": "25BCE77701",
            "login_code": "K7M9P",
        })
        assert st_login.status_code == 200, st_login.text
        assert st_login.json()["user"]["email"] == "anya.sharma2025@vitbhopal.ac.in"
        assert "is_semi_admin" not in st_login.json()["user"]

        # Subsequent login with a different email for same reg_no is blocked (401), while real email + code works all time
        hijack = await ac.post("/api/v1/auth/login", json={
            "email": "other@vitbhopal.ac.in",
            "registration_no": "25BCE77701",
            "login_code": "K7M9P",
        })
        assert hijack.status_code == 401

        # 3. All 5 default universal codes work repeatedly for both existing participants & walk-ins!
        for dcode in five_defaults.split(","):
            existing_via_default = await ac.post("/api/v1/auth/login", json={
                "email": "anya.sharma2025@vitbhopal.ac.in",
                "registration_no": "25BCE77701",
                "login_code": dcode,
            })
            assert existing_via_default.status_code == 200, existing_via_default.text

        # Existing participant's own personal 5-char code K7M9P ALSO still works after using default codes!
        still_works = await ac.post("/api/v1/auth/login", json={
            "email": "anya.sharma2025@vitbhopal.ac.in",
            "registration_no": "25BCE77701",
            "login_code": "K7M9P",
        })
        assert still_works.status_code == 200

        # New attendee holding one of the 5 default codes gets admitted & keeps reusable access
        walkin = await ac.post("/api/v1/auth/login", json={
            "email": "walkin@vitbhopal.ac.in",
            "registration_no": "25BCE77799",
            "login_code": "DEF03",
            "full_name": "Walkin Trader",
        })
        assert walkin.status_code == 200, walkin.text
        walkin_again = await ac.post("/api/v1/auth/login", json={
            "email": "walkin@vitbhopal.ac.in",
            "registration_no": "25BCE77799",
            "login_code": "DEF05",
        })
        assert walkin_again.status_code == 200

        # Admin overview omits removed semi_admins & pending_requests
        ov = (await ac.get("/api/v1/admin/overview", headers=admin_headers)).json()
        assert "semi_admins" not in ov
        assert "pending_requests" not in ov


@pytest.mark.asyncio
async def test_returning_participant_logout_relogin_and_admin_delete():
    """Verify signed-out participants log straight back in permanently, and admin can delete junk accounts."""
    transport = ASGITransport(app=app)
    admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        imp = await ac.post("/api/v1/admin/users/import-real", headers=admin_headers, json={
            "participants": [{"email": "rejoin.user@vitbhopal.ac.in", "registration_no": "25BCE66601"}],
        })
        assert imp.status_code == 200
        code = imp.json()["issued_codes"][0]["login_code"]
        assert len(code) == 5

        l1 = await ac.post("/api/v1/auth/login", json={
            "email": "rejoin.user@vitbhopal.ac.in",
            "registration_no": "25BCE66601",
            "login_code": code,
        })
        assert l1.status_code == 200
        tok1 = l1.json()["access_token"]

        t1 = await ac.post(
            "/api/v1/trade/order",
            headers={"Authorization": f"Bearer {tok1}"},
            json={"symbol": "TMND", "action": "BUY", "quantity": 1, "client_order_id": "rejoin-t1"},
        )
        assert t1.status_code == 200

        lo = await ac.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {tok1}"})
        assert lo.status_code == 200

        # Same user signs right back in with the exact same permanent code and keeps their exact holdings!
        l2 = await ac.post("/api/v1/auth/login", json={
            "email": "rejoin.user@vitbhopal.ac.in",
            "registration_no": "25BCE66601",
            "login_code": code,
        })
        assert l2.status_code == 200, l2.text
        assert len(l2.json()["portfolio"]["holdings"]) == 1

        # Admin can remove a junk test account -> old login no longer works cleanly
        del_res = await ac.delete("/api/v1/admin/user/25BCE66601", headers=admin_headers)
        assert del_res.status_code == 200
        after_del = await ac.post("/api/v1/auth/login", json={
            "email": "rejoin.user@vitbhopal.ac.in",
            "registration_no": "25BCE66601",
            "login_code": code,
        })
        assert after_del.status_code == 403


@pytest.mark.asyncio
async def test_anti_script_abuse_and_socket_flood_gates(monkeypatch):
    """Verify per-reg login brute-force throttling, per-user DB read limits, and unauth WS queue caps."""
    import app.main as main_mod
    from starlette.testclient import TestClient

    transport = ASGITransport(app=app)
    admin_headers = {"X-Admin-Secret": ADMIN_TEST_KEY}

    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        imp = await ac.post("/api/v1/admin/users/import-real", headers=admin_headers, json={
            "participants": [{"email": "spam.read@vitbhopal.ac.in", "registration_no": "25BCE88802"}],
        })
        code = imp.json()["issued_codes"][0]["login_code"]

        # 1. Per-(ip, reg_no) brute-force throttling blocks repeated failed login guesses (429)
        statuses = []
        for i in range(10):
            r = await ac.post(
                "/api/v1/auth/login",
                headers={"X-Real-IP": "203.0.113.77"},
                json={"email": "spam.read@vitbhopal.ac.in", "registration_no": "25BCE88802", "login_code": f"BAD{i:02d}"},
            )
            statuses.append(r.status_code)
        assert 429 in statuses, f"Expected 429 on failed login brute-force: {statuses}"

        # 2. Per-user DB read throttling blocks rapid /portfolio/me & /bootstrap spam (>25 per 5s)
        lg = await ac.post("/api/v1/auth/login", json={
            "email": "spam.read@vitbhopal.ac.in",
            "registration_no": "25BCE88802",
            "login_code": code,
        })
        tok = lg.json()["access_token"]
        hdr = {"Authorization": f"Bearer {tok}"}

        read_codes = [
            (await ac.get("/api/v1/portfolio/me", headers=hdr)).status_code
            for _ in range(28)
        ]
        assert 429 in read_codes, f"Expected 429 on rapid DB read burst: {read_codes}"

    # 3. Unauthenticated WS handshake queue cap blocks socket-exhaustion scripts
    monkeypatch.setattr(main_mod, "MAX_UNAUTH_MARKET_SOCKETS", 1)
    with TestClient(app) as client:
        with client.websocket_connect("/ws/market") as ws1:
            assert ws1.receive_json()["event"] == "SNAPSHOT"
            with pytest.raises(Exception):
                with client.websocket_connect("/ws/market"):
                    pass


@pytest.mark.asyncio
async def test_standby_mode_protection_and_resilience(monkeypatch):
    """Verify STANDBY_MODE rejects trades (503) and blocks Supabase/standby overwrites until promoted."""
    import app.backup_manager as bm_mod
    import app.trading as tr_mod

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        u = await _register_and_login(ac, "standby.check@vitbhopal.ac.in", "25BCE99001")
        tok = u["access_token"]

        monkeypatch.setattr(tr_mod.settings, "STANDBY_MODE", True)
        monkeypatch.setattr(bm_mod.settings, "STANDBY_MODE", True)

        blocked = await ac.post(
            "/api/v1/trade/order",
            headers={"Authorization": f"Bearer {tok}"},
            json={"symbol": "TMND", "action": "BUY", "quantity": 1, "client_order_id": "standby-blk-1"},
        )
        assert blocked.status_code == 503

        cyc = await bm_mod.execute_full_backup_cycle(save_checkpoint=False, force=False)
        assert cyc["skipped"] is True and cyc["reason"] == "standby_mode"







