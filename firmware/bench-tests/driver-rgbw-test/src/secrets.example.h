// Copy this file to secrets.h (same folder) and fill in your values.
// secrets.h is git-ignored: never commit Wi-Fi or broker passwords.
#pragma once

// Router Wi-Fi: optional. Normally set from the phone page (hotspot "SmartLight-<DEVICE_ID>",
// http://192.168.4.1 -> "Wi-Fi setup"); that choice is saved on the board and wins.
// These are used only while nothing is saved. 2.4 GHz only.
// #define WIFI_SSID "your-wifi-name"
// #define WIFI_PASS "your-wifi-password"

// ---- Option A: dev broker on your PC (`npm run dev:broker -w @smart-light/api`) ----
// Use the PC's IPv4 address (PowerShell: ipconfig), not "localhost".
#define MQTT_HOST "192.168.1.50"
#define MQTT_PORT 1883
#define MQTT_TLS 0  // plain MQTT, local network only
#define MQTT_USER ""
#define MQTT_PASS ""

// ---- Option B: cloud broker (EMQX Cloud / own VPS), as used with Render ----
// #define MQTT_HOST "xxxxxxxx.ala.asia-southeast1.emqxsl.com"
// #define MQTT_PORT 8883
// #define MQTT_TLS 1          // TLS, certificate checked against ../common/sl_mqtt_ca/mqtt_ca.h
// #define MQTT_USER "sl-xxxxxx"  // broker username for this device (= DEVICE_ID)
// #define MQTT_PASS "device-password-from-the-broker"

// Topic: sl/v1/<TENANT_ID>/<DEVICE_ID>/...  Must match a controller registered on a pole
// in the database the worker writes to (local seed: sl-000001; production: see README).
#define TENANT_ID "indore-mc"

// Per-board values. With board profiles (boards.ini, README "Board profiles") these come
// from the chosen profile and this block is skipped; otherwise set them here.
#ifndef BOARD_PROFILE
#define DEVICE_ID "sl-000003"

// ZMPT101B mains voltage sensor wired to this board (see README "Mains voltage"): 1 = yes.
#define ZMPT_FITTED 0

// ZMCT103C lamp current sensor (OUT -> 10k/20k divider -> GPIO 33 on esp32dev): 1 = wired.
#define CURRENT_FITTED 0

// HLK-LD2451 vehicle radar, OT1 wired to the radar pin (see README "Vehicle radar"): 1 = yes.
#define RADAR_FITTED 0

// N-channel MOSFET switching a DC lamp (see README "DC lamp through a MOSFET"): 1 = wired.
#define MOSFET_FITTED 0

// SX1262 LoRa module (ESP32-S3 only, see README "LoRa remote control"): 1 = wired.
#define LORA_FITTED 0
#endif

// Shared LoRa key, 32 hex characters, the same in ../lora-p2p-test/src/secrets.h. Make one with:
//   node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
// #define LORA_KEY "put-32-hex-characters-here"

// Serial monitor: 1 = only "LIGHT ON / OFF" lines (voltage/current hidden).
// #define SERIAL_LIGHT_ONLY 1

// Serial monitor: 1 = only the voltage sensor's lines (default), 0 = every log line.
// #define SERIAL_VOLT_ONLY 0
