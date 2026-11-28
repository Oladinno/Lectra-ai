import ssl
import logging
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.exc import DisconnectionError
from config import settings

logger = logging.getLogger(__name__)

# Create engine for Neon database using pure-python pg8000 driver
db_url = settings.DATABASE_URL

# Normalize to postgresql+pg8000:// scheme
if db_url.startswith("postgresql://"):
    db_url = db_url.replace("postgresql://", "postgresql+pg8000://", 1)
elif db_url.startswith("postgres://"):
    db_url = db_url.replace("postgres://", "postgresql+pg8000://", 1)

# pg8000 does NOT accept ?sslmode= in the URL — strip it and use ssl_context instead
if "?" in db_url:
    db_url = db_url.split("?")[0]

# Build an SSL context that requires certificate verification (Neon uses valid certs)
ssl_context = ssl.create_default_context()

engine = create_engine(
    db_url,
    connect_args={"ssl_context": ssl_context},
    # pool_pre_ping sends a lightweight "SELECT 1" before every checkout.
    # When Neon has already closed the TCP connection, pg8000 raises an
    # InterfaceError; SQLAlchemy catches it, discards the stale connection,
    # and opens a fresh one — all transparently.
    pool_pre_ping=True,
    # Recycle connections every 2 minutes.  Neon's serverless proxy closes
    # idle connections much faster than the original 5-minute setting, so
    # connections were going stale between requests.
    pool_recycle=120,
    # Small pool for a serverless DB — Neon free tier limits concurrency.
    pool_size=3,
    max_overflow=1,
    # Give up waiting for a connection after 30 s rather than hanging forever.
    pool_timeout=30,
)

# ---------------------------------------------------------------------------
# Pessimistic disconnect handling
# ---------------------------------------------------------------------------
# When pg8000 tries to send a termination packet on a socket that Neon has
# already torn down, it raises pg8000.exceptions.InterfaceError("network
# error") which wraps a BrokenPipeError.  The event below catches that at the
# SQLAlchemy level, marks the connection as invalid so the pool discards it,
# and suppresses the noisy traceback.
# ---------------------------------------------------------------------------
@event.listens_for(engine, "handle_error")
def _handle_db_error(exception_context):
    """Invalidate the connection on any network-level error so the pool
    immediately discards it instead of returning a broken socket."""
    exc = exception_context.original_exception
    # pg8000 wraps BrokenPipeError as InterfaceError; treat it as a disconnect.
    if "network error" in str(exc).lower() or isinstance(exc, BrokenPipeError):
        logger.warning("Stale DB connection detected and invalidated: %s", exc)
        exception_context.invalidate_pool_on_disconnect = True
        raise DisconnectionError() from exc

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

def ensure_auth_schema():
    """
    Apply lightweight schema updates for Google auth on existing Neon DBs.
    create_all() will not alter columns on tables that already exist.
    """
    statements = [
        "ALTER TABLE users ALTER COLUMN hashed_password DROP NOT NULL",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id VARCHAR",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider VARCHAR DEFAULT 'email'",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR DEFAULT 'student'",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE",
        "ALTER TABLE lectures ADD COLUMN IF NOT EXISTS course_id VARCHAR",
        "ALTER TABLE lectures ADD COLUMN IF NOT EXISTS recording_request_id VARCHAR",
        "ALTER TABLE recording_requests ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMP",
        "ALTER TABLE recording_requests ADD COLUMN IF NOT EXISTS consumed_lecture_id VARCHAR",
        "ALTER TABLE courses ADD COLUMN IF NOT EXISTS academic_term VARCHAR",
        "ALTER TABLE courses ADD COLUMN IF NOT EXISTS recording_enabled BOOLEAN DEFAULT FALSE",
        "ALTER TABLE courses ADD COLUMN IF NOT EXISTS recording_conditions VARCHAR",
        "ALTER TABLE courses ADD COLUMN IF NOT EXISTS recording_expires_at TIMESTAMP",
        "ALTER TABLE courses ADD COLUMN IF NOT EXISTS recording_revoked_at TIMESTAMP",
        "ALTER TABLE lectures ADD COLUMN IF NOT EXISTS lecture_session_id VARCHAR",
    ]
    with engine.begin() as conn:
        for stmt in statements:
            try:
                conn.execute(text(stmt))
            except Exception:
                # Column already in desired state or table not created yet
                pass
        # Unique index for google_id (ignore if already present)
        try:
            conn.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_google_id "
                    "ON users (google_id) WHERE google_id IS NOT NULL"
                )
            )
        except Exception:
            pass

def seed_admin_user():
    """
    Ensure one email/password admin exists when ADMIN_EMAIL is set.
    ADMIN_PASSWORD is required only when that email is not already a user.
    An existing account is promoted to admin. Its password is left unchanged.
    """
    import os
    import bcrypt
    import models

    email = os.getenv("ADMIN_EMAIL", "").strip().lower()
    password = os.getenv("ADMIN_PASSWORD", "")
    if not email:
        return

    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.email == email).first()
        if user is None:
            if not password:
                logger.warning("ADMIN_EMAIL is set but that user does not exist and ADMIN_PASSWORD is missing")
                return
            user = models.User(
                email=email,
                hashed_password=bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8"),
                auth_provider="email",
                role="admin",
                is_active=True,
            )
            db.add(user)
            logger.info("Created admin user %s", email)
        else:
            user.role = "admin"
            user.is_active = True
            if password and not user.hashed_password:
                user.hashed_password = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
            logger.info("Promoted %s to admin", email)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to seed admin user")
    finally:
        db.close()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
