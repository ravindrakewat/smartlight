// Bench test: street light driver dimming (+PWM opto input) and RGBW colour channels.
// Not production firmware. Phone: join Wi-Fi "SmartLight-<device id>"; the page opens by itself
// (captive portal), or open http://192.168.4.1
// MQTT: joins your router (src/secrets.h) and speaks protocol v1 (docs/iot/mqtt-protocol.md)
// over plain MQTT to the dev broker. Production firmware uses TLS (../../street-light-controller).
#include <Arduino.h>
#include <ArduinoJson.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <WebServer.h>
#include <WiFi.h>
#include <esp_system.h>
#include <time.h>

#include "driver/ledc.h"

#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Copy src/secrets.example.h to src/secrets.h and fill in your Wi-Fi and broker"
#endif

// Wi-Fi is normally set from the phone page (saved in flash); secrets.h is only a fallback.
#ifndef WIFI_SSID
#define WIFI_SSID ""
#endif
#ifndef WIFI_PASS
#define WIFI_PASS ""
#endif
// Older secrets.h files (local dev broker) do not define these.
#ifndef MQTT_TLS
#define MQTT_TLS 0
#endif
#ifndef MQTT_USER
#define MQTT_USER ""
#endif
#ifndef MQTT_PASS
#define MQTT_PASS ""
#endif
// Phone hotspot name: one per board, so several lights side by side can be told apart
// ("SmartLight-sl-ind-000003"). secrets.h may set its own (at most 32 characters).
#ifndef AP_SSID
#define AP_SSID "SmartLight-" DEVICE_ID
#endif
// ZMPT101B mains voltage sensor: 1 in secrets.h only on a board that has one wired.
#ifndef ZMPT_FITTED
#define ZMPT_FITTED 0
#endif
// ZMCT103C lamp current sensor: 1 in secrets.h only on a board that has one wired.
#ifndef CURRENT_FITTED
#define CURRENT_FITTED 0
#endif
// HLK-LD2451 vehicle radar: 1 in secrets.h only on a board that has one wired.
#ifndef RADAR_FITTED
#define RADAR_FITTED 0
#endif
// N-channel MOSFET (e.g. 50N06) switching a DC lamp: 1 in secrets.h only on a board that has one.
#ifndef MOSFET_FITTED
#define MOSFET_FITTED 0
#endif
// Relay module on the same pin as the MOSFET (GPIO 10 on ESP32-S3, 25 on esp32dev): plain
// ON/OFF, no PWM, so it never chatters. Dimming only decides ON (above 0 %) or OFF.
// RELAY_ACTIVE_LOW 1 for modules that switch on when the input is LOW ("low level trigger").
#ifndef RELAY_FITTED
#define RELAY_FITTED 0
#endif
#ifndef RELAY_ACTIVE_LOW
#define RELAY_ACTIVE_LOW 0
#endif
// LoRa SX1262 link (ESP32-S3 only, GPIO 1, 2, 8, 9, 11-14, 21): a remote or bridge board controls
// the light over 866 MHz with signed packets (see ../lora-p2p-test/README.md). LORA_KEY = the
// shared 32-hex-character key, the same on both boards; LoRa stays off without a valid one.
#ifndef LORA_FITTED
#define LORA_FITTED 0
#endif
#ifndef LORA_KEY
#define LORA_KEY ""
#endif
// 1 = LoRa is the only link: no router Wi-Fi and no MQTT on this board. A bridge board
// (../lora-p2p-test, env bridge_s3) talks to the broker for it, under this DEVICE_ID. Needed so
// the light and the bridge never connect with the same id. The phone page stays.
#ifndef LORA_ONLY
#define LORA_ONLY 0
#endif
#if LORA_ONLY && !LORA_FITTED
#error "LORA_ONLY needs LORA_FITTED 1"
#endif
#if LORA_FITTED
#include "sl_lora_link.h"
#endif

// 1 = serial shows only the voltage sensor (testing the ZMPT101B); 0 = every log line
// (Wi-Fi, MQTT, light, radar). Set it in secrets.h to change it.
#ifndef SERIAL_VOLT_ONLY
#define SERIAL_VOLT_ONLY 1
#endif

// 1 = serial shows only "LIGHT ON / OFF" when the light changes (voltage/current lines muted).
#ifndef SERIAL_LIGHT_ONLY
#define SERIAL_LIGHT_ONLY 0
#endif

// Serial lines that are not about the voltage sensor: muted while SERIAL_VOLT_ONLY is 1.
template <typename... Args>
void logPrintf(const char *format, Args... args) {
  if (!SERIAL_VOLT_ONLY) Serial.printf(format, args...);
}
void logLine(const String &text) {
  if (!SERIAL_VOLT_ONLY) Serial.println(text);
}

#if MQTT_TLS
#include <WiFiClientSecure.h>

#include "mqtt_ca.h"
#endif

// ---- Pins ----
#if CONFIG_IDF_TARGET_ESP32C3
const int PINS[4] = {4, 7, 6, 5};  // WW, R, G, B
const int DRV_PIN = 10;            // driver +PWM (via 150 ohm)
#elif CONFIG_IDF_TARGET_ESP32S3
const int PINS[4] = {15, 16, 17, 18};  // WW, R, G, B (GPIO 19/20 are the S3's USB pins)
const int DRV_PIN = 4;                 // driver +PWM (via 150 ohm)
#else
const int PINS[4] = {16, 19, 18, 17};  // WW, R, G, B (ESP32)
const int DRV_PIN = 4;                 // driver +PWM (via 150 ohm)
#endif

// ZMPT101B OUT -> this pin. Must be an ADC1 pin: ADC2 does not work while Wi-Fi is on.
#if CONFIG_IDF_TARGET_ESP32C3
const int ZMPT_PIN = 3;  // ADC1_CH3
#elif CONFIG_IDF_TARGET_ESP32S3
const int ZMPT_PIN = 5;  // ADC1_CH4
#else
const int ZMPT_PIN = 32;  // ADC1_CH4 (ESP32)
#endif

// ZMCT103C OUT -> this pin, through the same 10k/20k divider as the ZMPT101B. ADC1 too.
#if CONFIG_IDF_TARGET_ESP32C3
const int CT_PIN = 0;  // ADC1_CH0
#elif CONFIG_IDF_TARGET_ESP32S3
const int CT_PIN = 7;  // ADC1_CH6
#else
const int CT_PIN = 33;  // ADC1_CH5 (ESP32), next to the ZMPT101B's D32
#endif

// HLK-LD2451 OT1 -> this pin: 3.3 V, HIGH while the radar reports a vehicle approaching.
#if CONFIG_IDF_TARGET_ESP32C3
const int RADAR_PIN = 1;
#elif CONFIG_IDF_TARGET_ESP32S3
const int RADAR_PIN = 6;
#else
const int RADAR_PIN = 27;
#endif

// MOSFET gate (through 220 ohm, 10k gate to GND): HIGH = DC lamp ON. Same ON/OFF, dimming and
// radar boost as the driver, but not inverted (no opto in between).
#if CONFIG_IDF_TARGET_ESP32S3
const int MOSFET_PIN = 10;
#elif CONFIG_IDF_TARGET_ESP32C3
const int MOSFET_PIN = -1;  // no free pin left on the C3 bench wiring
#else
const int MOSFET_PIN = 25;  // ESP32
#endif
#if MOSFET_FITTED && CONFIG_IDF_TARGET_ESP32C3
#error "MOSFET_FITTED is not supported on the ESP32-C3 bench board"
#endif
#if LORA_FITTED && !CONFIG_IDF_TARGET_ESP32S3
#error "LORA_FITTED needs the ESP32-S3 bench wiring (other boards use those pins for sensors)"
#endif
#if RELAY_FITTED && CONFIG_IDF_TARGET_ESP32C3
#error "RELAY_FITTED is not supported on the ESP32-C3 bench board"
#endif
#if RELAY_FITTED && MOSFET_FITTED
#error "RELAY_FITTED and MOSFET_FITTED share one pin: set only one of them to 1"
#endif
const int RELAY_PIN = MOSFET_PIN;

void writeRelay(bool on) {
  digitalWrite(RELAY_PIN, (on != (RELAY_ACTIVE_LOW != 0)) ? HIGH : LOW);
}

const bool DRV_INVERTED = true;  // driver opto ON = light kam
const bool DRIVER_ONLY = true;   // sirf driver test: true | RGBW board bhi juda: false

const int COLOR_FREQ = 500;  // PC817 slow hai, 500 Hz
const long MAXD = 1023;      // 10-bit

WebServer server(80);
DNSServer dns;
int level[4] = {255, 0, 0, 0};  // WW R G B (0..255)
int brightness = 100;           // %
int driverDim = 100;            // %
bool lightOn = true;
bool sequential = true;  // true = baari-baari, false = saath
// Radar boost: while a vehicle is near, the lamp goes up to at least motionBoost %.
bool motionActive = false;
int motionBoost = 100;  // set_config motionBoostPercent (saved); 0 = radar leaves the light alone

// Driver output in %, after brightness and the radar boost.
int outputDim() {
  if (!lightOn) return 0;
  const int dim = DRIVER_ONLY ? driverDim * brightness / 100 : driverDim;
  return motionActive ? max(dim, motionBoost) : dim;
}

// ---------- Demo sequence ----------
struct Step {
  int ww, r, g, b, bright;
  bool on;
  int ms;
  const char *name;
};
const Step DEMO[] = {
    {255, 0, 0, 0, 100, true, 2500, "Warm white"},
    {0, 255, 0, 0, 100, true, 2500, "Red"},
    {0, 0, 255, 0, 100, true, 2500, "Green"},
    {0, 0, 0, 255, 100, true, 2500, "Blue"},
    {0, 255, 255, 0, 100, true, 2500, "Yellow (R+G)"},
    {0, 255, 0, 255, 100, true, 2500, "Purple (R+B)"},
    {0, 0, 255, 255, 100, true, 2500, "Cyan (G+B)"},
    {0, 255, 255, 255, 100, true, 2500, "RGB white"},
    {255, 0, 0, 0, 60, true, 1500, "Dim 60%"},
    {255, 0, 0, 0, 30, true, 1500, "Dim 30%"},
    {255, 0, 0, 0, 10, true, 1500, "Dim 10%"},
    {255, 0, 0, 0, 100, true, 1500, "Full 100%"},
    {255, 0, 0, 0, 100, false, 2500, "OFF"},
    {255, 0, 0, 0, 100, true, 2500, "ON"},
};
const int DEMO_LEN = sizeof(DEMO) / sizeof(DEMO[0]);
bool demo = false;
int demoStep = 0;
unsigned long demoAt = 0;

