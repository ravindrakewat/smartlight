#include "sl_lora_link.h"

#include <RadioLib.h>
#include <SPI.h>
#include <mbedtls/md.h>

namespace sllora {
namespace {

SX1262 *radio = nullptr;
bool radioReady = false;
bool keySet = false;
uint8_t key[KEY_HEX_LEN / 2];
volatile bool irqFlag = false;  // DIO1: packet received or send finished
bool txBusy = false;
constexpr size_t TAG_HEX_LEN = 16;

void IRAM_ATTR onIrq() { irqFlag = true; }

int hexNibble(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

void listen() {
  irqFlag = false;
  radio->startReceive();
}

String tagOf(const String &body) {
  uint8_t mac[32];
  mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key, sizeof(key),
                  reinterpret_cast<const uint8_t *>(body.c_str()), body.length(), mac);
  char hex[TAG_HEX_LEN + 1];
  for (size_t i = 0; i < TAG_HEX_LEN / 2; i++) snprintf(hex + i * 2, 3, "%02x", mac[i]);
  return String(hex);
}

}  // namespace

bool setKey(const char *hex) {
  keySet = false;
  if (!hex || strlen(hex) != KEY_HEX_LEN) return false;
  bool allZero = true;
  for (size_t i = 0; i < sizeof(key); i++) {
    const int hi = hexNibble(hex[i * 2]);
    const int lo = hexNibble(hex[i * 2 + 1]);
    if (hi < 0 || lo < 0) return false;
    key[i] = (uint8_t)(hi << 4 | lo);
    if (key[i]) allZero = false;
  }
  keySet = !allZero;  // the all-zero example key is refused
  return keySet;
}

int begin(const Pins &pins) {
  radioReady = false;
  if (!keySet) return RADIOLIB_ERR_UNKNOWN;
  SPI.begin(pins.sck, pins.miso, pins.mosi, pins.cs);
  if (!radio) radio = new SX1262(new Module(pins.cs, pins.dio1, pins.rst, pins.busy, SPI));
  // Core1262 modules have a TCXO powered from DIO3; modules without one need tcxoVoltage 0.
  int state = radio->begin(FREQ_MHZ, BW_KHZ, SF, CR, SYNC_WORD, TX_DBM, PREAMBLE, 1.8);
  if (state != RADIOLIB_ERR_NONE)
    state = radio->begin(FREQ_MHZ, BW_KHZ, SF, CR, SYNC_WORD, TX_DBM, PREAMBLE, 0);
  if (state != RADIOLIB_ERR_NONE) return state;
  radio->setRfSwitchPins(pins.rxen, pins.txen);  // antenna switch on RXEN / TXEN
  radio->setCurrentLimit(140);
  radio->setDio1Action(onIrq);
  txBusy = false;
  radioReady = true;
  listen();
  return RADIOLIB_ERR_NONE;
}

bool ready() { return radioReady; }

bool available() { return radioReady && !txBusy && irqFlag; }

bool read(String &packet, float &rssi, float &snr) {
  if (!available()) return false;
  irqFlag = false;
  const int state = radio->readData(packet);
  rssi = radio->getRSSI();  // read before receive restarts
  snr = radio->getSNR();
  listen();
  return state == RADIOLIB_ERR_NONE && packet.length() > 0;
}

bool send(const String &packet) {
  if (!radioReady || packet.length() > MAX_PACKET) return false;
  String copy = packet;
  const int state = radio->transmit(copy);
  listen();
  return state == RADIOLIB_ERR_NONE;
}

bool startSend(const String &packet) {
  if (!radioReady || txBusy || packet.length() > MAX_PACKET) return false;
  String copy = packet;
  irqFlag = false;
  if (radio->startTransmit(copy) != RADIOLIB_ERR_NONE) {
    listen();
    return false;
  }
  txBusy = true;
  return true;
}

bool sending() { return txBusy; }

void poll() {
  if (!txBusy || !irqFlag) return;
  radio->finishTransmit();
  txBusy = false;
  listen();
}

String sign(const String &body) { return body + " " + tagOf(body); }

bool verify(const String &packet, String &body) {
  if (!keySet || packet.length() <= TAG_HEX_LEN + 1) return false;
  const int space = packet.lastIndexOf(' ');
  if (space < 0 || packet.length() - space - 1 != TAG_HEX_LEN) return false;
  body = packet.substring(0, space);
  const String expected = tagOf(body);
  const char *got = packet.c_str() + space + 1;
  uint8_t diff = 0;  // constant-time compare
  for (size_t i = 0; i < TAG_HEX_LEN; i++) diff |= (uint8_t)(expected[i] ^ tolower(got[i]));
  return diff == 0;
}

}  // namespace sllora
