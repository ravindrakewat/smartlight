// SmartLight LoRa point-to-point link (bench): SX1262 radio + signed text packets.
// Shared by driver-rgbw-test (the light) and lora-p2p-test (the remote / future bridge).
//
// Packet (text, one line):  SL2 <deviceId> <counter> <fields...> <tag>
//   remote -> light:  SL2 sl-del-000005 41 DIM 50 <tag>
//   light -> remote:  SL2 sl-del-000005 41 R OK 1 50 231.4 0.214 45.2 0.912 0 -97 8.5 <tag>
// tag = first 8 bytes of HMAC-SHA256(key, everything before " <tag>"), as 16 hex characters.
// The light only obeys a counter higher than the last one it accepted (no replay). A retry with
// the same counter gets the same reply again without being applied twice.
// Wire format and radio settings are documented in lora-p2p-test/README.md: change both together.
#pragma once

#include <Arduino.h>

namespace sllora {

// Radio settings: every board on the link must use the same values.
constexpr float FREQ_MHZ = 866.0;  // India licence-free band 865-867 MHz
constexpr float BW_KHZ = 125.0;
constexpr uint8_t SF = 10;
constexpr uint8_t CR = 5;  // 4/5
constexpr uint8_t SYNC_WORD = 0x12;
constexpr int8_t TX_DBM = 20;
constexpr uint16_t PREAMBLE = 8;
constexpr const char *PROTOCOL = "SL2";
constexpr size_t MAX_PACKET = 200;
constexpr size_t KEY_HEX_LEN = 32;  // 16-byte key

struct Pins {
  int sck, miso, mosi, cs, rst, busy, dio1, rxen, txen;
};

// SX1262 wiring used on the bench boards.
#if CONFIG_IDF_TARGET_ESP32S3
constexpr Pins DEFAULT_PINS = {12, 13, 11, 14, 21, 9, 8, 2, 1};
#elif CONFIG_IDF_TARGET_ESP32
constexpr Pins DEFAULT_PINS = {18, 19, 23, 5, 14, 27, 26, 32, 33};
#endif

// Sets the shared 16-byte key from 32 hex characters. False (and LoRa stays off) if invalid.
bool setKey(const char *hex);

// Starts the radio (tries the module's TCXO first, then a plain crystal) and starts listening.
// Returns the RadioLib error code (0 = ok).
int begin(const Pins &pins);
bool ready();

// Receive: true once a packet is waiting. read() fetches it with its signal strength and puts
// the radio back into receive. False for CRC errors and empty packets.
bool available();
bool read(String &packet, float &rssi, float &snr);

// Blocking send (~0.3-0.8 s at SF10), then back to receive. For the remote.
bool send(const String &packet);
// Non-blocking send for the light: start now, call poll() every loop until it returns true.
bool startSend(const String &packet);
bool sending();
// Finishes a non-blocking send once the radio says it is done. Call every loop.
void poll();

// Signing.
String sign(const String &body);  // body + " " + tag
// Checks the tag; on success puts the body (packet without the tag) in body.
bool verify(const String &packet, String &body);

}  // namespace sllora