// ---------- Blink: 1 s ON, 1 s OFF ----------
const unsigned long BLINK_MS = 1000;
bool blink = false;  // true = boot pe blink shuru, false = boot pe steady ON
unsigned long blinkAt = 0;

void setupLedc() {
  ledc_timer_config_t timer = {};
  timer.speed_mode = LEDC_LOW_SPEED_MODE;
  timer.duty_resolution = LEDC_TIMER_10_BIT;
  timer.clk_cfg = LEDC_AUTO_CLK;
  timer.timer_num = LEDC_TIMER_0;
  timer.freq_hz = COLOR_FREQ;
  ledc_timer_config(&timer);
  timer.timer_num = LEDC_TIMER_1;
  timer.freq_hz = 1000;
  ledc_timer_config(&timer);

  for (int i = 0; i < 5; i++) {
    ledc_channel_config_t channel = {};
    channel.speed_mode = LEDC_LOW_SPEED_MODE;
    channel.channel = (ledc_channel_t)i;
    channel.gpio_num = (i < 4) ? PINS[i] : DRV_PIN;
    channel.timer_sel = (i < 4) ? LEDC_TIMER_0 : LEDC_TIMER_1;
    ledc_channel_config(&channel);
  }
  if (MOSFET_FITTED) {
    ledc_channel_config_t channel = {};
    channel.speed_mode = LEDC_LOW_SPEED_MODE;
    channel.channel = LEDC_CHANNEL_5;
    channel.gpio_num = MOSFET_PIN;
    channel.timer_sel = LEDC_TIMER_1;  // 1 kHz, like the driver
    ledc_channel_config(&channel);
  }
  if (RELAY_FITTED) {
    writeRelay(false);  // set the level before the pin drives, so the relay does not blip
    pinMode(RELAY_PIN, OUTPUT);
  }
}

void apply() {
  long duty[4] = {0, 0, 0, 0};
  long hpoint[4] = {0, 0, 0, 0};
  const int channelBright = DRIVER_ONLY ? 100 : brightness;
  if (lightOn) {
    if (sequential) {  // ek time pe ek color, total <= 100%
      long sum = level[0] + level[1] + level[2] + level[3];
      long start = 0;
      for (int i = 0; i < 4; i++) {
        if (sum > 0) duty[i] = MAXD * level[i] / sum * channelBright / 100;
        hpoint[i] = start;
        start += duty[i];
      }
    } else {  // saare color ek saath
      for (int i = 0; i < 4; i++) duty[i] = MAXD * level[i] / 255 * channelBright / 100;
    }
  }
  for (int i = 0; i < 4; i++) {
    ledc_set_duty_with_hpoint(LEDC_LOW_SPEED_MODE, (ledc_channel_t)i, duty[i], hpoint[i]);
    ledc_update_duty(LEDC_LOW_SPEED_MODE, (ledc_channel_t)i);
  }

  const int effDrv = outputDim();
  const int drvPct = DRV_INVERTED ? 100 - effDrv : effDrv;
  ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_4, MAXD * drvPct / 100);
  ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_4);
  if (MOSFET_FITTED) {
    ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_5, MAXD * effDrv / 100);
    ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_5);
  }
  if (RELAY_FITTED) writeRelay(effDrv > 0);

  // Serial: one clear line whenever the light goes ON / OFF or its level changes.
  static int shownDim = -1;
  if (effDrv != shownDim) {
    shownDim = effDrv;
    if (effDrv > 0)
      Serial.printf("LIGHT ON  (%d%%)\n", effDrv);
    else
      Serial.println("LIGHT OFF");
  }

  logPrintf("%s | WW%d R%d G%d B%d | bright %d%% | driver %d%% (PWM duty %d%%) | %s%s\n",
                lightOn ? "ON " : "OFF", level[0], level[1], level[2], level[3], brightness,
                effDrv, drvPct, sequential ? "baari-baari" : "saath",
                motionActive ? " | radar boost" : "");
}

void runStep(int index) {
  const Step &step = DEMO[index];
  level[0] = step.ww;
  level[1] = step.r;
  level[2] = step.g;
  level[3] = step.b;
  brightness = step.bright;
  lightOn = step.on;
  logPrintf("DEMO %d/%d: %s\n", index + 1, DEMO_LEN, step.name);
  apply();
}

// ---------- MQTT (protocol v1, plain MQTT for the bench) ----------
const char *FW_VERSION = "bench-0.2";
const String TOPIC_BASE = String("sl/v1/") + TENANT_ID + "/" + DEVICE_ID + "/";
const unsigned long MQTT_RETRY_MS = 5000;

#if MQTT_TLS
WiFiClientSecure netClient;  // broker certificate checked against MQTT_ROOT_CAS
#else
WiFiClient netClient;
#endif
PubSubClient mqtt(netClient);
unsigned long mqttRetryAt = 0;
unsigned long telemetryAt = 0;
unsigned long telemetryMs = 30000;  // bench: 30 s (production default 300 s)
uint32_t seq = 0;
bool bootEventSent = false;
bool manualActive = false;       // set_output override running
unsigned long manualEndMs = 0;   // millis() when the override ends
unsigned long reportAt = 0;  // phone page se badlav: 1 s baad turant telemetry (0 = kuch nahi)
bool rebootPending = false;
unsigned long rebootAt = 0;
String recentCmdIds[8];  // QoS 1 redelivery: same cmdId = already applied
int recentCmdNext = 0;

uint32_t nowEpoch() {
  time_t now = time(nullptr);
  return now > 1700000000 ? (uint32_t)now : 0;  // 0 = clock not synced yet
}

const char *resetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "poweron";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "panic";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT: return "watchdog";
    case ESP_RST_BROWNOUT: return "brownout";
    case ESP_RST_EXT: return "external";
    default: return "other";
  }
}

void publishJson(const char *channel, JsonDocument &doc, bool retained = false) {
  char buf[512];
  size_t len = serializeJson(doc, buf, sizeof(buf));
  String topic = TOPIC_BASE + channel;
  bool ok = mqtt.publish(topic.c_str(), (const uint8_t *)buf, len, retained);
  logPrintf("MQTT -> %s %s %s\n", topic.c_str(), buf, ok ? "" : "(FAILED)");
}

void sendAck(const char *cmdId, bool accepted, const char *reason = nullptr) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["ts"] = nowEpoch();
  doc["cmdId"] = cmdId;
  doc["status"] = accepted ? "accepted" : "rejected";
  if (reason) doc["reason"] = reason;
  publishJson("cmd/ack", doc);
}

// ---------- Mains voltage (ZMPT101B) ----------
// The module gives a small copy of the mains wave around a mid level (~1.65 V at the pin).
// RMS of (sample - mean) is the wave size in ADC mV; times the calibration factor = mains V.
const unsigned long VOLT_EVERY_MS = 1000;
const unsigned long VOLT_WINDOW_US = 100000;  // 100 ms = exactly 5 cycles at 50 Hz
const float VOLT_NOISE_V = 30;                // below this it is ADC noise: no mains
const float OVER_VOLTAGE_V = 270;             // same limits as production firmware
const float UNDER_VOLTAGE_V = 180;            // (docs/iot/mqtt-protocol.md, fault events)
const unsigned long VOLT_FAULT_MS = 10000;    // condition must hold this long
// Wiring per README: module on 5 V, OUT through 10k/20k. Its op-amp tops out near 3.5 V, i.e.
// ~2330 mV at the pin, so a wave reaching 2200 mV (or 100 mV at the bottom) is being cut off.
const uint32_t VOLT_CLIP_LOW_MV = 100;
const uint32_t VOLT_CLIP_HIGH_MV = 2200;
const double VOLT_MID_MIN_MV = 1300;
const double VOLT_MID_MAX_MV = 1900;
// ADC noise is 3-10 mV rms. Calibrating on a smaller wave than this would scale that noise
// into a phantom 50+ V (and false under_voltage alerts) when the mains is off.
const float VOLT_CAL_MIN_MV = 100;
const float VOLT_CAL_MAX = 300 / VOLT_CAL_MIN_MV;  // largest factor a valid calibration gives
const unsigned long VOLT_LOG_MS = 1000;            // serial line every reading while testing
// Before calibration: a rough figure assuming the pot gives ~300 mV at 230 V. Shown on serial
// and sent to the cloud too (on request), but only on a clean wave and never raising alerts.
const float VOLT_GUESS_PER_MV = 230.0f / 300.0f;
// Demo: report at once when the mains moves this much since the last report, but not more
// often than every 5 s (the cloud keeps every report for the 24 h chart).
const float VOLT_REPORT_STEP_V = 5;
const unsigned long VOLT_REPORT_MIN_MS = 5000;
float reportedV = 0;  // mains voltage in the last telemetry sent

Preferences zmptPrefs;
float voltCal = 0;    // mains V per ADC mV (rms); 0 = not calibrated yet (saved in flash)
float voltRawMv = 0;  // wave size at the pin, mV rms
float voltMidMv = 0;  // wave centre at the pin, mV: ~1650 when wired right
float mainsV = 0;     // mains voltage reported to the cloud; 0 = none / unknown
bool voltSensorOk = false;
bool voltClipped = false;  // wave hits the ADC limits: reading too low
bool voltLopsided = false;  // one half of the wave flattened: op-amp short of supply (VCC 3.3 V?)
uint32_t voltLoMv = 0;      // lowest / highest sample of the last window
uint32_t voltHiMv = 0;
uint32_t voltSamples = 0;
unsigned long voltAt = 0;
unsigned long voltLogAt = 0;

// ---- Lamp current (ZMCT103C), sampled in the same window as the voltage ----
// Sent to the cloud (current, power, power factor, energy) once calibrated; no fault alerts
// yet (lamp_failure would open work orders while the bench is being rewired).
// A 90 W lamp draws ~0.4 A, so this wave is smaller than the voltage one.
const float CUR_NOISE_MV = 8;                  // no load: ADC noise only, show 0 A
const float CUR_CAL_MIN_MV = 20;               // calibrate on a wave clearly above the noise
const float CUR_CAL_MAX = 5 / CUR_CAL_MIN_MV;  // the ZMCT103C is a 5 A part
const float CUR_REPORT_STEP_A = 0.05;          // demo: report at once on a change this big
const unsigned long ENERGY_SAVE_MS = 15UL * 60 * 1000;  // like production: spares the flash
float reportedA = 0;                                    // current in the last telemetry sent
unsigned long energySavedAt = 0;
Preferences ctPrefs;
float curCal = 0;    // lamp A per ADC mV (rms); 0 = not calibrated yet (saved in flash)
float curRawMv = 0;  // wave size at the pin, mV rms
float curMidMv = 0;  // wave centre at the pin, mV: ~1650 when wired right
uint32_t curLoMv = 0;
uint32_t curHiMv = 0;
bool curSensorOk = false;
bool curClipped = false;
bool curLopsided = false;
float currentA = 0;
float powerW = 0;       // real power: average of v x i
float powerFactor = 0;  // real / (V x I), 0..1
double energyWh = 0;    // since commissioning, saved to flash every 15 min
unsigned long energyAt = 0;

