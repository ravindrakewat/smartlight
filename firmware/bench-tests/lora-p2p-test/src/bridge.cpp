// LoRa BRIDGE: connects LoRa-only SmartLight bench boards (driver-rgbw-test with LORA_ONLY 1) to
// the dashboard. Wi-Fi + MQTT (protocol v1, docs/iot/mqtt-protocol.md) on one side, signed LoRa
// on the other. For the broker and the API the bridge *is* each light: it logs in with the
// light's own DEVICE_ID and password and speaks the same JSON, so nothing changes in the cloud.
//
//   cmd  set_output / set_auto / set_config / reboot  ->  LoRa SET / AUTO / BOOST / REBOOT
//   ack  accepted after the light confirms over LoRa; rejected when it does not answer
//   telemetry  after every command, and a PING every telemetry interval (default 60 s)
//   status     online after the first answer, offline after 3 unanswered tries (retained);
//              the Last Will marks the light offline if the bridge itself drops off
//
// Bench prototype of what a LoRaWAN gateway + ChirpStack will do in production.

#include <Arduino.h>
#include <ArduinoJson.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <time.h>

#include "sl_lora_commander.h"
#include "sl_lora_link.h"

#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Copy src/secrets.example.h to src/secrets.h and fill in the bridge part"
#endif
#if !defined(WIFI_SSID) || !defined(WIFI_PASS) || !defined(MQTT_HOST) || !defined(MQTT_PORT) || \
    !defined(TENANT_ID) || !defined(BRIDGE_LIGHTS)
#error "Bridge needs WIFI_SSID, WIFI_PASS, MQTT_HOST, MQTT_PORT, TENANT_ID, BRIDGE_LIGHTS in secrets.h"
#endif
#ifndef MQTT_TLS
#define MQTT_TLS 1
#endif

#if MQTT_TLS
#include <WiFiClientSecure.h>

#include "mqtt_ca.h"
using NetClient = WiFiClientSecure;
#else
using NetClient = WiFiClient;
#endif

struct LightConfig {
  const char *id;
  const char *mqttPass;
};
const LightConfig LIGHT_CONFIG[] = BRIDGE_LIGHTS;
constexpr int LIGHT_COUNT = sizeof(LIGHT_CONFIG) / sizeof(LIGHT_CONFIG[0]);
// Each light needs its own TLS connection (~40 KB RAM): four is the safe limit on an ESP32-S3.
static_assert(LIGHT_COUNT >= 1 && LIGHT_COUNT <= 4, "BRIDGE_LIGHTS: 1 to 4 lights");

const unsigned long POLL_MS_DEFAULT = 60000;  // telemetry interval, set_config can change it
const int OFFLINE_AFTER_MISSES = 3;
const unsigned long MQTT_RETRY_MS = 10000;
const unsigned long MAX_OVERRIDE_SEC = 7UL * 24 * 3600;

enum class Reach { Unknown, Online, Offline };

struct Light {
  String id;
  const char *pass = nullptr;
  String base;  // sl/v1/<tenant>/<device>/
  NetClient net;
  PubSubClient mqtt{net};
  unsigned long pollMs = POLL_MS_DEFAULT;
  unsigned long pollAt = 0;
  unsigned long retryAt = 0;
  int misses = 0;
  Reach reach = Reach::Unknown;
  uint32_t seq = 0;
  String doneIds[8];  // QoS 1 redelivery: same cmdId = already applied
  int doneNext = 0;
};
Light lights[LIGHT_COUNT];

// Commands wait here: there is one radio, so the light is spoken to one at a time.
struct Job {
  int light;
  String cmdId;
  String lora;
};
const int JOB_SLOTS = 8;
Job jobs[JOB_SLOTS];
int jobHead = 0, jobCount = 0;

sllora::Commander commander;
bool wifiWasOnline = false;

uint32_t nowEpoch() {
  const time_t now = time(nullptr);
  return now > 1700000000 ? (uint32_t)now : 0;  // 0 until SNTP has synced
}

