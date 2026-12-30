// Copy to src/secrets.h (git-ignored) and fill in.
#pragma once

// Shared LoRa key: 32 hex characters, EXACTLY the same as LORA_KEY in the light's secrets.h
// (driver-rgbw-test/src/secrets.h). Make a new one with:
//   node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
#define LORA_KEY "00000000000000000000000000000000"

// The light this remote talks to (its DEVICE_ID). Can be changed later with "TO <id>".
#define LORA_TARGET "sl-del-000005"

// ---- Bridge only (env bridge_s3) ----
#define WIFI_SSID "your-wifi-name"
#define WIFI_PASS "your-wifi-password"
#define MQTT_HOST "xxxxxxxx.ala.us-east-1.emqxsl.com"
#define MQTT_PORT 8883
#define MQTT_TLS 1
#define TENANT_ID "delhi-mc"
// Lights behind this bridge (1 to 4): DEVICE_ID and that light's EMQX password. Each light must
// run with LORA_ONLY 1, or it and the bridge would fight over the same MQTT login.
#define BRIDGE_LIGHTS {{"sl-del-000005", "emqx-password-of-this-device"}}