void loadCurCal() {
  ctPrefs.begin("ct", false);  // read-write: no NOT_FOUND log when new
  curCal = ctPrefs.getFloat("cal", 0);
  energyWh = ctPrefs.getDouble("wh", 0);
  ctPrefs.end();
  energySavedAt = millis();
  if (curCal > CUR_CAL_MAX) curCal = 0;
  if (curCal > 0)
    Serial.printf("ZMCT103C: pin %d, calibration factor %.5f A/mV, energy %.3f Wh (flash se)\n",
                  CT_PIN, curCal, energyWh);
  else
    Serial.printf("ZMCT103C: pin %d, calibrate nahi hai, energy %.3f Wh\n", CT_PIN, energyWh);
}

void saveEnergy() {
  ctPrefs.begin("ct", false);
  ctPrefs.putDouble("wh", energyWh);
  ctPrefs.end();
  energySavedAt = millis();
}

enum VoltFault { OVER_V = 0, UNDER_V = 1 };
const char *const VOLT_FAULT_TYPE[2] = {"over_voltage", "under_voltage"};
bool voltFaultActive[2] = {false, false};
bool voltFaultPending[2] = {false, false};
unsigned long voltFaultSince[2] = {0, 0};

void loadVoltCal() {
  zmptPrefs.begin("zmpt", false);  // read-write: no NOT_FOUND log when new
  voltCal = zmptPrefs.getFloat("cal", 0);
  // A short-lived firmware saved a factor that just assumed 230 V mains, marked "auto". That is
  // not a meter calibration: drop it, so the board is back to "not calibrated".
  if (zmptPrefs.getBool("auto", false)) {
    zmptPrefs.remove("cal");
    zmptPrefs.remove("auto");
    voltCal = 0;
    Serial.println("Auto 230 V wala factor hata diya: ab multimeter se calibrate karo");
  }
  zmptPrefs.end();
  // Saved by older firmware on a too-small wave: not trustworthy, calibrate again.
  if (voltCal > VOLT_CAL_MAX) {
    Serial.println("Purana voltage calibration bahut chhote signal pe tha: dobara calibrate karo");
    voltCal = 0;
  }
  if (voltCal > 0)
    Serial.printf("ZMPT101B: pin %d, calibration factor %.4f V/mV (flash se)\n", ZMPT_PIN, voltCal);
  else
    Serial.printf("ZMPT101B: pin %d, calibrate nahi hai\n", ZMPT_PIN);
}

void measureVoltage() {
  uint32_t samples = 0;
  uint32_t lo = UINT32_MAX;
  uint32_t hi = 0;
  double sum = 0;
  double sumSq = 0;
  // Current pin, read right after the voltage one (~0.1 ms apart, about 2 degrees at 50 Hz).
  uint32_t iLo = UINT32_MAX;
  uint32_t iHi = 0;
  double iSum = 0;
  double iSumSq = 0;
  double sumVI = 0;
  const unsigned long start = micros();
  while (micros() - start < VOLT_WINDOW_US) {
    const uint32_t mv = ZMPT_FITTED ? analogReadMilliVolts(ZMPT_PIN) : 0;  // factory-calibrated
    sum += mv;
    sumSq += (double)mv * mv;
    lo = min(lo, mv);
    hi = max(hi, mv);
    if (CURRENT_FITTED) {
      const uint32_t imv = analogReadMilliVolts(CT_PIN);
      iSum += imv;
      iSumSq += (double)imv * imv;
      iLo = min(iLo, imv);
      iHi = max(iHi, imv);
      sumVI += (double)mv * imv;
    }
    samples++;
  }
  if (CURRENT_FITTED) {
    const double iMean = iSum / samples;
    curMidMv = iMean;
    curRawMv = sqrt(max(0.0, iSumSq / samples - iMean * iMean));
    curLoMv = iLo;
    curHiMv = iHi;
    // Same module electronics and divider as the ZMPT101B: same checks.
    curSensorOk = iMean >= VOLT_MID_MIN_MV && iMean <= VOLT_MID_MAX_MV;
    curClipped = iLo < VOLT_CLIP_LOW_MV || iHi > VOLT_CLIP_HIGH_MV;
    const double iUp = iHi - iMean;
    const double iDown = iMean - iLo;
    curLopsided = curRawMv >= 50 && min(iUp, iDown) < 0.7 * max(iUp, iDown);
    currentA = curSensorOk && curCal > 0 && curRawMv >= CUR_NOISE_MV ? curRawMv * curCal : 0;
  }
  const double mean = sum / samples;
  voltMidMv = mean;
  voltRawMv = sqrt(max(0.0, sumSq / samples - mean * mean));
  // Module on 5V/VIN (4.5-5.2 V) through the 10k/20k divider idles at 1.5-1.75 V. Higher means
  // the divider is missing or wrong (230 V would then push the pin past 3.3 V); lower means VCC
  // is on 3.3 V, unpowered or unplugged.
  voltSensorOk = mean >= VOLT_MID_MIN_MV && mean <= VOLT_MID_MAX_MV;
  voltClipped = lo < VOLT_CLIP_LOW_MV || hi > VOLT_CLIP_HIGH_MV;
  voltLoMv = lo;
  voltHiMv = hi;
  voltSamples = samples;
  // A sine reaches as far above the centre as below. On 3.3 V the LM358 cannot go above ~1.8 V,
  // so the top half flattens while the bottom does not (only visible once mains is on).
  const double up = hi - mean;
  const double down = mean - lo;
  voltLopsided = voltRawMv >= 50 && min(up, down) < 0.7 * max(up, down);
  float volts = 0;
  if (voltSensorOk && voltCal > 0)
    volts = voltRawMv * voltCal;
  else if (voltSensorOk && !voltClipped && !voltLopsided)
    volts = voltRawMv * VOLT_GUESS_PER_MV;  // not calibrated: the serial guess
  mainsV = volts < VOLT_NOISE_V ? 0 : volts;

  // Real power = average of v x i with both centres removed, in volts x amps. Its sign only says
  // which way the wire runs through the current transformer, so take its size.
  if (CURRENT_FITTED && mainsV > 0 && currentA > 0) {
    const double covMv2 = sumVI / samples - (sum / samples) * (iSum / samples);
    const float voltsPerMv = mainsV / voltRawMv;  // calibration or, before it, the guess
    const float apparentVA = mainsV * currentA;
    powerW = min((float)(fabs(covMv2) * voltsPerMv * curCal), apparentVA);
    powerFactor = powerW / apparentVA;
  } else {
    powerW = 0;
    powerFactor = 0;
  }
}

void publishVoltFault(int fault, bool raised) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["ts"] = nowEpoch();
  doc["seq"] = seq++;
  if (raised) {
    doc["type"] = VOLT_FAULT_TYPE[fault];
    doc["severity"] = "warning";
  } else {
    doc["type"] = "fault_cleared";
    doc["severity"] = "info";
    doc["clears"] = VOLT_FAULT_TYPE[fault];
  }
  JsonObject snapshot = doc["snapshot"].to<JsonObject>();
  snapshot["voltageV"] = roundf(mainsV * 10) / 10;
  snapshot["lampOn"] = lightOn;
  publishJson("event", doc);
}

// Raised after VOLT_FAULT_MS; cleared at once. Sent only while MQTT is up, so a fault that
// starts or ends while offline is reported after reconnecting instead of being lost.
void updateVoltFault(int fault, bool condition) {
  if (!condition) {
    voltFaultPending[fault] = false;
    if (voltFaultActive[fault] && mqtt.connected()) {
      voltFaultActive[fault] = false;
      Serial.printf("Fault khatam: %s\n", VOLT_FAULT_TYPE[fault]);
      publishVoltFault(fault, false);
    }
    return;
  }
  if (!voltFaultPending[fault]) {
    voltFaultPending[fault] = true;
    voltFaultSince[fault] = millis();
    if (!voltFaultActive[fault])
      Serial.printf("Voltage: %s shuru (%.0f V). 10 s tak raha to alert jayega\n",
                    VOLT_FAULT_TYPE[fault], mainsV);
  }
  if (!voltFaultActive[fault] && millis() - voltFaultSince[fault] >= VOLT_FAULT_MS &&
      mqtt.connected()) {
    voltFaultActive[fault] = true;
    Serial.printf("Fault: %s (%.0f V)\n", VOLT_FAULT_TYPE[fault], mainsV);
    publishVoltFault(fault, true);
  }
}

void logVoltage();  // serial lines, defined below loopVoltage
void logCurrent();

// What a wrong idle level (wave centre, mains off) usually means.
const char *voltWiringHint() {
  if (voltMidMv > VOLT_MID_MAX_MV)
    return "10k/20k divider nahi laga ya galat value (OUT seedha pin pe aa raha hai). 230V mat "
           "lagao: pin jal sakta hai.";
  if (voltMidMv > 900)
    return "VCC shayad 3.3V pe hai: 5V/VIN pe lagao.";
  return "Module ko power nahi mil rahi ya OUT/GND wire dheela hai.";
}

// Bench diagnosis: type "w" + Enter in the serial monitor to print two mains cycles of raw samples
// (voltage and current pin, mV, read in pairs like measureVoltage), to see the real wave shape.
const int WAVE_DUMP_PAIRS = 150;  // ~0.28 ms per pair: about 2 cycles at 50 Hz

