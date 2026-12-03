from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    ENVIRONMENT: str = "production"
    DATABASE_URL: str = "sqlite+aiosqlite:///./genesis_local.db"
    SECRET_KEY: str = "genesis_jwt_secret_key_2026_vitb_change_in_prod"
    ADMIN_SECRET_KEY: str = "genesis_admin_master_2026"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480

    # Market Mechanics & Risk Guardrails
    STARTING_CASH: float = 25000.00
    PRICE_FLOOR: float = 10.00
    MAX_CONCENTRATION_PCT: float = 0.35
    MAX_SHARES_PER_STOCK: int = 40
    SHORT_COLLATERAL_RATIO: float = 1.00
    SHORT_SQUEEZE_THRESHOLD: float = 1.80  # +80% forced cover

    # Real-Time Tick & Snapshot Intervals
    TICK_INTERVAL_SECONDS: float = 1.0
    JITTER_INTERVAL_SECONDS: float = 2.0
    SNAPSHOT_INTERVAL_SECONDS: float = 10.0
    SUPABASE_MIN_INTERVAL_SECONDS: float = 15.0
    BACKUP_DIR: str = "./backups"
    AUTO_RESTORE_ON_BOOT: bool = True
    STANDBY_MODE: bool = False
    STANDBY_SYNC_URL: str = ""
    PRIMARY_SYNC_URL: str = ""
    STANDBY_SYNC_SECRET: str = "genesis_standby_sync_2026"

    # Tier-3 Off-Site Supabase Cloud Vault (zero-latency async mirror)
    SUPABASE_URL: str = ""
    SUPABASE_SERVICE_KEY: str = ""
    SUPABASE_DB_URL: str = ""
    SUPABASE_SNAPSHOT_TABLE: str = "genesis_snapshots"

    # Per-user rate limit (never by IP due to auditorium NAT)
    ORDER_RATE_LIMIT_WINDOW_SEC: float = 2.0
    ORDER_RATE_LIMIT_MAX_ORDERS: int = 5

    # Default empty = same-origin only (no wildcard third-party site access)
    CORS_ORIGINS: str = ""

    # Dedicated dummy demo user with default single-use access code (leaves 25DMY0001.. bots locked)
    DUMMY_DEMO_EMAIL: str = "dummy@vitbhopal.ac.in"
    DUMMY_DEMO_REG_NO: str = "25DMY0000"
    DUMMY_DEFAULT_ACCESS_CODE: str = "DUMMY26"
    # Temporary reusable open access code shown on LoginGate (keep "" in production so students request check-in codes)
    OPEN_TEST_ACCESS_CODE: str = ""
    # Comma-separated list of 5 reusable universal 5-char access codes (stored in .env, never exposed publicly)
    DEFAULT_ACCESS_CODES: str = ""

    class Config:
        env_file = ".env"
        extra = "ignore"


_DEFAULT_INSECURE_VALUES = {
    "",
    "genesis_jwt_secret_key_2026_vitb_change_in_prod",
    "genesis_jwt_secret_2026_prod_change_me",
    "genesis_jwt_secret_2026_prod",
    "genesis_admin_master_2026",
    "genesis_standby_sync_2026",
}


def validate_security_settings(s: Settings) -> None:
    """Refuse to start with default, empty, short, or reused secret keys outside tests."""
    if s.ENVIRONMENT == "test":
        return
    for name in ("SECRET_KEY", "ADMIN_SECRET_KEY", "STANDBY_SYNC_SECRET"):
        val = (getattr(s, name, "") or "").strip()
        if val in _DEFAULT_INSECURE_VALUES or val.startswith("CHANGE_ME_") or len(val) < 16:
            raise RuntimeError(
                f"FATAL: {name} is unset, too short (<16 chars), or matches a known default. "
                f"Set a unique strong {name} in .env before starting."
            )
    if s.SECRET_KEY == s.ADMIN_SECRET_KEY or s.STANDBY_SYNC_SECRET == s.ADMIN_SECRET_KEY or s.STANDBY_SYNC_SECRET == s.SECRET_KEY:
        raise RuntimeError(
            "FATAL: SECRET_KEY, ADMIN_SECRET_KEY, and STANDBY_SYNC_SECRET must all be distinct values."
        )


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    validate_security_settings(s)
    return s

