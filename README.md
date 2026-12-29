# KrishiSense (Option C — One Private Farm)

Mobile-first smart irrigation and crop monitoring web app built strictly to **Option C** (`MaatiPulse-Option-C.md`), keeping the original name **KrishiSense**.

- **One private owner, one farm**: Optional multiple plots and seasons. No public registration, user roles, farmer directory, multi-farm management, or district comparisons.
- **Local + remote with automatic two-way sync**: The ESP32 controller runs the validated calculations locally (`firmware/domain/water_balance.h`), serves a protected Wi-Fi AP interface at the farm, and syncs outbound via `POST /api/v1/device/sync` to this private FastAPI + SQLite service.
- **Single authoritative decision writer**: The server mirrors the controller's published decision and surfaces `waiting_for_controller`, `catching_up`, `synced`, and `farm_connection_lost` states honestly.
- **Zero fabricated data**: Starts from an empty SQLite schema with a single `owner_settings` record.
- **Manual pump safety**: No remote pump start or relay control endpoints exist anywhere in the API or firmware.
- **Three languages**: English, Marathi (`मराठी`), and Hindi (`हिन्दी`) with optional on-demand read-aloud.

## Quick Start (Local Development)

1. Install Python dependencies:

```bash
pip install -r requirements.txt
```

2. Run the server (uses a single persistent SQLite file `./krishisense.db`):

```bash
uvicorn api.main:app --reload --port 8000
```

3. Open `http://localhost:8000` to complete the **one-time owner setup** (or preconfigure via `OWNER_EMAIL` and `OWNER_PASSWORD` in `.env` or `python -m api.jobs.setup_owner --email ... --password ...`).

4. Run automated tests:

```bash
pytest -v
```

## Database Backups

Create a consistent online SQLite snapshot anytime from **Farm settings and backup** in the app or via CLI:

```bash
python -m api.jobs.backup
```

## Project Structure

- `web/` — Shared mobile-first HTML, CSS, ES modules, IndexedDB offline queue, Service Worker (`sw.js`), and `en`/`mr`/`hi` locales.
- `api/` — Private single-owner FastAPI service (`auth.py`, `db.py`, `schemas.py`, `routes/owner.py`, `routes/fields_zones.py`, `routes/device_sync.py`), weather & backup jobs (`jobs/`), and pure Python domain reference (`domain/`).
- `db/migrations/sqlite_schema.sql` — Single persistent SQLite schema with zero fake farms or readings.
- `firmware/domain/` — C++ pure water balance, Hargreaves ET₀, and decision priority engine.
- `firmware/platform/` — ESP32 simultaneous AP+STA sketch serving `/local/*` and syncing outbound to `/api/v1/device/sync`.
- `tests/` — Unit tests (`test_domain.py`) and Option C API acceptance tests (`test_api.py`).
- `docs/release-checklist.md` — Option C release gates and bench validation protocol.
