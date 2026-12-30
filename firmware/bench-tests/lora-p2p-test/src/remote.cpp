// LoRa REMOTE: controls a SmartLight bench board (driver-rgbw-test with LORA_FITTED 1) over SX1262.
// Type commands in the serial monitor, or press BOOT to toggle ON/OFF. No gateway, no LoRaWAN.
// Packets are signed with the shared LORA_KEY (src/secrets.h), see ../common/sl_lora_link.

#include <Arduino.h>
#include <Preferences.h>

#include "sl_lora_commander.h"
#include "sl_lora_link.h"

#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Copy src/secrets.example.h to src/secrets.h and put the same LORA_KEY as the light"
#endif
#ifndef LORA_TARGET
#define LORA_TARGET ""
#endif

const int BOOT_PIN = 0;
const unsigned long RANGE_PING_MS = 5000;

sllora::Commander commander;
Preferences prefs;
String target = LORA_TARGET;
bool lastOn = true;  // the light boots ON (fail-safe)
bool rangeMode = false;
unsigned long rangeAt = 0;
int sent = 0, answered = 0;

void help() {
  Serial.println("Commands:  ON | OFF | DIM 0-100 | AUTO | PING | RANGE | STATS | TO <device id>");
  Serial.println("  AUTO  = light wapas auto (fail-safe ON 100%)");
  Serial.println("  RANGE = har 5 s PING (range test), dobara likho to band");
  Serial.println("BOOT button dabao = ON/OFF toggle");
}

void showReply(const sllora::Reply &reply) {
  if (!reply.ok) {
    Serial.printf("XX light ne mana kiya: %s\n", reply.error.c_str());
    return;
  }
  lastOn = reply.on;
  Serial.printf("OK %s: light %s", target.c_str(), reply.on ? "ON" : "OFF");
  if (reply.on) Serial.printf(" %d%%", reply.pct);
  Serial.printf("  | %lu ms\n", reply.ms);
  Serial.printf("   bijli: %.1f V, %.3f A, %.1f W, PF %.3f | radar: %s\n", reply.volts, reply.amps,
                reply.watts, reply.pf, reply.vehicle ? "gaadi hai" : "koi gaadi nahi");
  Serial.printf("   light ne suna:  RSSI %.0f dBm, SNR %.1f dB\n", reply.lightRssi, reply.lightSnr);
  Serial.printf("   remote ne suna: RSSI %.0f dBm, SNR %.1f dB\n", reply.rssi, reply.snr);
}

void command(const String &cmd) {
  if (target.isEmpty()) {
    Serial.println("Pehle light ka device id do:  TO sl-del-000005");
    return;
  }
  Serial.printf(">> %s %s\n", target.c_str(), cmd.c_str());
  sent++;
  const int before = commander.transmissions();
  sllora::Reply reply;
  const sllora::Result result = commander.transact(target, cmd, reply);
  const int tries = commander.transmissions() - before;
  if (tries > 1) Serial.printf("   (%d baar bheja)\n", tries);
  if (result == sllora::Result::Replied) {
    answered++;
    showReply(reply);
  } else if (result == sllora::Result::SendFailed) {
    Serial.println("XX bhej nahi paya: LoRa module ki wiring / 3V3 check karo.");
  } else {
    Serial.println("XX light se jawab nahi aaya. Doori / antenna / power / device id check karo.");
  }
}

void stats() {
  const int transmissions = commander.transmissions();
  Serial.println("----- STATS -----");
  Serial.printf("Commands bheje    : %d\n", sent);
  Serial.printf("Jawab mile        : %d\n", answered);
  Serial.printf("Fail              : %d\n", sent - answered);
  Serial.printf("Success rate      : %.1f%%\n", sent ? answered * 100.0 / sent : 0.0);
  Serial.printf("Packet loss       : %.1f%%  (%d packet bheje, %d ka jawab nahi)\n",
                transmissions ? (transmissions - answered) * 100.0 / transmissions : 0.0,
                transmissions, transmissions - answered);
  Serial.printf("Retries           : %d\n", transmissions - sent);
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n=== LoRa REMOTE board ===");
  pinMode(BOOT_PIN, INPUT_PULLUP);
  if (!sllora::setKey(LORA_KEY)) {
    Serial.println("XX LORA_KEY secrets.h mein nahi hai ya galat hai (32 hex, light jaisa).");
    while (true) delay(1000);
  }
  prefs.begin("lora", false);
  const String savedTarget = prefs.getString("target", "");
  prefs.end();
  if (savedTarget.length()) target = savedTarget;
  const int state = sllora::begin(sllora::DEFAULT_PINS);
  if (state != 0) {
    Serial.printf("XX LoRa start fail, code %d. Wiring / 3V3 / antenna check karo.\n", state);
    while (true) delay(1000);
  }
  commander.begin();
  Serial.printf("LoRa ready: %.1f MHz, SF%d, BW %.0f kHz, %d dBm\n", sllora::FREQ_MHZ, sllora::SF,
                sllora::BW_KHZ, sllora::TX_DBM);
  Serial.printf("Light: %s\n", target.length() ? target.c_str() : "(set nahi, TO <id> likho)");
  help();
}

void loop() {
  if (Serial.available()) {
    String line = Serial.readStringUntil('\n');
    line.trim();
    String upper = line;
    upper.toUpperCase();
    if (upper == "ON" || upper == "OFF" || upper == "PING" || upper == "AUTO") {
      command(upper);
    } else if (upper.startsWith("DIM ")) {
      const String number = line.substring(4);
      const int value = number.toInt();
      if (value < 0 || value > 100 || (value == 0 && number != "0")) {
        Serial.println("DIM 0 se 100 ke beech do");
      } else {
        command("DIM " + String(value));
      }
    } else if (upper.startsWith("TO ")) {
      String id = line.substring(3);
      id.trim();
      id.toLowerCase();
      if (id.isEmpty() || id.length() > 32 || id.indexOf(' ') >= 0) {
        Serial.println("Device id galat hai, jaise: TO sl-del-000005");
      } else {
        target = id;
        prefs.begin("lora", false);
        prefs.putString("target", target);
        prefs.end();
        Serial.printf("Light ab: %s\n", target.c_str());
      }
    } else if (upper == "RANGE") {
      rangeMode = !rangeMode;
      Serial.println(rangeMode ? "RANGE ON: har 5 s PING" : "RANGE OFF");
    } else if (upper == "STATS") {
      stats();
    } else if (line.length() > 0) {
      help();
    }
  }

  static bool wasPressed = false;
  const bool pressed = digitalRead(BOOT_PIN) == LOW;
  if (pressed && !wasPressed) {
    delay(30);  // debounce
    command(lastOn ? "OFF" : "ON");
  }
  wasPressed = pressed;

  if (rangeMode && millis() - rangeAt >= RANGE_PING_MS) {
    rangeAt = millis();
    command("PING");
  }

  String stray;
  float rssi = 0, snr = 0;
  sllora::read(stray, rssi, snr);  // drop packets that arrive while idle
}
