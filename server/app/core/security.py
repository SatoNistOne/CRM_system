from datetime import datetime, timedelta, timezone
from uuid import UUID

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError

from app.core.config import Settings

hasher = PasswordHasher()
dummy_hash = hasher.hash("unused-login-timing-reference")


def verify_password(password_hash: str | None, password: str) -> bool:
    try:
        verified = hasher.verify(password_hash or dummy_hash, password)
        return verified and password_hash is not None
    except VerificationError:
        return False


def issue_token(user_id: UUID, auth_version: int, settings: Settings) -> tuple[str, datetime]:
    now = datetime.now(timezone.utc)
    expires = now + timedelta(minutes=settings.token_minutes)
    token = jwt.encode(
        {"sub": str(user_id), "ver": auth_version, "iat": now, "exp": expires, "aud": "kontur-crm"},
        settings.jwt_secret,
        algorithm="HS256",
    )
    return token, expires


def read_token(token: str, settings: Settings) -> tuple[UUID, float, int]:
    claims = jwt.decode(
        token,
        settings.jwt_secret,
        algorithms=["HS256"],
        audience="kontur-crm",
        options={"require": ["sub", "exp", "iat"]},
    )
    return UUID(claims["sub"]), float(claims["exp"]), int(claims.get("ver", 0))
