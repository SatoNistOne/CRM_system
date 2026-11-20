import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str
    jwt_secret: str
    origins: tuple[str, ...]
    token_minutes: int = 60

    @classmethod
    def from_env(cls) -> "Settings":
        secret = os.environ.get("JWT_SECRET", "")
        if len(secret.encode()) < 32:
            raise RuntimeError("JWT_SECRET must contain at least 32 bytes")
        origins = os.environ.get(
            "CRM_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,crm://app,https://localhost"
        )
        return cls(
            os.environ["DATABASE_URL"],
            secret,
            tuple(origin.strip() for origin in origins.split(",") if origin.strip()),
        )
