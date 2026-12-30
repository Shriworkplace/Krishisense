-- KrishiSense SQLite Schema (Option C — One Private Farm)
-- No public signup, no multi-farm roles, no district comparisons, no seeded fake readings.
-- One settings record (owner_settings) is initialized on first run.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS owner_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    owner_email TEXT,
    owner_name TEXT NOT NULL DEFAULT 'Farm Owner',
    password_hash TEXT,
    farm_name TEXT,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'mr', 'hi')),
    latitude REAL,
    longitude REAL,
    paired_device_id TEXT,
    local_access_url TEXT,
    last_controller_sync_at TEXT,
    controller_applied_cursor INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS crop_profiles (
    id TEXT PRIMARY KEY,
    crop_code TEXT NOT NULL,
    display_name TEXT NOT NULL,
    sowing_window TEXT,
    stage_lengths_json TEXT NOT NULL,
    kc_values_json TEXT NOT NULL,
    root_depth_min_m REAL NOT NULL,
    root_depth_max_m REAL NOT NULL,
    depletion_fraction REAL,
    rain_deferral_coverage_ratio REAL,
    source TEXT NOT NULL,
    version TEXT NOT NULL,
    reviewer TEXT,
    approved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS soil_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    soil_type TEXT NOT NULL,
    depth_m REAL,
    restrictions TEXT,
    field_capacity_m3_m3 REAL,
    wilting_point_m3_m3 REAL,
    source TEXT,
    sample_date TEXT,
    version TEXT NOT NULL DEFAULT '1.0',
    reviewer TEXT,
    approved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    CHECK (
        field_capacity_m3_m3 IS NULL OR wilting_point_m3_m3 IS NULL
        OR field_capacity_m3_m3 > wilting_point_m3_m3
    )
);