void dumpWave() {
  static uint16_t vMv[WAVE_DUMP_PAIRS];
  static uint16_t iMv[WAVE_DUMP_PAIRS];
  const unsigned long start = micros();
  for (int n = 0; n < WAVE_DUMP_PAIRS; n++) {
    vMv[n] = ZMPT_FITTED ? analogReadMilliVolts(ZMPT_PIN) : 0;
    iMv[n] = CURRENT_FITTED ? analogReadMilliVolts(CT_PIN) : 0;
  }
  const unsigned long took = micros() - start;
  Serial.printf("WAVE %d pairs in %lu us\nWAVE_V:", WAVE_DUMP_PAIRS, took);
  for (int n = 0; n < WAVE_DUMP_PAIRS; n++) Serial.printf(" %u", vMv[n]);
  Serial.print("\nWAVE_I:");
  for (int n = 0; n < WAVE_DUMP_PAIRS; n++) Serial.printf(" %u", iMv[n]);
  Serial.println();
}

void loopVoltage() {
  while (Serial.available()) {
    if (Serial.read() == 'w') dumpWave();
  }
  if ((!ZMPT_FITTED && !CURRENT_FITTED) || millis() - voltAt < VOLT_EVERY_MS) return;
  voltAt = millis();
  measureVoltage();
  if (energyAt) energyWh += powerW * (double)(voltAt - energyAt) / 3.6e6;  // W x hours
  energyAt = voltAt;
  if (CURRENT_FITTED && millis() - energySavedAt >= ENERGY_SAVE_MS) saveEnergy();
  const bool moved = fabs(mainsV - reportedV) >= VOLT_REPORT_STEP_V ||
                     fabs(currentA - reportedA) >= CUR_REPORT_STEP_A;
  if (moved && !reportAt && millis() - telemetryAt >= VOLT_REPORT_MIN_MS) {
    reportAt = millis();  // loopMqtt sends it on its next pass
    if (!reportAt) reportAt = 1;
  }
  if (voltSensorOk && voltCal > 0) {
    updateVoltFault(OVER_V, mainsV >= OVER_VOLTAGE_V);
    updateVoltFault(UNDER_V, mainsV > 50 && mainsV < UNDER_VOLTAGE_V);  // <50 V: no mains
  }
  if (millis() - voltLogAt < VOLT_LOG_MS) return;
  voltLogAt = millis();
  if (ZMPT_FITTED && !SERIAL_LIGHT_ONLY) logVoltage();
  if (CURRENT_FITTED && !SERIAL_LIGHT_ONLY) logCurrent();
}

// One line per reading, always with every value, so turning the pot or switching the mains
// shows at once: result | change since the last line | raw wave at the pin | calibration | hint.
void logVoltage() {
  static float lastRawMv = 0;
  static float lastMainsV = 0;
  const float dRaw = voltRawMv - lastRawMv;
  const float dMains = mainsV - lastMainsV;
  lastRawMv = voltRawMv;
  lastMainsV = mainsV;
  String hint;
  if (!voltSensorOk)
    hint += String(" | WIRING GALAT (mid ~1650 mV hona chahiye): ") + voltWiringHint();
  if (voltClipped) hint += " | CLIP: wave kat rahi hai, pot ghuma ke ADC ghatao (~300 mV)";
  if (voltLopsided) hint += " | wave ek taraf chapti: VCC 5V/VIN pe hai?";
  if (voltRawMv < 30)
    hint += " | mains band (sirf noise)";
  else if (voltRawMv < VOLT_CAL_MIN_MV)
    hint += " | signal chhota: pot ghuma ke ADC ~300 mV karo";
  if (voltSensorOk && voltCal <= 0 && voltRawMv >= VOLT_CAL_MIN_MV && !voltClipped &&
      !voltLopsided)
    hint += " | ab phone page pe meter ka voltage daal ke Calibrate dabao";
  if (voltFaultActive[OVER_V]) hint += " | ALERT over_voltage";
  if (voltFaultActive[UNDER_V]) hint += " | ALERT under_voltage";
  String mains;
  if (voltCal > 0)
    mains = String(mainsV, 1) + " V (" + (dMains >= 0 ? "+" : "") + String(dMains, 1) + ")";
  else if (voltClipped || voltLopsided)
    mains = "? V (wave kat rahi hai: andaza nahi)";
  else if (voltSensorOk && voltRawMv >= 30)
    mains = "~" + String(mainsV, 0) +
            " V ANDAZA (live par bhi yahi; calibrate nahi: pot ke hisaab se galat ho sakta hai)";
  else
    mains = voltSensorOk ? "0 V (mains band)" : "? V (wiring galat)";
  Serial.printf("Volt: Mains %s | ADC %.1f mV rms (%+.1f) | pin min %u / mid %.0f / max %u mV | "
                "p-p %u mV | %u samples | cal %.4f%s\n",
                mains.c_str(), voltRawMv, dRaw, voltLoMv, voltMidMv, voltHiMv,
                voltHiMv - voltLoMv, voltSamples, voltCal, hint.c_str());
}

// What a wrong idle level of the current module usually means (same as for the voltage one).
String curWiringHint() {
  if (curMidMv > VOLT_MID_MAX_MV)
    return "10k/20k divider nahi laga ya galat value (OUT seedha GPIO " + String(CT_PIN) + " pe). Lamp ka "
           "mains mat lagao: pin jal sakta hai.";
  if (curMidMv > 900) return "VCC shayad 3.3V pe hai: 5V/VIN pe lagao.";
  return "Module ko power nahi mil rahi ya OUT/GND wire dheela hai.";
}

// One short line: the current, two numbers to check the wiring, and ONE thing to do next.
void logCurrent() {
  String status;
  if (!curSensorOk)
    status = "WIRING GALAT (GPIO " + String(CT_PIN) + "): " + curWiringHint();
  // No lopsided check here: an LED driver draws current in short pulses, not a sine, so its
  // wave is not symmetric even when nothing is wrong. Only a real clip matters.
  else if (curClipped)
    status = "SIGNAL BAHUT BADA (wave " + String(curLoMv) + "-" + String(curHiMv) +
             " mV, 100-2200 ke andar honi chahiye): ZMCT ka pot ulta ghumao";
  else if (curRawMv < CUR_NOISE_MV)
    status = "OK, lamp band / load nahi";
  else if (curRawMv < CUR_CAL_MIN_MV)
    status = "SIGNAL CHHOTA: lamp ON karke pot ghumao (sensor 50-150 mV)";
  else if (curCal <= 0)
    status = "TAIYAAR: phone page pe current (A) daal ke Calibrate dabao";
  else
    status = "OK";
  const String amps = curCal > 0 ? String(currentA, 3) + " A" : String("? A");
  // Wave shape: peak / rms is 1.41 for a sine (filament bulb), about 1.0 for a flat-topped
  // (clipped) wave, 2-4 for an LED driver's pulses.
  const float curPeakMv = max((float)curHiMv - curMidMv, curMidMv - (float)curLoMv);
  const float crest = curRawMv >= CUR_NOISE_MV ? curPeakMv / curRawMv : 0;
  Serial.printf("CURRENT %s | %.1f W | PF %.3f | energy %.2f Wh | sensor %.0f mV | pin %.0f mV "
                "(1650 hona chahiye) | wave %u-%u mV, peak/rms %.2f | %s\n",
                amps.c_str(), powerW, powerFactor, energyWh, curRawMv, curMidMv,
                (unsigned)curLoMv, (unsigned)curHiMv, crest, status.c_str());
}

// Phone page line for the current sensor; empty when none is fitted.
String curText() {
  if (!CURRENT_FITTED) return "";
  if (!curSensorOk)
    return "Wiring galat: GPIO " + String(CT_PIN) + " pe " + String(curMidMv, 0) + " mV hai, ~1650 mV hona chahiye. " +
           curWiringHint();
  String text = curCal > 0 ? "Current: " + String(currentA, 3) + " A, power " +
                                 String(powerW, 1) + " W, PF " + String(powerFactor, 3)
                           : "Calibrate nahi hai. Lamp ON karo, current naapo (A), neeche daalo.";
  text += " (sensor " + String(curRawMv, 1) + " mV)";
  if (curClipped) text += " CLIP: pot ghuma ke signal ghatao, phir dobara calibrate karo.";
  return text;
}

// Phone page: "a" = lamp current measured now (clamp meter, or a filament bulb: watts / volts);
// "reset=1" forgets the calibration.
void handleCurCal() {
  auto refuse = [](const String &why) {
    Serial.println("Current calibrate nahi hua: " + why);
    server.send(400, "text/plain", why);
  };
  if (server.hasArg("reset")) {
    ctPrefs.begin("ct", false);
    ctPrefs.remove("cal");
    ctPrefs.end();
    curCal = 0;
    Serial.println("Current calibration hata diya");
    return server.send(200, "text/plain", "Calibration hata diya");
  }
  const float actual = server.arg("a").toFloat();
  if (actual < 0.05f || actual > 5) return refuse("Current 0.05-5 A ke beech daalo");
  measureVoltage();  // fresh reading of both pins
  if (!curSensorOk) return refuse(String("Wiring galat: ") + curWiringHint());
  if (curRawMv < CUR_CAL_MIN_MV)
    return refuse("Signal bahut chhota hai (" + String(curRawMv, 1) +
                  " mV, kam se kam 20 chahiye). Lamp ON hai? Pot ghuma ke signal badhao.");
  if (curClipped) return refuse("Wave kat rahi hai (CLIP). Pot ghuma ke signal ghatao.");
  curCal = actual / curRawMv;
  ctPrefs.begin("ct", false);
  ctPrefs.putFloat("cal", curCal);
  ctPrefs.end();
  Serial.printf("Current calibrate: load %.3f A / ADC %.1f mV rms = factor %.5f (flash mein "
                "save)\n",
                actual, curRawMv, curCal);
  measureVoltage();
  Serial.printf("Calibrate ke baad: %.3f A, %.1f W, PF %.3f\n", currentA, powerW, powerFactor);
  server.send(200, "text/plain",
              "Calibrate ho gaya. Ab: " + String(currentA, 3) + " A, " + String(powerW, 1) + " W");
}

// One line for the phone page; empty when no sensor is fitted.
String voltText() {
  if (!ZMPT_FITTED) return "";
  if (!voltSensorOk)
    return "Wiring galat: pin pe " + String(voltMidMv, 0) + " mV hai, ~1650 mV hona chahiye. " +
           voltWiringHint();
  String text = voltCal > 0 ? "Mains: " + String(mainsV, 1) + " V"
                            : "Calibrate nahi hai. Meter se mains voltage naapo, neeche daalo.";
  text += " (sensor " + String(voltRawMv, 1) + " mV)";
  if (voltClipped) text += " CLIP: pot ghuma ke signal (mV) ghatao, phir dobara calibrate karo.";
  if (voltLopsided) text += " Wave ek taraf chapti: VCC 5V/VIN pe lagao.";
  if (voltFaultActive[OVER_V]) text += " Over-voltage!";
  if (voltFaultActive[UNDER_V]) text += " Under-voltage!";
  return text;
}

