"""CLI helper to configure or reset the single private owner credentials.

Usage:
    python -m api.jobs.setup_owner --email owner@example.com --password "YourStrongPassword"
"""

from __future__ import annotations

import argparse

from api.auth import hash_password
from api.db import db, utc_now_iso


def main() -> None:
    parser = argparse.ArgumentParser(description="Configure or reset KrishiSense owner credentials.")
    parser.add_argument("--email", required=True)
    parser.add_argument("--password", required=True)
    parser.add_argument("--name", default="Farm Owner")
    args = parser.parse_args()
    if len(args.password) < 8:
        raise SystemExit("Password must be at least 8 characters.")
    db.init_schema()
    db.execute(
        "UPDATE owner_settings SET owner_email = ?, owner_name = ?, password_hash = ?, updated_at = ? WHERE id = 1",
        (args.email.strip().lower(), args.name.strip(), hash_password(args.password), utc_now_iso()),
    )
    print(f"Owner credentials updated for {args.email.strip().lower()}.")


if __name__ == "__main__":
    main()