// ---------- MQTT out ----------
void publish(Light &light, const char *channel, JsonDocument &doc, bool retained = false) {
  if (!light.mqtt.connected()) return;
  String body;
  serializeJson(doc, body);
  light.mqtt.publish((light.base + channel).c_str(), body.c_str(), retained);
}

void sendAck(Light &light, const String &cmdId, bool accepted, const char *reason = nullptr) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["ts"] = nowEpoch();
  doc["cmdId"] = cmdId;
  doc["status"] = accepted ? "accepted" : "rejected";
  if (reason) doc["reason"] = reason;
  publish(light, "ack", doc);
  Serial.printf("   ack %s: %s%s%s\n", light.id.c_str(), accepted ? "accepted" : "rejected",
                reason ? " - " : "", reason ? reason : "");
}

void sendStatus(Light &light, bool online, const String &firmware = "") {
  JsonDocument doc;
  doc["v"] = 1;
  doc["ts"] = nowEpoch();
  doc["online"] = online;
  if (firmware.length()) doc["firmwareVersion"] = firmware;
  publish(light, "status", doc, true);
  Serial.printf("%s: %s\n", light.id.c_str(), online ? "ONLINE (LoRa jawab de rahi hai)"
                                                    : "OFFLINE (LoRa se jawab nahi)");
}

void sendTelemetry(Light &light, const sllora::Reply &reply) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["ts"] = nowEpoch();
  doc["seq"] = light.seq++;
  JsonObject lamp = doc["lamp"].to<JsonObject>();
  lamp["on"] = reply.on != 0;
  lamp["dimPercent"] = constrain(reply.pct, 0, 100);
  lamp["mode"] = reply.manual ? "manual" : "failsafe";  // bench light: no schedule
  JsonObject el = doc["electrical"].to<JsonObject>();
  el["voltageV"] = constrain(reply.volts, 0.0f, 500.0f);
  el["currentA"] = constrain(reply.amps, 0.0f, 50.0f);
  el["powerW"] = constrain(reply.watts, 0.0f, 25000.0f);
  el["energyWh"] = max(reply.energyWh, 0.0f);
  if (reply.amps > 0 && reply.pf > 0 && reply.pf <= 1) el["powerFactor"] = reply.pf;
  doc["environment"]["motionDetected"] = reply.vehicle != 0;
  JsonObject dev = doc["device"].to<JsonObject>();
  dev["firmwareVersion"] = reply.firmware.length() ? reply.firmware : String("unknown");
  dev["uptimeSec"] = reply.uptimeSec;
  dev["network"] = "lorawan";  // closest v1 value for a LoRa link
  dev["rssiDbm"] = constrain((int)lroundf(reply.rssi), -140, 0);
  publish(light, "telemetry", doc);
}

// ---------- LoRa ----------
void markAnswered(Light &light, const sllora::Reply &reply) {
  light.misses = 0;
  if (light.reach != Reach::Online) {
    light.reach = Reach::Online;
    sendStatus(light, true, reply.firmware);
  }
}

void markMissed(Light &light) {
  light.misses++;
  if (light.misses >= OFFLINE_AFTER_MISSES && light.reach != Reach::Offline) {
    light.reach = Reach::Offline;
    sendStatus(light, false);
  }
}

// One command over LoRa. True when the light answered (OK or ERR).
bool talk(Light &light, const String &cmd, sllora::Reply &reply) {
  Serial.printf("LoRa -> %s %s\n", light.id.c_str(), cmd.c_str());
  const sllora::Result result = commander.transact(light.id, cmd, reply);
  light.pollAt = millis() + light.pollMs;
  if (result != sllora::Result::Replied) {
    Serial.printf("   %s: %s\n", light.id.c_str(),
                  result == sllora::Result::SendFailed ? "LoRa bhej nahi paya (module?)"
                                                       : "jawab nahi aaya");
    markMissed(light);
    return false;
  }
  markAnswered(light, reply);
  if (reply.ok) {
    Serial.printf("   %s: light %s %d%% | %.1f V %.3f A %.1f W | RSSI %.0f | %lu ms\n",
                  light.id.c_str(), reply.on ? "ON" : "OFF", reply.pct, reply.volts, reply.amps,
                  reply.watts, reply.rssi, reply.ms);
  } else {
    Serial.printf("   %s: light ne mana kiya (%s)\n", light.id.c_str(), reply.error.c_str());
  }
  return true;
}