// Phone page: "v" = mains voltage read on a multimeter now; "reset=1" forgets the calibration.
void handleVoltCal() {
  if (server.hasArg("reset")) {
    zmptPrefs.begin("zmpt", false);
    zmptPrefs.clear();
    zmptPrefs.end();
    voltCal = 0;
    Serial.println("Calibrate: calibration hata diya");
    return server.send(200, "text/plain", "Calibration hata diya");
  }
  // Every refusal is printed on serial too, so a test with only the serial monitor shows it.
  auto refuse = [](const String &why) {
    Serial.println("Calibrate nahi hua: " + why);
    server.send(400, "text/plain", why);
  };
  const float actual = server.arg("v").toFloat();
  if (actual < 100 || actual > 300) return refuse("Meter ka voltage 100-300 V ke beech daalo");
  measureVoltage();  // fresh reading, not one up to 1 s old
  if (!voltSensorOk) return refuse(String("Wiring galat: ") + voltWiringHint());
  if (voltRawMv < VOLT_CAL_MIN_MV)
    return refuse("Signal bahut chhota hai (" + String(voltRawMv, 1) +
                  " mV, kam se kam 100 chahiye). Mains on hai? Pot ghuma ke signal badhao "
                  "(~300 mV).");
  if (voltClipped)
    return refuse("Wave kat rahi hai (CLIP). Pot ghuma ke signal ghatao (~300 mV), phir "
                  "calibrate karo.");
  if (voltLopsided)
    return refuse("Wave ek taraf chapti hai: module ka VCC 5V/VIN pe lagao, phir calibrate karo.");
  voltCal = actual / voltRawMv;
  zmptPrefs.begin("zmpt", false);
  zmptPrefs.putFloat("cal", voltCal);
  zmptPrefs.end();
  Serial.printf("Calibrate: meter %.1f V / ADC %.1f mV rms = factor %.4f (flash mein save)\n",
                actual, voltRawMv, voltCal);
  measureVoltage();
  Serial.printf("Calibrate ke baad: Mains %.1f V\n", mainsV);
  server.send(200, "text/plain", "Calibrate ho gaya. Ab: " + String(mainsV, 1) + " V");
}

// ---------- HLK-LD2451 vehicle radar (OT1 pin) ----------
const unsigned long RADAR_WARMUP_MS = 5000;  // OT1 pulses 3 times at power-up: ignore that
const unsigned long MOTION_HOLD_MS = 20000;  // light stays boosted this long after the last vehicle
bool motionSeen = false;                     // any vehicle since the last telemetry
unsigned long motionLastMs = 0;
Preferences radarPrefs;

void loadMotionBoost() {
  radarPrefs.begin("radar", false);  // read-write: no NOT_FOUND log when new
  motionBoost = constrain((int)radarPrefs.getUChar("boost", 100), 0, 100);
  radarPrefs.end();
}

void saveMotionBoost(int percent) {
  motionBoost = constrain(percent, 0, 100);
  radarPrefs.begin("radar", false);
  radarPrefs.putUChar("boost", motionBoost);
  radarPrefs.end();
}

void loopRadar() {
  if (!RADAR_FITTED || millis() < RADAR_WARMUP_MS) return;
  const bool high = digitalRead(RADAR_PIN) == HIGH;
  if (high) motionLastMs = millis();
  const bool active = high || (motionActive && millis() - motionLastMs < MOTION_HOLD_MS);
  if (active == motionActive) return;
  motionActive = active;
  if (active) motionSeen = true;
  logLine(active ? "Radar: gaadi aa rahi hai -> light boost"
                        : "Radar: 20 s se koi gaadi nahi -> light wapas");
  apply();
  reportAt = millis() + 1000;  // cloud ko turant batao
  if (!reportAt) reportAt = 1;
}

// One line for the phone page; empty when no radar is fitted.
String radarText() {
  if (!RADAR_FITTED) return "";
  if (millis() < RADAR_WARMUP_MS) return "Radar shuru ho raha hai...";
  String text = motionActive ? "Gaadi aa rahi hai: light " + String(outputDim()) + "%"
                             : "Koi gaadi nahi";
  text += motionBoost ? " (boost " + String(motionBoost) + "%)" : " (boost band: 0%)";
  return text;
}

void sendTelemetry() {
  const int effDim = outputDim();
  JsonDocument doc;
  doc["v"] = 1;
  doc["ts"] = nowEpoch();
  doc["seq"] = seq++;
  JsonObject lamp = doc["lamp"].to<JsonObject>();
  lamp["on"] = lightOn;
  lamp["dimPercent"] = effDim;
  lamp["mode"] = manualActive ? "manual" : "failsafe";  // bench: no schedule
  JsonObject el = doc["electrical"].to<JsonObject>();
  el["voltageV"] = roundf(mainsV * 10) / 10;  // ZMPT101B; 0 when not fitted/calibrated
  reportedV = mainsV;
  el["currentA"] = roundf(currentA * 1000) / 1000;  // ZMCT103C; 0 when not fitted/calibrated
  el["powerW"] = roundf(powerW * 10) / 10;
  el["energyWh"] = round(energyWh * 100) / 100;
  if (currentA > 0 && powerFactor > 0) el["powerFactor"] = roundf(powerFactor * 1000) / 1000;
  reportedA = currentA;
  doc["environment"]["motionDetected"] = motionSeen || motionActive;
  JsonObject dev = doc["device"].to<JsonObject>();
  dev["firmwareVersion"] = FW_VERSION;
  dev["uptimeSec"] = millis() / 1000;
  dev["network"] = "wifi";
  dev["rssiDbm"] = constrain(WiFi.RSSI(), -140, 0);
  publishJson("telemetry", doc);
  motionSeen = false;
}

// No schedule on the bench, so "auto" = fail-safe: lamp ON at 100 %.
void returnToAuto() {
  manualActive = false;
  lightOn = true;
  driverDim = 100;
  brightness = 100;
  apply();
}

bool seenCmd(const String &id) {
  for (const String &old : recentCmdIds)
    if (old == id) return true;
  recentCmdIds[recentCmdNext] = id;
  recentCmdNext = (recentCmdNext + 1) % 8;
  return false;
}

void onMqttMessage(char *topic, byte *payload, unsigned int length) {
  logPrintf("MQTT <- %s %.*s\n", topic, (int)length, (const char *)payload);
  JsonDocument doc;
  if (deserializeJson(doc, payload, length)) return;  // not JSON: no cmdId to ack
  const char *cmdId = doc["cmdId"] | "";
  if (!*cmdId) return;
  if ((doc["v"] | 0) != 1) return sendAck(cmdId, false, "unsupported schema version");

  const uint32_t now = nowEpoch();
  const uint32_t issuedAt = doc["issuedAt"] | 0;
  const uint32_t expiresAt = doc["expiresAt"] | 0;
  if (now && expiresAt && now > expiresAt) return sendAck(cmdId, false, "expired");
  if (seenCmd(cmdId)) return sendAck(cmdId, true);  // already applied

  const String action = doc["action"] | "";
  if (action == "set_output") {
    const uint32_t until = doc["overrideUntil"] | 0;
    uint32_t seconds = until > issuedAt ? until - issuedAt : 0;
    seconds = min(seconds, (uint32_t)7 * 24 * 3600);
    blink = false;
    demo = false;
    lightOn = doc["on"] | true;
    driverDim = constrain((int)(doc["dimPercent"] | 100), 0, 100);
    brightness = 100;
    manualActive = seconds > 0;
    manualEndMs = millis() + seconds * 1000UL;
    apply();
    sendAck(cmdId, true);
    sendTelemetry();
  } else if (action == "set_auto") {
    blink = false;
    demo = false;
    returnToAuto();
    sendAck(cmdId, true);
    sendTelemetry();
  } else if (action == "set_config") {
    int interval = doc["telemetryIntervalSec"] | 0;
    if (interval) telemetryMs = constrain(interval, 30, 3600) * 1000UL;
    if (doc["motionBoostPercent"].is<int>()) {
      saveMotionBoost(doc["motionBoostPercent"]);
      apply();
    }
    sendAck(cmdId, true);
  } else if (action == "reboot") {
    sendAck(cmdId, true);
    rebootPending = true;
    rebootAt = millis() + 3000;
  } else {
    sendAck(cmdId, false, "not supported by bench firmware");  // set_schedule, ota_update
  }
}

void mqttConnect() {
  String willTopic = TOPIC_BASE + "status";
  const char *will = "{\"v\":1,\"ts\":0,\"online\":false}";
  logPrintf("MQTT connecting to %s:%d%s as %s ...\n", MQTT_HOST, MQTT_PORT,
                MQTT_TLS ? " (TLS)" : "", DEVICE_ID);
  const char *user = MQTT_USER[0] ? MQTT_USER : nullptr;
  const char *pass = MQTT_PASS[0] ? MQTT_PASS : nullptr;
  if (!mqtt.connect(DEVICE_ID, user, pass, willTopic.c_str(), 1, true, will)) {
    // -2 = no TCP/TLS connection (host, port, firewall, certificate); 4/5 = bad credentials
    logPrintf("MQTT connect failed (state %d), retry in 5 s\n", mqtt.state());
#if MQTT_TLS
    char tlsError[100];
    if (netClient.lastError(tlsError, sizeof(tlsError))) logPrintf("  TLS: %s\n", tlsError);
#endif
    return;
  }
  logLine("MQTT connected");
  mqtt.subscribe((TOPIC_BASE + "cmd").c_str(), 1);

  JsonDocument status;
  status["v"] = 1;
  status["ts"] = nowEpoch();
  status["online"] = true;
  status["firmwareVersion"] = FW_VERSION;
  status["resetReason"] = resetReason();
  publishJson("status", status, true);

  if (!bootEventSent) {
    JsonDocument event;
    event["v"] = 1;
    event["ts"] = nowEpoch();
    event["seq"] = seq++;
    event["type"] = "boot";
    event["severity"] = "info";
    event["message"] = resetReason();
    publishJson("event", event);
    bootEventSent = true;
  }
  sendTelemetry();
  telemetryAt = millis();
}

