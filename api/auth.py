"""Single-owner authentication and revocable device token guards (Option C).

Public registration and multi-farm roles are intentionally absent.
"""

from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException, Request, status

from api.config import settings
from api.db import db, new_id, utc_now_iso

_hasher = PasswordHasher()
SESSION_COOKIE_NAME = "ks_session"


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def canonical_payload_hash(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def get_owner_settings() -> dict[str, Any]:
    row = db.fetch_one("SELECT * FROM owner_settings WHERE id = 1")
    if not row:
        db.init_schema()
        row = db.fetch_one("SELECT * FROM owner_settings WHERE id = 1")
    assert row is not None
    return row


def is_owner_configured() -> bool:
    owner = get_owner_settings()
    return bool(owner.get("owner_email") and owner.get("password_hash"))


def create_session() -> tuple[str, str]:
    raw_token = secrets.token_urlsafe(32)
    expires_at = (
        datetime.now(timezone.utc) + timedelta(days=settings.session_ttl_days)
    ).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    db.execute(
        "INSERT INTO sessions (id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)",
        (new_id("ses"), hash_token(raw_token), expires_at, utc_now_iso()),
    )
    return raw_token, expires_at


def revoke_session(raw_token: str | None) -> None:
    if not raw_token:
        return
    db.execute("DELETE FROM sessions WHERE token_hash = ?", (hash_token(raw_token),))


def _extract_token(request: Request) -> str | None:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
        if token:
            return token
    return request.cookies.get(SESSION_COOKIE_NAME)


def require_owner(request: Request) -> dict[str, Any]:
    token = _extract_token(request)
    # Explicitly ensure a device token can NEVER authenticate as an owner session
    if token and token.startswith("ksd_"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "device_token_forbidden", "field": "session", "action": "Device credentials cannot access owner sessions."},
        )
    if not token:
        if settings.demo_open_access:
            owner = get_owner_settings()
            return {
                "owner_email": owner["owner_email"],
                "owner_name": owner["owner_name"],
                "farm_name": owner["farm_name"],
                "timezone": owner["timezone"],
                "language": owner["language"],
                "latitude": owner["latitude"],
                "longitude": owner["longitude"],
                "local_access_url": owner["local_access_url"],
                "paired_device_id": owner["paired_device_id"],
                "last_controller_sync_at": owner["last_controller_sync_at"],
            }
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "authentication_required", "field": "session", "action": "Sign in as the farm owner."},
        )
    row = db.fetch_one("SELECT expires_at FROM sessions WHERE token_hash = ?", (hash_token(token),))
    if not row:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "invalid_session", "field": "session", "action": "Sign in again."},
        )
    expires_at = datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00"))
    if expires_at <= datetime.now(timezone.utc):
        revoke_session(token)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "session_expired", "field": "session", "action": "Sign in again."},
        )
    owner = get_owner_settings()
    return {
        "owner_email": owner["owner_email"],
        "owner_name": owner["owner_name"],
        "farm_name": owner["farm_name"],
        "timezone": owner["timezone"],
        "language": owner["language"],
        "latitude": owner["latitude"],
        "longitude": owner["longitude"],
        "local_access_url": owner["local_access_url"],
        "paired_device_id": owner["paired_device_id"],
        "last_controller_sync_at": owner["last_controller_sync_at"],
    }


def require_zone(zone_id: str) -> dict[str, Any]:
    zone = db.fetch_one(
        """
        SELECT z.*, f.name AS field_name, f.area_value, f.area_unit, f.soil_type,
               f.latitude AS field_lat, f.longitude AS field_lon
        FROM zones z
        JOIN fields f ON f.id = z.field_id
        WHERE z.id = ?
        """,
        (zone_id,),
    )
    if not zone:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "zone_not_found", "field": "zone_id", "action": "Select a valid field plot."},
        )
    return zone


def authenticate_device(request: Request) -> dict[str, Any]:
    token = _extract_token(request) or request.headers.get("X-Device-Token", "")
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "device_auth_required", "field": "device_token", "action": "Provide a valid device credential."},
        )
    device = db.fetch_one(
        "SELECT * FROM devices WHERE token_hash = ? AND status = 'active'",
        (hash_token(token),),
    )
    if not device:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "invalid_device_token", "field": "device_token", "action": "Re-claim or rotate the device credential."},
        )
    return device


def owner_dep(owner: dict[str, Any] = Depends(require_owner)) -> dict[str, Any]:
    return owner