// ---------- MQTT in ----------
bool alreadyDone(const Light &light, const String &cmdId) {
  for (const String &done : light.doneIds)
    if (done == cmdId) return true;
  return false;
}

void rememberDone(Light &light, const String &cmdId) {
  light.doneIds[light.doneNext] = cmdId;
  light.doneNext = (light.doneNext + 1) % 8;
}

bool queueJob(int index, const String &cmdId, const String &lora) {
  if (jobCount == JOB_SLOTS) return false;
  jobs[(jobHead + jobCount) % JOB_SLOTS] = {index, cmdId, lora};
  jobCount++;
  return true;
}

void onCommand(int index, const byte *payload, unsigned int length) {
  Light &light = lights[index];
  Serial.printf("MQTT <- %s %.*s\n", light.id.c_str(), (int)length, (const char *)payload);
  JsonDocument doc;
  if (deserializeJson(doc, payload, length)) return;  // not JSON: no cmdId to ack
  const String cmdId = doc["cmdId"] | "";
  if (cmdId.isEmpty()) return;
  if ((doc["v"] | 0) != 1) return sendAck(light, cmdId, false, "unsupported schema version");
  const uint32_t now = nowEpoch();
  const uint32_t issuedAt = doc["issuedAt"] | 0;
  const uint32_t expiresAt = doc["expiresAt"] | 0;
  if (now && expiresAt && now > expiresAt) return sendAck(light, cmdId, false, "expired");
  if (alreadyDone(light, cmdId)) return sendAck(light, cmdId, true);

  const String action = doc["action"] | "";
  String lora;
  if (action == "set_output") {
    const uint32_t until = doc["overrideUntil"] | 0;
    const unsigned long seconds = min((unsigned long)(until > issuedAt ? until - issuedAt : 0),
                                      MAX_OVERRIDE_SEC);
    const bool on = doc["on"] | true;
    const int dim = constrain((int)(doc["dimPercent"] | 100), 0, 100);
    lora = "SET " + String(on ? 1 : 0) + " " + String(dim) + " " + String(seconds);
  } else if (action == "set_auto") {
    lora = "AUTO";
  } else if (action == "set_config") {
    const int interval = doc["telemetryIntervalSec"] | 0;
    if (interval) light.pollMs = constrain(interval, 30, 3600) * 1000UL;  // the bridge polls
    if (doc["motionBoostPercent"].is<int>()) {
      lora = "BOOST " + String(constrain((int)doc["motionBoostPercent"], 0, 100));
    } else {
      rememberDone(light, cmdId);
      return sendAck(light, cmdId, true);
    }
  } else if (action == "reboot") {
    lora = "REBOOT";
  } else {
    return sendAck(light, cmdId, false, "not supported over the LoRa bridge");  // schedule, OTA
  }
  if (!queueJob(index, cmdId, lora)) sendAck(light, cmdId, false, "LoRa bridge busy, try again");
}

void runJob() {
  const Job job = jobs[jobHead];
  jobHead = (jobHead + 1) % JOB_SLOTS;
  jobCount--;
  Light &light = lights[job.light];
  sllora::Reply reply;
  if (!talk(light, job.lora, reply)) {
    sendAck(light, job.cmdId, false, "LoRa: light did not answer");
    return;
  }
  if (!reply.ok) {
    const String reason = "light: " + reply.error;
    sendAck(light, job.cmdId, false, reason.c_str());
    return;
  }
  rememberDone(light, job.cmdId);
  sendAck(light, job.cmdId, true);
  sendTelemetry(light, reply);
}

