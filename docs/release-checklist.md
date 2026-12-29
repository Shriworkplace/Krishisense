# KrishiSense (Option C) Release Checklist

## Release Gates

- [ ] Empty SQLite database verified: zero fake plots, weather, or sensor readings; `public_signup` is `false`.
- [ ] Single owner credentials configured securely and lost-phone recovery (`python -m api.jobs.setup_owner`) verified.
- [ ] Persistent SQLite volume mounted (never ephemeral disk); daily backup tested (`python -m api.jobs.backup`).
- [ ] HTTPS active remotely with `COOKIE_SECURE=true` and strong `KRISHISENSE_SECRET_KEY`.
- [ ] Farm router outage tested: nearby phone still reaches ESP32 local page; remote dashboard shows `Farm connection lost`.
- [ ] Two-way sync tested: remote watering shows `Waiting for controller`, then `Applied by controller` after sync.
- [ ] Device credential verified unable to open owner session routes.
- [ ] No remote pump start or relay control endpoints exist.
- [ ] Marathi (`mr`) and Hindi (`hi`) reviewed by a human reader on a `320px` phone screen.

## Bench Validation Targets

1. **Contact check**: Controlled air gaps (0.2, 0.5, 1 mm) in clay, 10 trials per condition.
2. **Cracking soil**: Track one-sided gap detection and false positives on drying clay.
3. **Moisture calibration**: Independent tray water measurements vs calibrated sensor readings (proposed MAE < 0.03 m³/m³).
4. **Timed discharge**: Collected volume vs elapsed time (proposed target within 10%).
5. **Advisory pilot**: Run alongside farmer decisions before enabling automatic corrections.
