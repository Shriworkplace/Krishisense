/*
 * KrishiSense ESP32 Platform Firmware Scaffold (Option C: Local AP+STA + Outbound HTTPS Sync)
 *
 * - Authoritative writer for farm decisions (runs firmware/domain/water_balance.h).
 * - Serves compact local interface over protected Wi-Fi AP at the farm:
 *     GET  /local/status
 *     GET  /local/today
 *     GET  /local/readings
 *     POST /local/events   (paired session required on verified HTTPS)
 * - Syncs outbound over HTTPS to private FastAPI service:
 *     POST /api/v1/device/sync
 * - Advisory & recording ONLY. No pump relay actuation endpoints exist.
 */

#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include "../../domain/water_balance.h"

// Provision via secure NVS/Preferences before field deployment
const char* AP_SSID = "KrishiSense-Field-AP";
const char* AP_PASSPHRASE = "";          // Unique WPA2 passphrase set during setup
const char* STA_SSID = "";               // Farm Wi-Fi or cellular Wi-Fi router
const char* STA_PASSWORD = "";
const char* API_BASE_URL = "https://your-krishisense-host.example/api/v1";
const char* DEVICE_UID = "KS-ESP32-UNCONFIGURED";
const char* DEVICE_TOKEN = "";           // Returned once from POST /api/v1/devices/claim
const char* ROOT_CA_PEM = "";            // Required for verified TLS sync

const unsigned long SAMPLE_INTERVAL_MS = 15UL * 60UL * 1000UL;
const unsigned long SYNC_INTERVAL_MS = 5UL * 60UL * 1000UL;

WebServer localServer(80); // Terminate TLS with local cert on production ESP-IDF build

uint32_t g_sequence = 0;
uint32_t g_lastAppliedCursor = 0;
String g_bootId = "boot-0001";
String g_lastDecisionCode = "check_the_field";
String g_lastSyncIso = "";
String g_lastSampleIso = "";
int g_queueDepth = 0;
int g_lostIntervals = 0;
const int QUEUE_CAPACITY = 96; // 24 hours at 15 min interval (use microSD for multi-week logs)

bool isClockSynced() {
  return time(nullptr) > 1700000000;
}

String isoUtcNow() {
  time_t now = time(nullptr);
  struct tm utc;
  gmtime_r(&now, &utc);
  char buf[32];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &utc);
  return String(buf);
}

void setupLocalRoutes() {
  localServer.on("/local/status", HTTP_GET, []() {
    String json = String("{")
      + "\"mode\":\"at_farm\","
      + "\"device_uid\":\"" + DEVICE_UID + "\","
      + "\"clock_status\":\"" + (isClockSynced() ? "synced" : "unknown") + "\","
      + "\"wifi_connected\":" + (WiFi.status() == WL_CONNECTED ? "true" : "false") + ","
      + "\"last_sample_at\":\"" + g_lastSampleIso + "\","
      + "\"last_sync_at\":\"" + g_lastSyncIso + "\","
      + "\"queue_depth\":" + String(g_queueDepth) + ","
      + "\"queue_capacity\":" + String(QUEUE_CAPACITY) + ","
      + "\"lost_intervals\":" + String(g_lostIntervals)
      + "}";
    localServer.send(200, "application/json", json);
  });

  localServer.on("/local/today", HTTP_GET, []() {
    String json = String("{")
      + "\"mode\":\"at_farm\","
      + "\"decision_code\":\"" + g_lastDecisionCode + "\","
      + "\"decision_source\":\"esp32_controller\","
      + "\"rule_version\":\"" + krishisense::RULE_VERSION + "\","
      + "\"last_sample_at\":\"" + g_lastSampleIso + "\","
      + "\"last_sync_at\":\"" + g_lastSyncIso + "\""
      + "}";
    localServer.send(200, "application/json", json);
  });

  localServer.on("/local/readings", HTTP_GET, []() {
    int raw15 = analogRead(34);
    int raw45 = analogRead(35);
    String json = String("{\"readings\":[")
      + "{\"channel\":\"moist15\",\"raw_value\":" + String(raw15) + ",\"unit\":\"raw_adc\",\"depth_cm\":15,\"quality\":\"uncalibrated\"},"
      + "{\"channel\":\"moist45\",\"raw_value\":" + String(raw45) + ",\"unit\":\"raw_adc\",\"depth_cm\":45,\"quality\":\"uncalibrated\"}"
      + "]}";
    localServer.send(200, "application/json", json);
  });

  localServer.on("/local/events", HTTP_POST, []() {
    // Production build requires paired owner HTTPS session before accepting writes.
    // Append to durable LittleFS / microSD log before returning HTTP 201.
    localServer.send(501, "application/json", "{\"detail\":\"Enable paired HTTPS session before local writes.\"}");
  });
}

void performRemoteSync() {
  if (WiFi.status() != WL_CONNECTED || strlen(DEVICE_TOKEN) == 0 || strlen(ROOT_CA_PEM) == 0) {
    return;
  }
  WiFiClientSecure client;
  client.setCACert(ROOT_CA_PEM);
  HTTPClient http;
  String url = String(API_BASE_URL) + "/device/sync";
  if (!http.begin(client, url)) return;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);

  String payload = String("{")
    + "\"device_uid\":\"" + DEVICE_UID + "\","
    + "\"firmware_version\":\"2.0.0-option-c\","
    + "\"boot_id\":\"" + g_bootId + "\","
    + "\"clock_status\":\"" + (isClockSynced() ? "synced" : "unknown") + "\","
    + "\"last_applied_cursor\":" + String(g_lastAppliedCursor) + ","
    + "\"queue_depth\":" + String(g_queueDepth) + ","
    + "\"queue_capacity\":" + String(QUEUE_CAPACITY) + ","
    + "\"lost_intervals\":" + String(g_lostIntervals) + ","
    + "\"signal_rssi_dbm\":" + String(WiFi.RSSI()) + ","
    + "\"batches\":[],"
    + "\"decisions\":[]"
    + "}";

  int code = http.POST(payload);
  if (code >= 200 && code < 300) {
    g_lastSyncIso = isClockSynced() ? isoUtcNow() : "";
    // TODO: Parse receipts, persist pending_owner_events and forecast, advance g_lastAppliedCursor.
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_AP_STA);
  if (strlen(AP_PASSPHRASE) >= 8) {
    WiFi.softAP(AP_SSID, AP_PASSPHRASE);
  }
  if (strlen(STA_SSID) > 0) {
    WiFi.begin(STA_SSID, STA_PASSWORD);
  }
  setupLocalRoutes();
  localServer.begin();
}

unsigned long lastSampleMs = 0;
unsigned long lastSyncMs = 0;

void loop() {
  localServer.handleClient();
  unsigned long nowMs = millis();
  if (nowMs - lastSampleMs >= SAMPLE_INTERVAL_MS || lastSampleMs == 0) {
    lastSampleMs = nowMs;
    g_lastSampleIso = isClockSynced() ? isoUtcNow() : "";
    g_sequence++;
    // TODO: Read calibrated probes + DS18B20 contact test + DHT22 and append to persistent log.
  }
  if (nowMs - lastSyncMs >= SYNC_INTERVAL_MS) {
    lastSyncMs = nowMs;
    performRemoteSync();
  }
}
