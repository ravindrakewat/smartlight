#include "sl_lora_commander.h"

#include <Preferences.h>

#include "sl_lora_link.h"

namespace sllora {
namespace {
constexpr uint32_t COUNTER_BLOCK = 32;  // flash write once per 32 commands, skip ahead on boot
constexpr const char *ERR_OLD = " R ERR old ";
}  // namespace

void Commander::begin() {
  Preferences prefs;
  prefs.begin("lora", false);
  counter_ = prefs.getUInt("ctr", 0);  // everything below this may have been sent already
  prefs.end();
  savedUpTo_ = counter_;
}

// Next counter. It must always grow, also across reboots, or the light ignores the command.
uint32_t Commander::next() {
  counter_++;
  if (counter_ >= savedUpTo_) {
    savedUpTo_ = counter_ + COUNTER_BLOCK;
    Preferences prefs;
    prefs.begin("lora", false);
    prefs.putUInt("ctr", savedUpTo_);
    prefs.end();
  }
  return counter_;
}

Result Commander::transact(const String &device, const String &cmd, Reply &reply, int tries,
                           unsigned long waitMs) {
  return once(device, cmd, reply, tries, waitMs, false);
}

Result Commander::once(const String &device, const String &cmd, Reply &reply, int tries,
                       unsigned long waitMs, bool resynced) {
  reply = Reply();
  const String prefix = String(PROTOCOL) + " " + device + " " + String(next());
  const String packet = sign(prefix + " " + cmd);
  bool anySent = false;
  for (int attempt = 1; attempt <= tries; attempt++) {
    const unsigned long t0 = millis();
    transmissions_++;
    if (!send(packet)) continue;
    anySent = true;
    while (millis() - t0 < waitMs) {
      String packetIn, body;
      float rssi = 0, snr = 0;
      if (!read(packetIn, rssi, snr)) {
        delay(5);
        continue;
      }
      if (!packetIn.startsWith(prefix + " R ")) continue;  // not the answer to this command
      if (!verify(packetIn, body)) continue;              // forged or wrong key
      const int old = body.indexOf(ERR_OLD);
      if (old >= 0 && !resynced) {  // our counter is behind the light's (new / reset sender)
        const uint32_t lightCounter = strtoul(body.c_str() + old + strlen(ERR_OLD), nullptr, 10);
        if (lightCounter > counter_) counter_ = lightCounter;
        return once(device, cmd, reply, tries, waitMs, true);
      }
      parseReply(body, reply);
      reply.rssi = rssi;
      reply.snr = snr;
      reply.ms = millis() - t0;
      return Result::Replied;
    }
  }
  return anySent ? Result::NoReply : Result::SendFailed;
}

bool parseReply(const String &body, Reply &reply) {
  const int at = body.indexOf(" R ");
  if (at < 0) return false;
  const char *rest = body.c_str() + at + 3;
  if (strncmp(rest, "ERR ", 4) == 0) {
    reply.ok = false;
    reply.error = String(rest + 4);
    return true;
  }
  char firmware[33] = "";
  const int fields =
      sscanf(rest, "OK %d %d %f %f %f %f %d %f %f %d %f %lu %32s", &reply.on, &reply.pct,
             &reply.volts, &reply.amps, &reply.watts, &reply.pf, &reply.vehicle, &reply.lightRssi,
             &reply.lightSnr, &reply.manual, &reply.energyWh, &reply.uptimeSec, firmware);
  reply.ok = fields >= 9;  // older lights send only the first 9 values
  if (!reply.ok) reply.error = "bad reply";
  reply.firmware = firmware;
  return reply.ok;
}

}  // namespace sllora