CREATE TABLE IF NOT EXISTS pumps (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    irrigation_method TEXT NOT NULL,
    application_efficiency REAL,
    efficiency_verified INTEGER NOT NULL DEFAULT 0,
    max_runtime_minutes INTEGER,
    shared_notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS flow_tests (
    id TEXT PRIMARY KEY,
    pump_id TEXT NOT NULL REFERENCES pumps(id) ON DELETE CASCADE,
    flow_lps REAL NOT NULL CHECK (flow_lps > 0),
    method TEXT NOT NULL,
    collected_volume_l REAL,
    elapsed_seconds REAL,
    measured_on TEXT NOT NULL,
    notes TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS power_windows (
    id TEXT PRIMARY KEY,
    pump_id TEXT NOT NULL REFERENCES pumps(id) ON DELETE CASCADE,
    weekday INTEGER,
    exception_date TEXT,
    is_available INTEGER NOT NULL DEFAULT 1,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fields (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    latitude REAL,
    longitude REAL,
    area_value REAL NOT NULL CHECK (area_value > 0),
    area_unit TEXT NOT NULL CHECK (area_unit IN ('acre', 'hectare', 'sqm', 'guntha')),
    area_sqm REAL NOT NULL CHECK (area_sqm > 0),
    soil_type TEXT,
    soil_depth_m REAL,
    restrictions TEXT,
    soil_profile_id TEXT REFERENCES soil_profiles(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS zones (
    id TEXT PRIMARY KEY,
    field_id TEXT NOT NULL REFERENCES fields(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    area_sqm REAL NOT NULL CHECK (area_sqm > 0),
    soil_profile_id TEXT REFERENCES soil_profiles(id),
    pump_id TEXT REFERENCES pumps(id),
    area_served_sqm REAL,
    irrigation_method TEXT,
    starting_deficit_mm REAL,
    starting_deficit_date TEXT,
    starting_deficit_source TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS seasons (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    crop_code TEXT NOT NULL,
    crop_name TEXT NOT NULL,
    variety TEXT,
    sowing_date TEXT NOT NULL,
    expected_harvest_date TEXT,
    actual_harvest_date TEXT,
    season_label TEXT,
    planting_method TEXT,
    planting_conditions TEXT,
    status TEXT NOT NULL CHECK (status IN ('planned', 'active', 'closed')),
    crop_profile_id TEXT REFERENCES crop_profiles(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_seasons_zone_status ON seasons(zone_id, status);

CREATE TABLE IF NOT EXISTS stage_observations (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    observed_date TEXT NOT NULL,
    observed_stage TEXT NOT NULL,
    notes TEXT,
    source TEXT NOT NULL,
    controller_sync_status TEXT NOT NULL DEFAULT 'waiting_for_controller'
        CHECK (controller_sync_status IN ('local_only', 'waiting_for_controller', 'applied_by_controller', 'conflict')),
    client_mutation_id TEXT UNIQUE,
    payload_hash TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    device_uid TEXT NOT NULL UNIQUE,
    label TEXT,
    token_hash TEXT,
    claim_code_hash TEXT,
    claim_expires_at TEXT,
    firmware_version TEXT,
    status TEXT NOT NULL DEFAULT 'unclaimed' CHECK (status IN ('unclaimed', 'active', 'revoked')),
    last_seen_at TEXT,
    last_clock_status TEXT,
    last_boot_id TEXT,
    last_applied_cursor INTEGER NOT NULL DEFAULT 0,
    queue_depth INTEGER,
    queue_capacity INTEGER,
    lost_intervals INTEGER,
    signal_rssi_dbm INTEGER,
    battery_voltage REAL,
    sample_interval_minutes INTEGER NOT NULL DEFAULT 15,
    sync_interval_minutes INTEGER NOT NULL DEFAULT 5,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assignments (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    effective_from TEXT NOT NULL,
    effective_to TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS probes (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    channel TEXT NOT NULL,
    depth_cm REAL,
    label TEXT,
    installation_status TEXT NOT NULL DEFAULT 'installed',
    created_at TEXT NOT NULL,
    UNIQUE (device_id, channel)
);

CREATE TABLE IF NOT EXISTS calibrations (
    id TEXT PRIMARY KEY,
    probe_id TEXT NOT NULL REFERENCES probes(id) ON DELETE CASCADE,
    revision TEXT NOT NULL,
    formula_type TEXT NOT NULL,
    coefficients_json TEXT NOT NULL,
    valid_min_raw REAL,
    valid_max_raw REAL,
    residual_error REAL,
    calibrated_on TEXT NOT NULL,
    reviewer TEXT,
    active INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS telemetry_batches (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    boot_id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    observed_at TEXT NOT NULL,
    clock_status TEXT NOT NULL,
    firmware_version TEXT,
    payload_hash TEXT NOT NULL,
    received_at TEXT NOT NULL,
    accepted_count INTEGER NOT NULL DEFAULT 0,
    rejected_count INTEGER NOT NULL DEFAULT 0,
    UNIQUE (device_id, boot_id, sequence)
);

CREATE TABLE IF NOT EXISTS readings (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    device_id TEXT REFERENCES devices(id),
    batch_id TEXT REFERENCES telemetry_batches(id),
    probe_id TEXT REFERENCES probes(id),
    channel TEXT NOT NULL,
    depth_cm REAL,
    observed_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    raw_value REAL,
    value DOUBLE,
    unit TEXT NOT NULL,
    calibration_revision TEXT,
    quality TEXT NOT NULL,
    reason TEXT,
    source TEXT NOT NULL,
    received_at TEXT NOT NULL,
    UNIQUE (batch_id, channel)
);

CREATE INDEX IF NOT EXISTS idx_readings_zone_channel_time ON readings(zone_id, channel, observed_at DESC);

CREATE TABLE IF NOT EXISTS contact_tests (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    probe_id TEXT REFERENCES probes(id),
    channel TEXT NOT NULL,
    tested_at TEXT NOT NULL,
    baseline_temp_c REAL,
    heat_rise_c REAL,
    verdict TEXT NOT NULL CHECK (verdict IN ('untested', 'good_contact', 'suspected_gap', 'fault')),
    notes TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weather_runs (
    id TEXT PRIMARY KEY,
    zone_id TEXT REFERENCES zones(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    attribution TEXT,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    timezone TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ok', 'failed', 'expired')),
    error_reason TEXT,
    current_temp_c REAL,
    current_rh_pct REAL,
    current_precip_mm REAL,
    current_wind_kmh REAL,
    current_time TEXT
);

CREATE TABLE IF NOT EXISTS forecast_days (
    id TEXT PRIMARY KEY,
    weather_run_id TEXT NOT NULL REFERENCES weather_runs(id) ON DELETE CASCADE,
    valid_date TEXT NOT NULL,
    temp_min_c REAL,
    temp_max_c REAL,
    precip_probability_max_pct REAL,
    precip_sum_mm REAL,
    et0_mm REAL,
    units_json TEXT,
    UNIQUE (weather_run_id, valid_date)
);

CREATE TABLE IF NOT EXISTS rain_observations (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    season_id TEXT REFERENCES seasons(id),
    local_date TEXT NOT NULL,
    interval_start TEXT,
    interval_end TEXT,
    amount_mm REAL NOT NULL CHECK (amount_mm >= 0),
    is_confirmed_zero INTEGER NOT NULL DEFAULT 0,
    observer_source TEXT NOT NULL,
    notes TEXT,
    controller_sync_status TEXT NOT NULL DEFAULT 'waiting_for_controller'
        CHECK (controller_sync_status IN ('local_only', 'waiting_for_controller', 'applied_by_controller', 'conflict')),
    client_mutation_id TEXT UNIQUE,
    payload_hash TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS irrigation_events (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    local_date TEXT NOT NULL,
    started_at TEXT,
    ended_at TEXT,
    area_served_sqm REAL NOT NULL CHECK (area_served_sqm > 0),
    measurement_method TEXT NOT NULL CHECK (measurement_method IN ('meter', 'volume', 'depth', 'duration_verified_flow', 'duration_only')),
    depth_basis TEXT CHECK (depth_basis IS NULL OR depth_basis IN ('net', 'gross')),
    volume_l REAL CHECK (volume_l IS NULL OR volume_l >= 0),
    depth_mm REAL CHECK (depth_mm IS NULL OR depth_mm >= 0),
    duration_seconds REAL CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
    flow_test_id TEXT REFERENCES flow_tests(id),
    flow_lps_snapshot REAL,
    efficiency_snapshot REAL,
    meter_start_l REAL,
    meter_end_l REAL,
    confirmation_status TEXT NOT NULL DEFAULT 'confirmed' CHECK (confirmation_status IN ('confirmed', 'incomplete', 'settling', 'reconciled')),
    reconciliation_status TEXT NOT NULL DEFAULT 'standalone' CHECK (reconciliation_status IN ('standalone', 'linked', 'needs_confirmation')),
    controller_sync_status TEXT NOT NULL DEFAULT 'waiting_for_controller'
        CHECK (controller_sync_status IN ('local_only', 'waiting_for_controller', 'applied_by_controller', 'conflict')),
    linked_event_id TEXT,
    is_estimate INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    client_mutation_id TEXT UNIQUE,
    payload_hash TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    prior_revision_id TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS run_segments (
    id TEXT PRIMARY KEY,
    irrigation_event_id TEXT NOT NULL REFERENCES irrigation_events(id) ON DELETE CASCADE,
    local_date TEXT NOT NULL,
    started_at TEXT,
    ended_at TEXT,
    duration_seconds REAL,
    volume_l REAL,
    completed INTEGER NOT NULL DEFAULT 1,
    interruption_reason TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS soil_tests (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    sample_date TEXT NOT NULL,
    source TEXT NOT NULL,
    sample_depth_cm REAL,
    nutrients_json TEXT NOT NULL,
    recommended_dose_json TEXT,
    recommendation_source TEXT,
    recommendation_approved INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    controller_sync_status TEXT NOT NULL DEFAULT 'waiting_for_controller'
        CHECK (controller_sync_status IN ('local_only', 'waiting_for_controller', 'applied_by_controller', 'conflict')),
    client_mutation_id TEXT UNIQUE,
    payload_hash TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    n_pct REAL NOT NULL CHECK (n_pct >= 0 AND n_pct <= 100),
    p2o5_pct REAL NOT NULL CHECK (p2o5_pct >= 0 AND p2o5_pct <= 100),
    k2o_pct REAL NOT NULL CHECK (k2o_pct >= 0 AND k2o_pct <= 100),
    bag_weight_kg REAL NOT NULL CHECK (bag_weight_kg > 0),
    label_source TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nutrient_plans (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    soil_test_id TEXT REFERENCES soil_tests(id),
    stage_name TEXT NOT NULL,
    product_id TEXT REFERENCES products(id),
    product_name TEXT NOT NULL,
    target_n_kg_ha REAL,
    target_p2o5_kg_ha REAL,
    target_k2o_kg_ha REAL,
    planned_mass_kg REAL,
    due_date TEXT,
    eligible_date TEXT,
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'due', 'deferred', 'partially_applied', 'applied', 'skipped', 'overdue')),
    approval_source TEXT,
    approved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    nutrient_plan_id TEXT REFERENCES nutrient_plans(id),
    applied_date TEXT NOT NULL,
    product_name TEXT NOT NULL,
    n_pct REAL NOT NULL CHECK (n_pct >= 0 AND n_pct <= 100),
    p2o5_pct REAL NOT NULL CHECK (p2o5_pct >= 0 AND p2o5_pct <= 100),
    k2o_pct REAL NOT NULL CHECK (k2o_pct >= 0 AND k2o_pct <= 100),
    amount_kg REAL NOT NULL CHECK (amount_kg > 0),
    area_sqm REAL NOT NULL CHECK (area_sqm > 0),
    n_kg_applied REAL NOT NULL,
    p2o5_kg_applied REAL NOT NULL,
    k2o_kg_applied REAL NOT NULL,
    notes TEXT,
    controller_sync_status TEXT NOT NULL DEFAULT 'waiting_for_controller'
        CHECK (controller_sync_status IN ('local_only', 'waiting_for_controller', 'applied_by_controller', 'conflict')),
    client_mutation_id TEXT UNIQUE,
    payload_hash TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_balances (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    local_date TEXT NOT NULL,
    starting_deficit_mm REAL,
    et0_mm REAL,
    et_method TEXT,
    kc REAL,
    etc_mm REAL,
    effective_rain_mm REAL,
    net_irrigation_mm REAL,
    excess_water_mm REAL,
    closing_deficit_mm REAL,
    taw_mm REAL,
    raw_mm REAL,
    root_depth_m REAL,
    input_refs_json TEXT,
    source TEXT NOT NULL DEFAULT 'esp32_controller',
    rule_version TEXT NOT NULL,
    calculated_at TEXT NOT NULL,
    UNIQUE (zone_id, season_id, local_date)
);

CREATE TABLE IF NOT EXISTS decisions (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    season_id TEXT REFERENCES seasons(id),
    decision_code TEXT NOT NULL,
    reason_codes_json TEXT NOT NULL,
    evidence_summary_json TEXT NOT NULL,
    water_remaining_mm REAL,
    water_remaining_pct DOUBLE,
    shortage_mm REAL,
    net_refill_mm REAL,
    gross_applied_mm REAL,
    litres_required REAL,
    cubic_metres_per_acre REAL,
    pump_hours REAL,
    forecast_status TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'server_mirror',
    applied_change_ids_json TEXT,
    rule_version TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    generated_at TEXT NOT NULL,
    valid_until TEXT,
    next_check_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_decisions_zone_active ON decisions(zone_id, is_active);

CREATE TABLE IF NOT EXISTS plan_segments (
    id TEXT PRIMARY KEY,
    decision_id TEXT NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    local_date TEXT NOT NULL,
    task_code TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    duration_seconds REAL,
    volume_l REAL,
    depth_mm REAL,
    provisional INTEGER NOT NULL DEFAULT 1,
    conflict_reason TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    alert_type TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 50,
    condition_text TEXT NOT NULL,
    detail_json TEXT,
    dedup_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'deferred', 'cannot_act', 'resolved')),
    first_seen_at TEXT NOT NULL,
    due_at TEXT,
    resolved_at TEXT,
    UNIQUE (zone_id, dedup_key)
);

CREATE TABLE IF NOT EXISTS alert_responses (
    id TEXT PRIMARY KEY,
    alert_id TEXT NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    response_type TEXT NOT NULL CHECK (response_type IN ('acknowledge', 'remind_later', 'cannot_irrigate')),
    reason TEXT,
    remind_at TEXT,
    next_window TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_attempts (
    id TEXT PRIMARY KEY,
    alert_id TEXT NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    attempted_at TEXT NOT NULL,
    error_detail TEXT
);

CREATE TABLE IF NOT EXISTS imports (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL,
    filename TEXT,
    mapping_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('validated', 'committed', 'rejected')),
    validation_errors_json TEXT,
    rows_json TEXT,
    row_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    committed_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    reason TEXT,
    old_value_json TEXT,
    new_value_json TEXT,
    client_mutation_id TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_changes (
    cursor INTEGER PRIMARY KEY AUTOINCREMENT,
    zone_id TEXT REFERENCES zones(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('create', 'update', 'delete')),
    payload_json TEXT,
    delivered_to_controller INTEGER NOT NULL DEFAULT 0,
    applied_by_controller INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_changes_cursor ON sync_changes(cursor);