// ---------- LoRa link: remote / bridge control over SX1262 ----------
#if LORA_FITTED
// Commands (signed, see sl_lora_link.h): ON | OFF | DIM 0-100 | AUTO | PING |
//   SET <on 0/1> <dim 0-100> <seconds> (= MQTT set_output; seconds 0 = no timer) |
//   BOOST <0-100> (= set_config motionBoostPercent) | REBOOT
// Same effect as MQTT set_output without overrideUntil: the light keeps that state until the next
// command from any side (phone page, MQTT, LoRa). AUTO = MQTT set_auto. The radar still boosts.
Preferences loraPrefs;
uint32_t loraLastCounter = 0;  // highest counter accepted, saved in flash (no replay after reboot)
String loraLastReply;          // sent again when the remote retries the same counter
String loraPending;            // reply waiting to go out
unsigned long loraReplyAt = 0;
const unsigned long LORA_REPLY_DELAY_MS = 30;  // give the remote time to switch to receive

void setupLora() {
  if (!sllora::setKey(LORA_KEY)) {
    Serial.println("LoRa: LORA_KEY secrets.h mein nahi hai ya galat hai (32 hex). LoRa band.");
    return;
  }
  loraPrefs.begin("lora", false);
  loraLastCounter = loraPrefs.getUInt("ctr", 0);
  loraPrefs.end();
  const int state = sllora::begin(sllora::DEFAULT_PINS);
  if (state != 0) {
    Serial.printf("LoRa: SX1262 start nahi hua (code %d). Wiring / 3V3 check karo. LoRa band.\n",
                  state);
    return;
  }
  Serial.printf("LoRa: ready %.1f MHz SF%d, device %s\n", sllora::FREQ_MHZ, sllora::SF, DEVICE_ID);
}

// Applies one verified command. Returns nullptr when done, or a short error word.
const char *applyLoraCommand(const char *cmd, long value, long value2, long value3) {
  if (strcmp(cmd, "PING") == 0) return nullptr;
  if (strcmp(cmd, "BOOST") == 0) {
    if (value < 0 || value > 100) return "range";
    saveMotionBoost(value);
    apply();
    return nullptr;
  }
  if (strcmp(cmd, "REBOOT") == 0) {
    rebootPending = true;  // after the reply has gone out
    rebootAt = millis() + 3000;
    return nullptr;
  }
  if (strcmp(cmd, "SET") == 0) {  // same as MQTT set_output
    if (value < 0 || value > 1 || value2 < 0 || value2 > 100 || value3 < 0 ||
        value3 > 7L * 24 * 3600)
      return "range";
    blink = false;
    demo = false;
    lightOn = value == 1;
    driverDim = value2;
    brightness = 100;
    manualActive = value3 > 0;
    manualEndMs = millis() + (unsigned long)value3 * 1000UL;
    apply();
    reportAt = millis() + 1000;
    if (!reportAt) reportAt = 1;
    return nullptr;
  }
  if (strcmp(cmd, "AUTO") == 0) {
    blink = false;
    demo = false;
    returnToAuto();
  } else {
    if (strcmp(cmd, "ON") == 0) {
      lightOn = true;
      if (driverDim == 0) driverDim = 100;
    } else if (strcmp(cmd, "OFF") == 0) {
      lightOn = false;  // driverDim is kept for the next ON
    } else if (strcmp(cmd, "DIM") == 0) {
      if (value < 0 || value > 100) return "range";
      lightOn = value > 0;
      if (value > 0) driverDim = value;  // DIM 0 = OFF, keeps the level for the next ON
    } else {
      return "unknown";
    }
    blink = false;
    demo = false;
    brightness = 100;
    manualActive = false;  // no timer: stays until the next command
    apply();
  }
  reportAt = millis() + 1000;  // tell the cloud too, if MQTT is connected
  if (!reportAt) reportAt = 1;
  return nullptr;
}

// Reply body: R OK <on> <output %> <V> <A> <W> <PF> <vehicle 0/1> <rssi> <snr> <manual 0/1>
//   <energy Wh> <uptime s> <firmware>  |  R ERR <reason>
String loraReplyBody(const char *prefix, const char *error, float rssi, float snr) {
  String body = String(prefix) + " R ";
  if (error) return body + "ERR " + error;
  char values[160];
  snprintf(values, sizeof(values), "OK %d %d %.1f %.3f %.1f %.3f %d %.0f %.1f %d %.2f %lu %s",
           lightOn ? 1 : 0, outputDim(), mainsV, currentA, powerW, powerFactor,
           (motionSeen || motionActive) ? 1 : 0, rssi, snr, manualActive ? 1 : 0, energyWh,
           millis() / 1000, FW_VERSION);
  if (LORA_ONLY) motionSeen = false;  // the bridge's telemetry is this board's report
  return body + values;
}

void handleLoraPacket(const String &packet, float rssi, float snr) {
  char proto[4] = "", device[33] = "", cmd[8] = "";
  unsigned long counter = 0;
  long value = -1, value2 = -1, value3 = -1;
  if (sscanf(packet.c_str(), "%3s %32s %lu %7s %ld %ld %ld", proto, device, &counter, cmd, &value,
             &value2, &value3) < 4)
    return;
  if (strcmp(proto, sllora::PROTOCOL) != 0 || strcmp(device, DEVICE_ID) != 0) return;
  if (strcmp(cmd, "R") == 0) return;  // a reply, not a command
  String body;
  if (!sllora::verify(packet, body)) {
    Serial.printf("LoRa: signature galat, ignore (RSSI %.0f). Key dono boards par same hai?\n",
                  rssi);
    return;
  }
  if (counter == loraLastCounter && loraLastReply.length()) {  // remote missed our reply
    Serial.printf("LoRa <- %s %ld (dobara, sirf jawab)\n", cmd, value);
    loraPending = loraLastReply;
    loraReplyAt = millis() + LORA_REPLY_DELAY_MS;
    return;
  }
  if (counter <= loraLastCounter) {  // replay, or a remote whose counter was reset
    Serial.printf("LoRa: purana counter %lu (aakhri %lu), apply nahi kiya\n", counter,
                  (unsigned long)loraLastCounter);
    // Signed hint so a genuine remote can jump ahead; a replayed packet gains nothing from it.
    loraPending = sllora::sign(String(sllora::PROTOCOL) + " " + DEVICE_ID + " " + String(counter) +
                               " R ERR old " + String(loraLastCounter));
    loraReplyAt = millis() + LORA_REPLY_DELAY_MS;
    return;
  }
  loraLastCounter = counter;
  loraPrefs.begin("lora", false);
  loraPrefs.putUInt("ctr", loraLastCounter);
  loraPrefs.end();

  Serial.printf("LoRa <- %s%s   (RSSI %.0f dBm, SNR %.1f dB)\n", cmd,
                value >= 0 ? (" " + String(value)).c_str() : "", rssi, snr);
  const char *error = applyLoraCommand(cmd, value, value2, value3);
  const String prefix = String(sllora::PROTOCOL) + " " + DEVICE_ID + " " + String(counter);
  loraLastReply = sllora::sign(loraReplyBody(prefix.c_str(), error, rssi, snr));
  loraPending = loraLastReply;
  loraReplyAt = millis() + LORA_REPLY_DELAY_MS;
}

void loopLora() {
  if (!sllora::ready()) return;
  sllora::poll();
  if (loraPending.length() && !sllora::sending() && (long)(millis() - loraReplyAt) >= 0) {
    if (!sllora::startSend(loraPending)) Serial.println("LoRa: jawab nahi bhej paya");
    loraPending = "";
  }
  String packet;
  float rssi = 0, snr = 0;
  if (sllora::read(packet, rssi, snr)) handleLoraPacket(packet, rssi, snr);
}
#endif

// ---------- Wi-Fi (router) setup from the phone page, saved in flash (NVS) ----------
Preferences wifiPrefs;
String wifiSsid;
String wifiPass;

// While the ESP32 searches for a router that is not there it hops channels, and phones
// cannot stay on its hotspot. So: try the saved network for 15 s, then pause 60 s with a
// steady hotspot (Wi-Fi can be changed from the page), then try again. No restart: a reboot
// would blink the street light every cycle and the search would start all over again.
const unsigned long WIFI_TRY_MS = 15000;
const unsigned long WIFI_PAUSE_MS = 60000;
// A phone on the hotspot holds the retry (someone may be typing a new Wi-Fi), but never for
// longer than this: a phone left connected must not keep the board offline for the demo.
const unsigned long WIFI_HOLD_MAX_MS = 180000;
unsigned long wifiHoldStart = 0;
unsigned long wifiOnlineAt = 0;  // when the router connection came up (for the status text)
unsigned long wifiTryStart = 0;
bool wifiPaused = false;
unsigned long wifiPauseUntil = 0;
bool wifiWasOnline = false;  // last router state seen by loopMqtt (for the log lines)

void loadWifi() {
  wifiPrefs.begin("wifi", false);  // read-write: no NOT_FOUND log when new
  wifiSsid = wifiPrefs.getString("ssid", "");
  wifiPass = wifiPrefs.getString("pass", "");
  wifiPrefs.end();
  if (wifiSsid.isEmpty()) {  // nothing saved yet: secrets.h fallback (may be empty)
    wifiSsid = WIFI_SSID;
    wifiPass = WIFI_PASS;
  }
}

void connectWifi() {
  if (mqtt.connected()) mqtt.disconnect();
  WiFi.disconnect(false, false);  // router only; the phone hotspot stays up
  wifiWasOnline = false;          // deliberate switch: not a "Wi-Fi lost" error
  if (wifiSsid.isEmpty()) {
    logLine("Router Wi-Fi set nahi hai: phone se http://192.168.4.1 kholo -> Wi-Fi setup");
    return;
  }
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  wifiTryStart = millis();
  wifiPaused = false;
  wifiHoldStart = 0;
  logPrintf("Router Wi-Fi '%s' se jud raha hai...\n", wifiSsid.c_str());
}

// Called every loop while the router is not connected.
void watchWifi() {
  if (wifiSsid.isEmpty()) return;
  const unsigned long now = millis();
  const bool phoneOnHotspot = WiFi.softAPgetStationNum() > 0;
  if (!wifiPaused) {
    if (now - wifiTryStart < WIFI_TRY_MS) return;
    WiFi.disconnect(false, false);  // stop searching; hotspot stays on a steady channel
    wifiPaused = true;
    wifiPauseUntil = now + WIFI_PAUSE_MS;
    logPrintf("Wi-Fi '%s' 15 s mein nahi mila. Hotspot '" AP_SSID "' free hai "
                  "(Wi-Fi badalna ho to badlo); 60 s baad dobara try.\n",
                  wifiSsid.c_str());
    return;
  }
  if ((long)(now - wifiPauseUntil) < 0) return;
  if (phoneOnHotspot) {  // someone may be setting Wi-Fi: do not disturb the hotspot
    if (!wifiHoldStart) wifiHoldStart = now;
    if (now - wifiHoldStart < WIFI_HOLD_MAX_MS) {
      wifiPauseUntil = now + 10000;
      return;
    }
    logLine("Phone 3 min se hotspot pe hai: phir bhi Wi-Fi dobara try kar raha hai");
  }
  connectWifi();
}

