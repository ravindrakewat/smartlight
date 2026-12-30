// Sending side of the SmartLight LoRa link (remote and bridge): one signed command to one light,
// wait for its signed reply, retry, and keep the counter ahead of what the light has seen.
#pragma once

#include <Arduino.h>

namespace sllora {

struct Reply {
  bool ok = false;     // light answered "R OK"
  String error;        // reason when the light answered "R ERR <reason>"
  int on = 0;          // lamp on (0/1)
  int pct = 0;         // actual output %, radar boost included
  float volts = 0, amps = 0, watts = 0, pf = 0;
  int vehicle = 0;     // radar saw a vehicle since the last reply
  float lightRssi = 0, lightSnr = 0;  // how the light heard us
  int manual = 0;      // manual override running on the light
  float energyWh = 0;
  unsigned long uptimeSec = 0;
  String firmware;
  float rssi = 0, snr = 0;  // how we heard the light
  unsigned long ms = 0;     // send -> reply time of the try that worked
};

enum class Result { Replied, NoReply, SendFailed };

class Commander {
 public:
  // Loads the counter from flash. Call after setKey() and begin().
  void begin();
  // Sends "<cmd>" to the light and fills reply. Tries `tries` times, `waitMs` each.
  Result transact(const String &device, const String &cmd, Reply &reply, int tries = 3,
                  unsigned long waitMs = 3000);
  // Packets sent so far, retries included.
  int transmissions() const { return transmissions_; }

 private:
  uint32_t next();
  Result once(const String &device, const String &cmd, Reply &reply, int tries,
              unsigned long waitMs, bool resynced);
  uint32_t counter_ = 0;
  uint32_t savedUpTo_ = 0;
  int transmissions_ = 0;
};

// Parses a verified reply body ("SL2 <id> <ctr> R OK ..." or "... R ERR <reason>").
bool parseReply(const String &body, Reply &reply);

}  // namespace sllora