// ---------- Connections ----------
void connectLight(Light &light) {
  const String will = light.base + "status";
  Serial.printf("MQTT: %s connect ho raha hai...\n", light.id.c_str());
  if (!light.mqtt.connect(light.id.c_str(), light.id.c_str(), light.pass, will.c_str(), 1, true,
                          "{\"v\":1,\"ts\":0,\"online\":false}")) {
    // -2 = no TCP/TLS (host, port, certificate, time); 4/5 = wrong password for this light
    Serial.printf("MQTT: %s connect fail (state %d), %lu s baad dobara\n", light.id.c_str(),
                  light.mqtt.state(), MQTT_RETRY_MS / 1000);
    return;
  }
  light.mqtt.subscribe((light.base + "cmd").c_str(), 1);
  light.reach = Reach::Unknown;  // online is published once the light answers over LoRa
  light.misses = 0;
  light.pollAt = millis();
  Serial.printf("MQTT: %s juda (free RAM %u KB)\n", light.id.c_str(), ESP.getFreeHeap() / 1024);
}

// Wi-Fi up, clock synced, then one light's MQTT per pass (a TLS handshake takes a few seconds).
void loopConnections() {
  const bool online = WiFi.status() == WL_CONNECTED;
  if (online != wifiWasOnline) {
    wifiWasOnline = online;
    if (online) {
      Serial.printf("Wi-Fi '%s' juda, IP %s\n", WIFI_SSID, WiFi.localIP().toString().c_str());
    } else {
      Serial.printf("Wi-Fi '%s' nahi mila / toot gaya, dobara try ho raha hai\n", WIFI_SSID);
    }
  }
  if (!online) return;
#if MQTT_TLS
  if (!nowEpoch()) return;  // certificates need the real date
#endif
  for (Light &light : lights) {
    if (light.mqtt.connected()) {
      light.mqtt.loop();
      continue;
    }
    if ((long)(millis() - light.retryAt) < 0) continue;
    light.retryAt = millis() + MQTT_RETRY_MS;
    connectLight(light);
    return;
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n=== LoRa BRIDGE board ===");
  if (!sllora::setKey(LORA_KEY)) {
    Serial.println("XX LORA_KEY secrets.h mein nahi hai ya galat hai (32 hex, light jaisa).");
    while (true) delay(1000);
  }
  const int state = sllora::begin(sllora::DEFAULT_PINS);
  if (state != 0) {
    Serial.printf("XX LoRa start fail, code %d. Wiring / 3V3 / antenna check karo.\n", state);
    while (true) delay(1000);
  }
  commander.begin();
  Serial.printf("LoRa ready: %.1f MHz, SF%d, %d dBm\n", sllora::FREQ_MHZ, sllora::SF,
                sllora::TX_DBM);

  for (int i = 0; i < LIGHT_COUNT; i++) {
    Light &light = lights[i];
    light.id = LIGHT_CONFIG[i].id;
    light.pass = LIGHT_CONFIG[i].mqttPass;
    light.base = String("sl/v1/") + TENANT_ID + "/" + light.id + "/";
#if MQTT_TLS
    light.net.setCACert(MQTT_ROOT_CAS);
    light.net.setHandshakeTimeout(15);
    light.net.setTimeout(10);
#endif
    light.mqtt.setServer(MQTT_HOST, MQTT_PORT);
    light.mqtt.setBufferSize(1024);
    light.mqtt.setKeepAlive(60);  // a LoRa exchange can hold the loop for ~9 s
    light.mqtt.setSocketTimeout(5);
    light.mqtt.setCallback(
        [i](char *, uint8_t *payload, unsigned int length) { onCommand(i, payload, length); });
    Serial.printf("Light %d: %s\n", i + 1, light.id.c_str());
  }

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  Serial.printf("Wi-Fi '%s' se jud raha hai...\n", WIFI_SSID);
}

void loop() {
  loopConnections();

  // One LoRa exchange per pass, so every MQTT connection keeps being serviced.
  if (jobCount > 0) {
    runJob();
    return;
  }
  for (Light &light : lights) {
    if (!light.mqtt.connected() || (long)(millis() - light.pollAt) < 0) continue;
    sllora::Reply reply;
    if (talk(light, "PING", reply) && reply.ok) sendTelemetry(light, reply);
    return;
  }

  String stray;
  float rssi = 0, snr = 0;
  sllora::read(stray, rssi, snr);  // drop packets that arrive while idle
}