void handleScan() {
  const int found = WiFi.scanNetworks();  // ~2-3 s; ESP32 sees 2.4 GHz only
  JsonDocument doc;
  JsonArray list = doc.to<JsonArray>();
  for (int i = 0; i < found; i++) {
    const String name = WiFi.SSID(i);
    if (name.isEmpty()) continue;  // hidden network
    bool duplicate = false;        // one entry per name (strongest first: scan is sorted)
    for (JsonVariant item : list) duplicate |= item["ssid"] == name;
    if (duplicate) continue;
    JsonObject network = list.add<JsonObject>();
    network["ssid"] = name;
    network["rssi"] = WiFi.RSSI(i);
    network["open"] = WiFi.encryptionType(i) == WIFI_AUTH_OPEN;
  }
  WiFi.scanDelete();
  String body;
  serializeJson(doc, body);  // escapes names safely for the page
  server.send(200, "application/json", body);
}

void handleWifiSave() {
  const String ssid = server.arg("ssid");
  const String pass = server.arg("pass");
  if (ssid.isEmpty() || ssid.length() > 32)
    return server.send(400, "text/plain", "Wi-Fi ka naam 1-32 characters ka hona chahiye");
  if (!pass.isEmpty() && (pass.length() < 8 || pass.length() > 63))
    return server.send(400, "text/plain", "Password 8-63 characters ka hona chahiye");
  wifiPrefs.begin("wifi", false);
  wifiPrefs.putString("ssid", ssid);
  wifiPrefs.putString("pass", pass);
  wifiPrefs.end();
  wifiSsid = ssid;
  wifiPass = pass;
  server.send(200, "text/plain", "Save ho gaya. '" + ssid + "' se jud raha hai...");
  connectWifi();
}

void handleWifiForget() {
  wifiPrefs.begin("wifi", false);
  wifiPrefs.clear();
  wifiPrefs.end();
  wifiSsid = "";
  wifiPass = "";
  server.send(200, "text/plain", "Saved Wi-Fi hata diya");
  connectWifi();
}

void setupMqtt() {
  WiFi.mode(WIFI_AP_STA);  // phone hotspot page + router for MQTT, together
  WiFi.setAutoReconnect(true);
  loadWifi();
  connectWifi();
  configTime(0, 0, "pool.ntp.org", "time.google.com");  // UTC epoch for "ts"
#if MQTT_TLS
  netClient.setCACert(MQTT_ROOT_CAS);
  // Library defaults to a 120 s TLS handshake: on a weak link the whole loop (phone page,
  // commands) would freeze that long. Give up after 15 s and retry instead.
  netClient.setHandshakeTimeout(15);
  netClient.setTimeout(10);
#endif
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(1024);  // set_schedule commands are larger than the 256 B default
  mqtt.setCallback(onMqttMessage);
  mqtt.setSocketTimeout(5);
}

void loopMqtt() {
  if (manualActive && (long)(millis() - manualEndMs) >= 0) {
    logLine("Manual override khatam -> auto (fail-safe ON)");
    returnToAuto();
    if (mqtt.connected()) sendTelemetry();
  }
  if (rebootPending && (long)(millis() - rebootAt) >= 0) ESP.restart();
  if (LORA_ONLY) return;  // no router / broker on this board: the bridge reports for it

  const bool online = WiFi.status() == WL_CONNECTED;
  if (online != wifiWasOnline) {
    wifiWasOnline = online;
    if (online) {
      wifiOnlineAt = millis();
      logPrintf("Router Wi-Fi '%s' juda. ESP32 IP: %s\n", WiFi.SSID().c_str(),
                    WiFi.localIP().toString().c_str());
    } else {
      logLine("Router Wi-Fi nahi juda (SSID/password/2.4 GHz check karo)");
      wifiTryStart = millis();  // lost after being connected: a fresh 15 s window
      wifiPaused = false;
    }
  }
  if (!online) {
    watchWifi();
    return;
  }

  if (!mqtt.connected()) {
#if MQTT_TLS
    // Certificates have validity dates: TLS needs the real time (SNTP) first.
    if (!nowEpoch()) {
      static bool told = false;
      if (!told) logLine("TLS ke liye internet time (SNTP) ka intezaar...");
      told = true;
      return;
    }
#endif
    if ((long)(millis() - mqttRetryAt) >= 0) {
      mqttRetryAt = millis() + MQTT_RETRY_MS;
      mqttConnect();
    }
    return;
  }
  mqtt.loop();
  if (reportAt && (long)(millis() - reportAt) >= 0) {
    reportAt = 0;
    telemetryAt = millis();
    sendTelemetry();
  }
  if (millis() - telemetryAt >= telemetryMs) {
    telemetryAt = millis();
    sendTelemetry();
  }
}

// One line for the phone page: what works, what not, and what to do about it.
// state: ok | wait | error (colour on the page; the text itself always says it too).
void handleStatus() {
  String state = "wait";
  String msg;
  const String ip = WiFi.localIP().toString();
  if (LORA_ONLY) {
#if LORA_FITTED
    state = sllora::ready() ? "ok" : "error";
    msg = sllora::ready() ? "LoRa mode: ye light bridge board ke through dashboard se judi hai "
                            "(Wi-Fi ki zaroorat nahi)."
                          : "LoRa module start nahi hua: wiring / 3V3 / antenna check karo.";
#endif
  } else if (wifiSsid.isEmpty()) {
    state = "error";
    msg = "Wi-Fi set nahi hai. Neeche apna Wi-Fi chuno, password daalo, Save dabao.";
  } else if (WiFi.status() != WL_CONNECTED) {
    if (wifiPaused) {
      state = "error";
      msg = "'" + wifiSsid + "' nahi mila (naam / password / 2.4 GHz check karo). Dobara try " +
            String(max(0L, (long)(wifiPauseUntil - millis())) / 1000) + " s mein.";
    } else {
      msg = "'" + wifiSsid + "' se jud raha hai...";
    }
  } else if (!mqtt.connected()) {
#if MQTT_TLS
    if (!nowEpoch()) {
      const bool slow = millis() - wifiOnlineAt > 60000;
      if (slow) state = "error";
      msg = "Wi-Fi '" + wifiSsid + "' juda (" + ip + "). " +
            (slow ? "Internet nahi mil raha, ya ye network block karta hai. Mobile hotspot try karo."
                  : "Internet time le raha hai...");
    } else
#endif
      msg = "Wi-Fi '" + wifiSsid + "' juda (" + ip + "). Cloud se jud raha hai...";
  } else {
    state = "ok";
    msg = "Sab juda: Wi-Fi '" + wifiSsid + "' + Cloud. Website se light control ho sakti hai.";
  }
  JsonDocument doc;
  doc["state"] = state;
  doc["msg"] = msg;
  doc["device"] = DEVICE_ID;
  doc["manual"] = manualActive;
  doc["volt"] = voltText();
  doc["cur"] = curText();
  doc["radar"] = radarText();
  doc["light"] = outputDim() > 0 ? "ON (" + String(outputDim()) + "%)" : String("OFF");
  String body;
  serializeJson(doc, body);
  server.send(200, "application/json", body);
}

// ---------- Status LED (blue LED on esp32dev boards) ----------
// fast blink = no Wi-Fi | slow blink = Wi-Fi ok, cloud not yet | steady = all connected
#if CONFIG_IDF_TARGET_ESP32
const int STATUS_LED = 2;
#else
const int STATUS_LED = -1;  // other boards: pin differs, not used
#endif

void updateStatusLed() {
  if (STATUS_LED < 0) return;
  bool lit = true;
  if (WiFi.status() != WL_CONNECTED) lit = (millis() / 150) % 2;
  else if (!mqtt.connected()) lit = (millis() / 700) % 2;
  digitalWrite(STATUS_LED, lit ? HIGH : LOW);
}

