"""Single-owner authentication and settings routes (Option C — no public signup)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from api.auth import (
    SESSION_COOKIE_NAME,
    create_session,
    get_owner_settings,
    hash_password,
    is_owner_configured,
    owner_dep,
    revoke_session,
    verify_password,
)
from api.config import settings
from api.db import db, utc_now_iso
from api.jobs.backup import run_backup
from api.schemas import InitialOwnerSetupRequest, LoginRequest, OwnerSettingsUpdateRequest

router = APIRouter(tags=["owner"])


def _set_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        max_age=settings.session_ttl_days * 86400,
        path="/",
    )


@router.get("/auth/status")
def auth_status() -> dict[str, Any]:
    return {
        "owner_configured": is_owner_configured(),
        "public_signup": False,
        "demo_open_access": settings.demo_open_access,
    }


@router.post("/auth/setup-owner", status_code=status.HTTP_201_CREATED)
def setup_owner_once(payload: InitialOwnerSetupRequest, response: Response) -> dict[str, Any]:
    """One-time owner setup allowed strictly when no owner password exists yet."""
    if is_owner_configured():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "owner_already_configured",
                "field": "owner",
                "action": "Public registration is disabled. Sign in with the existing owner account.",
            },
        )
    now = utc_now_iso()
    db.execute(
        """
        UPDATE owner_settings
        SET owner_email = ?, owner_name = ?, password_hash = ?, farm_name = ?,
            timezone = ?, language = ?, latitude = ?, longitude = ?,
            local_access_url = ?, updated_at = ?
        WHERE id = 1
        """,
        (
            payload.email,
            payload.owner_name.strip(),
            hash_password(payload.password),
            payload.farm_name.strip() if payload.farm_name else None,
            payload.timezone.strip(),
            payload.language,
            payload.latitude,
            payload.longitude,
            payload.local_access_url.strip() if payload.local_access_url else None,
            now,
        ),
    )
    token, expires_at = create_session()
    _set_cookie(response, token)
    owner = get_owner_settings()
    return {
        "owner": {
            "owner_email": owner["owner_email"],
            "owner_name": owner["owner_name"],
            "farm_name": owner["farm_name"],
            "timezone": owner["timezone"],
            "language": owner["language"],
            "latitude": owner["latitude"],
            "longitude": owner["longitude"],
            "local_access_url": owner["local_access_url"],
        },
        "token": token,
        "expires_at": expires_at,
    }


@router.post("/auth/login")
def login(payload: LoginRequest, response: Response) -> dict[str, Any]:
    owner = get_owner_settings()
    if not owner.get("owner_email") or not owner.get("password_hash"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "owner_not_configured", "field": "owner", "action": "Complete one-time owner setup first."},
        )
    email = payload.email.strip().lower()
    if email != owner["owner_email"] or not verify_password(payload.password, owner["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "invalid_credentials", "field": "email", "action": "Check your owner email and password."},
        )
    token, expires_at = create_session()
    _set_cookie(response, token)
    return {
        "owner": {
            "owner_email": owner["owner_email"],
            "owner_name": owner["owner_name"],
            "farm_name": owner["farm_name"],
            "timezone": owner["timezone"],
            "language": owner["language"],
            "latitude": owner["latitude"],
            "longitude": owner["longitude"],
            "local_access_url": owner["local_access_url"],
            "last_controller_sync_at": owner["last_controller_sync_at"],
        },
        "token": token,
        "expires_at": expires_at,
    }


@router.post("/auth/logout")
def logout(request: Request, response: Response) -> dict[str, str]:
    auth_header = request.headers.get("Authorization", "")
    token = auth_header[7:].strip() if auth_header.startswith("Bearer ") else request.cookies.get(SESSION_COOKIE_NAME)
    revoke_session(token)
    response.delete_cookie(SESSION_COOKIE_NAME, path="/")
    return {"status": "signed_out"}


@router.get("/owner/settings")
def get_settings(owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    return {"owner": owner}


@router.patch("/owner/settings")
def update_settings(payload: OwnerSettingsUpdateRequest, owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, Any]:
    cur = get_owner_settings()
    now = utc_now_iso()
    db.execute(
        """
        UPDATE owner_settings
        SET owner_name = ?, farm_name = ?, timezone = ?, language = ?,
            latitude = ?, longitude = ?, local_access_url = ?, updated_at = ?
        WHERE id = 1
        """,
        (
            payload.owner_name.strip() if payload.owner_name is not None else cur["owner_name"],
            payload.farm_name.strip() if payload.farm_name is not None else cur["farm_name"],
            payload.timezone.strip() if payload.timezone is not None else cur["timezone"],
            payload.language if payload.language is not None else cur["language"],
            payload.latitude if payload.latitude is not None else cur["latitude"],
            payload.longitude if payload.longitude is not None else cur["longitude"],
            payload.local_access_url.strip() if payload.local_access_url is not None else cur["local_access_url"],
            now,
        ),
    )
    updated = get_owner_settings()
    return {
        "owner": {
            "owner_email": updated["owner_email"],
            "owner_name": updated["owner_name"],
            "farm_name": updated["farm_name"],
            "timezone": updated["timezone"],
            "language": updated["language"],
            "latitude": updated["latitude"],
            "longitude": updated["longitude"],
            "local_access_url": updated["local_access_url"],
            "last_controller_sync_at": updated["last_controller_sync_at"],
        }
    }


@router.post("/owner/backup")
def trigger_backup(_owner: dict[str, Any] = Depends(owner_dep)) -> dict[str, str]:
    path = run_backup()
    return {"status": "backup_created", "path": path}
