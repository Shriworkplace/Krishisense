# KrishiSense ESP32 Firmware (Option C)

Two-part layout matching Section 12 of the Option C implementation plan:

- `firmware/domain/water_balance.h` — Pure C++ crop water balance, Hargreaves ET₀ (FAO-56 Eq. 52), and decision priority rules. The ESP32 is the single authoritative writer for final irrigation decisions.
- `firmware/platform/krishisense_esp32/krishisense_esp32.ino` — Simultaneous `WIFI_AP_STA` sketch serving local status endpoints (`/local/status`, `/local/today`, `/local/readings`, `/local/events`) and initiating outbound HTTPS sync to `POST /api/v1/device/sync`.

## Hardware Connectivity Guidance

- Use the farm's existing internet-connected Wi-Fi router if available, or leave a powered cellular Wi-Fi router with an active data plan at the farm for unattended remote uploads.
- A phone hotspot works for testing while present. When it leaves, the ESP32 keeps logging locally while remote updates pause.
- Save two bookmarks on your phone during setup: **At farm** (protected controller Wi-Fi address) and **Away from farm** (private HTTPS dashboard).
- Provision a trusted local HTTPS certificate before enabling local writes (`POST /local/events`).
- No remote pump start or relay control exists in this release.