const char PAGE[] PROGMEM = R"HTML(
<!doctype html><meta name=viewport content="width=device-width">
<style>body{font-family:sans-serif;padding:12px}button{font-size:18px;margin:4px;padding:10px 14px}
input[type=range]{width:95%}label{display:block;margin-top:14px}
input,select{font-size:17px;padding:8px;max-width:95%}
.box{font-size:18px;padding:12px;border-radius:8px;border:2px solid #999}
.ok{background:#e6f6e6;border-color:#2e7d32}.wait{background:#fff6dd;border-color:#b8860b}
.error{background:#fde8e8;border-color:#c62828}</style>
<h2>SmartLight Test</h2>
<p id=st class=box>...</p>
<p><small>Board ki neeli LED: tez blink = Wi-Fi nahi | dheere blink = Wi-Fi hai, cloud nahi | jalti rahe = sab juda</small></p>
<div id=vs hidden>
<h3>Mains voltage (ZMPT101B)</h3>
<p id=vt class=box>...</p>
<label>Multimeter pe abhi kitna voltage hai (V) <input id=vv type=number min=100 max=300 step=0.1 inputmode=decimal></label>
<button onclick="cal(0)">Calibrate</button><button onclick="cal(1)">Calibration hatao</button>
<p id=vm></p>
</div>
<div id=cs hidden>
<h3>Lamp current (ZMCT103C)</h3>
<p id=ct class=box>...</p>
<label>Lamp ON karke abhi kitna current hai (A) <input id=ca type=number min=0.05 max=5 step=0.001 inputmode=decimal></label>
<button onclick="ccal(0)">Calibrate</button><button onclick="ccal(1)">Calibration hatao</button>
<p id=cm></p>
</div>
<div id=rs hidden>
<h3>Radar (HLK-LD2451)</h3>
<p id=rt class=box>...</p>
</div>
<h3>Wi-Fi setup (router)</h3>
<button onclick="scan()">&#128246; Wi-Fi dhoondho</button>
<label>Wi-Fi <select id=ws onchange="document.getElementById('wn').value=this.value"></select></label>
<label>Naam (SSID) <input id=wn maxlength=32 autocomplete=off></label>
<label>Password <input id=wp type=password maxlength=63 autocomplete=off></label>
<label><input type=checkbox onchange="document.getElementById('wp').type=this.checked?'text':'password'"> Password dikhao</label>
<button onclick="saveWifi()">Save &amp; connect</button><button onclick="forget()">Saved Wi-Fi hatao</button>
<p id=wm></p>
<h3>Light</h3>
<p id=ls class=box>...</p>
<button onclick="q('on=1')">ON</button><button onclick="q('on=0')">OFF</button>
<button onclick="q('demo=1')">&#9654; Demo</button><button onclick="q('demo=0')">&#9632; Stop</button>
<button onclick="q('blink=1')">Blink 1s</button><button onclick="q('blink=0')">Blink stop</button>
<label>Brightness <input type=range min=0 max=100 value=100 oninput="q('br='+this.value)"></label>
<label>Driver dim <input type=range min=0 max=100 value=100 oninput="q('drv='+this.value)"></label>
<h3>Color (RGBW board chahiye)</h3>
<button onclick="q('ww=255&r=0&g=0&b=0')">Warm white</button>
<button onclick="q('ww=0&r=255&g=0&b=0')">Red</button>
<button onclick="q('ww=0&r=0&g=255&b=0')">Green</button>
<button onclick="q('ww=0&r=0&g=0&b=255')">Blue</button>
<button onclick="q('ww=0&r=255&g=255&b=0')">Yellow</button>
<button onclick="q('ww=0&r=255&g=0&b=255')">Purple</button>
<button onclick="q('ww=0&r=255&g=255&b=255')">RGB white</button>
<label>Color <input type=color id=c value="#ff0000" oninput="col()"></label>
<label>Warm white <input type=range min=0 max=255 value=255 oninput="q('ww='+this.value)"></label>
<h3>Mixing mode</h3>
<button onclick="q('seq=1')">Baari-baari</button><button onclick="q('seq=0')">Saath</button>
<script>
function q(p){const on=p.match(/^on=(\d)/);
 if(on){const e=document.getElementById('ls');e.className='box wait';e.textContent='⏳ '+(on[1]==='1'?'ON':'OFF')+' bheja...';}
 fetch('/set?'+p).then(st).catch(()=>{if(on)document.getElementById('ls').textContent='❌ Board ne jawab nahi diya'})}
const ICON={ok:'✅ ',wait:'⏳ ',error:'❌ '};
let scanned=false;
function st(){fetch('/status').then(r=>r.json()).then(j=>{const l=document.getElementById('ls');
 const lon=j.light!=='OFF';l.className='box '+(lon?'ok':'error');l.textContent=(lon?'💡 Light ':'⚫ Light ')+j.light;
 const e=document.getElementById('st');
 e.className='box '+j.state;e.textContent=ICON[j.state]+j.msg+(j.manual?' (manual override)':'');
 document.getElementById('vs').hidden=!j.volt;if(j.volt)document.getElementById('vt').textContent=j.volt;
 document.getElementById('cs').hidden=!j.cur;if(j.cur)document.getElementById('ct').textContent=j.cur;
 document.getElementById('rs').hidden=!j.radar;if(j.radar)document.getElementById('rt').textContent=j.radar;
 if(j.state!=='ok'&&!scanned){scanned=true;scan();}}).catch(()=>{})}
st();setInterval(st,2000);
const wm=t=>document.getElementById('wm').textContent=t;
function scan(){wm('Dhoondh raha hai...');fetch('/scan').then(r=>r.json()).then(list=>{
 const s=document.getElementById('ws');s.replaceChildren();
 const first=document.createElement('option');first.value='';first.textContent='-- chuno ('+list.length+') --';s.append(first);
 for(const n of list){const o=document.createElement('option');o.value=n.ssid;
  o.textContent=n.ssid+'  ('+n.rssi+' dBm'+(n.open?', open':'')+')';s.append(o);}
 wm(list.length?'List se apna Wi-Fi chuno':'Koi 2.4 GHz Wi-Fi nahi mila');}).catch(()=>wm('Scan nahi hua, dobara try karo'))}
function saveWifi(){const b=new URLSearchParams({ssid:document.getElementById('wn').value,pass:document.getElementById('wp').value});
 fetch('/wifi',{method:'POST',body:b}).then(r=>r.text()).then(wm).catch(()=>wm('Save ho gaya, board jud raha hai (page ek baar reload karo)'))}
function forget(){if(confirm('Saved Wi-Fi hata dein?'))fetch('/wifi/forget',{method:'POST'}).then(r=>r.text()).then(wm)}
function cal(reset){if(reset&&!confirm('Calibration hata dein?'))return;
 const b=new URLSearchParams(reset?{reset:'1'}:{v:document.getElementById('vv').value});
 send('/volt/cal',b,'vm')}
function ccal(reset){if(reset&&!confirm('Current calibration hata dein?'))return;
 const b=new URLSearchParams(reset?{reset:'1'}:{a:document.getElementById('ca').value});
 send('/cur/cal',b,'cm')}
// Calibrate: show at once that it was sent, then the board's answer (or why there is none).
function send(url,body,id){const e=document.getElementById(id);e.className='box wait';
 e.textContent='⏳ Bhej raha hai...';const c=new AbortController();const t=setTimeout(()=>c.abort(),20000);
 fetch(url,{method:'POST',body,signal:c.signal}).then(r=>r.text().then(x=>{e.className='box '+(r.ok?'ok':'error');
 e.textContent=(r.ok?'✅ ':'❌ ')+x}))
 .catch(()=>{e.className='box error';e.textContent='❌ Board se jawab nahi aaya. Phone abhi bhi is light ke SmartLight-... Wi-Fi pe hai? Dobara dabao.'})
 .finally(()=>clearTimeout(t))}
function col(){const h=document.getElementById('c').value;
 q('r='+parseInt(h.substr(1,2),16)+'&g='+parseInt(h.substr(3,2),16)+'&b='+parseInt(h.substr(5,2),16))}
</script>
)HTML";

void handleSet() {
  if (server.hasArg("blink")) {
    blink = server.arg("blink") == "1";
    demo = false;
    lightOn = true;  // blink ON se shuru, stop karne pe light ON rahe
    blinkAt = millis();
    apply();
    server.send(200, "text/plain", "ok");
    return;
  }
  blink = false;  // koi bhi aur control blink rok deta hai
  if (server.hasArg("demo")) {
    demo = server.arg("demo") == "1";
    if (demo) {
      demoStep = 0;
      demoAt = millis();
      runStep(0);
    }
  } else {
    demo = false;  // manual control demo rok deta hai
  }
  if (server.hasArg("ww")) level[0] = constrain(server.arg("ww").toInt(), 0, 255);
  if (server.hasArg("r")) level[1] = constrain(server.arg("r").toInt(), 0, 255);
  if (server.hasArg("g")) level[2] = constrain(server.arg("g").toInt(), 0, 255);
  if (server.hasArg("b")) level[3] = constrain(server.arg("b").toInt(), 0, 255);
  if (server.hasArg("br")) brightness = constrain(server.arg("br").toInt(), 0, 100);
  if (server.hasArg("drv")) driverDim = constrain(server.arg("drv").toInt(), 0, 100);
  if (server.hasArg("on")) lightOn = server.arg("on") == "1";
  if (server.hasArg("seq")) sequential = server.arg("seq") == "1";
  if (!server.hasArg("demo")) apply();
  // Slider har pixel pe request bhejta hai: aakhri badlav ke 1 s baad ek hi report.
  reportAt = millis() + 1000;
  if (!reportAt) reportAt = 1;
  server.send(200, "text/plain", "ok");
}

void setup() {
  Serial.begin(115200);
  setupLedc();
  apply();  // start: 100% (fail-ON)
  if (STATUS_LED >= 0) pinMode(STATUS_LED, OUTPUT);
  if (ZMPT_FITTED) {
    analogSetPinAttenuation(ZMPT_PIN, ADC_11db);  // 0..~3.1 V input range
    loadVoltCal();
  }
  if (CURRENT_FITTED) {
    analogSetPinAttenuation(CT_PIN, ADC_11db);
    loadCurCal();
  }
  if (MOSFET_FITTED)
    Serial.printf("MOSFET: GPIO %d, DC lamp lamp ke saath ON/OFF aur dim hoga\n", MOSFET_PIN);
  if (RELAY_FITTED)
    Serial.printf("RELAY: GPIO %d, light ON = relay ON (%s trigger), dimming nahi\n", RELAY_PIN,
                  RELAY_ACTIVE_LOW ? "LOW" : "HIGH");
  if (RADAR_FITTED) {
    pinMode(RADAR_PIN, INPUT_PULLDOWN);  // wire loose = "no vehicle", not a stuck boost
    loadMotionBoost();
  }
  WiFi.softAP(AP_SSID, "test12345");
  // Captive portal: every name the phone looks up points here, so it opens the page itself.
  dns.start(53, "*", WiFi.softAPIP());
  logLine("Phone se Wi-Fi '" AP_SSID "' jodo, kholo: http://192.168.4.1");
  server.on("/", [] { server.send_P(200, "text/html", PAGE); });
  server.on("/set", handleSet);
  server.on("/status", handleStatus);
  server.on("/scan", HTTP_GET, handleScan);
  server.on("/wifi", HTTP_POST, handleWifiSave);
  server.on("/wifi/forget", HTTP_POST, handleWifiForget);
  server.on("/volt/cal", HTTP_POST, handleVoltCal);
  server.on("/cur/cal", HTTP_POST, handleCurCal);
  // Phones probe e.g. /generate_204 or /hotspot-detect.html: send them to the page.
  server.onNotFound([] {
    server.sendHeader("Location", "http://192.168.4.1/", true);
    server.send(302, "text/plain", "");
  });
  server.begin();
  if (!LORA_ONLY) setupMqtt();
#if LORA_FITTED
  setupLora();
#endif
  blinkAt = millis();
}

void loop() {
  dns.processNextRequest();
  server.handleClient();
  updateStatusLed();
  loopVoltage();  // ~100 ms of sampling once per second
  loopRadar();
#if LORA_FITTED
  loopLora();
#endif
  loopMqtt();
  if (demo && millis() - demoAt >= (unsigned long)DEMO[demoStep].ms) {
    demoStep = (demoStep + 1) % DEMO_LEN;
    demoAt = millis();
    runStep(demoStep);
  }
  if (blink && millis() - blinkAt >= BLINK_MS) {
    blinkAt += BLINK_MS;  // drift nahi hoga
    lightOn = !lightOn;
    apply();
  }
}
