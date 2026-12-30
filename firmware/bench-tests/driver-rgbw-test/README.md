# Driver + RGBW bench test (Arduino / PlatformIO)

Not production firmware. Production code: [`../../street-light-controller`](../../street-light-controller).

## Phone control (no router needed)

Join Wi-Fi `SmartLight-<DEVICE_ID>`, e.g. `SmartLight-sl-ind-000003` (password `test12345`; each board has its own name, `AP_SSID` in `secrets.h` overrides it). The page opens by itself (captive portal,
"Sign in to network"); otherwise open http://192.168.4.1. The box at the top says, in words and
colour, whether Wi-Fi and the cloud are connected and what to do if not.

**Status LED (blue, GPIO 2 on esp32dev):** fast blink = no Wi-Fi, slow blink = Wi-Fi but no
cloud (MQTT) yet, steady = all connected.

**Router Wi-Fi without code changes:** on that page, "Wi-Fi setup" → "Wi-Fi dhoondho", pick the
network, type its password, "Save & connect". The board saves it in flash (survives restarts)
and uses it instead of `WIFI_SSID` in `secrets.h`. "Saved Wi-Fi hatao" forgets it. If the
saved network is not found within 15 s, the board stops searching for 60 s so the hotspot stays
steady for a phone (and keeps waiting while a phone is connected, at most 3 min), then tries
again — no reboot. Anyone who
knows the hotspot password can change this, so change `test12345` before leaving a board
somewhere public.

## Board profiles (several boards, no edits between uploads)

Each bench board has its own controller id, broker password and wired sensors. Instead of
editing `src/secrets.h` before every upload:

1. Copy `boards.example.ini` to `boards.ini` (git-ignored) and fill in each board's EMQX
   password and its `*_FITTED` flags (1 = wired). Board 4 is an ESP32-S3 (`extends = env:esp32s3`).
2. In the PlatformIO status bar pick `env:board1` … `env:board4` (or
   `pio run -e board2 -t upload`) and upload.

Passwords: remember one master password and derive each board's own one (same master + id
always gives the same password; nothing is stored):
`node firmware/bench-tests/driver-rgbw-test/tools/device-pass.mjs sl-del-000001 sl-del-000002`.
Note the "Master check" code it prints; a different code means the master was mistyped.

`src/secrets.h` keeps only what all boards share: Wi-Fi, broker address, `TENANT_ID`. Its
per-board block sits inside `#ifndef BOARD_PROFILE`, so the plain `esp32dev` / `esp32s3` /
`esp32c3` envs still work the old way.

## MQTT (protocol v1, plain MQTT to the dev broker)

1. Copy `src/secrets.example.h` to `src/secrets.h` and set your 2.4 GHz Wi-Fi, the PC's IPv4
   address (`ipconfig`), tenant and device id. `secrets.h` is git-ignored.
2. Start the broker (repo root): `npm run dev:broker -w @smart-light/api`. Allow Node through
   Windows Firewall on private networks (port 1883).
3. Flash the board, open the serial monitor (115200).
4. Send commands from the PC (repo root):

   ```bash
   node firmware/bench-tests/driver-rgbw-test/tools/mqtt-bench.mjs watch
   node firmware/bench-tests/driver-rgbw-test/tools/mqtt-bench.mjs on 60
   node firmware/bench-tests/driver-rgbw-test/tools/mqtt-bench.mjs off
   node firmware/bench-tests/driver-rgbw-test/tools/mqtt-bench.mjs auto
   ```

5. Optional, control from the municipal console: set `MQTT_URL=mqtt://localhost:1883` in
   `apps/api/.env`, run `npm run dev:worker -w @smart-light/api` next to `npm run dev`, and open
   the pole whose controller is `DEVICE_ID`. Do not run the simulator for the same device id.

## Cloud broker (Render worker + Vercel consoles)

1. Broker with TLS on 8883 (EMQX Cloud Serverless, or an own VPS with a Let's Encrypt
   certificate). Create two users: `sl-backend-worker` (for the Render worker) and one per
   device, username = device id. Restrict each device to `sl/v1/<tenant>/<device>/#`.
2. Render background worker `smart-light-iot-worker` (see `infra/deployment/render.yaml`):
   `MQTT_URL=mqtts://<host>:8883`, `MQTT_USERNAME`, `MQTT_PASSWORD`, plus the same
   `DATABASE_URL` (internal), `JWT_ACCESS_SECRET` and `MFA_ENCRYPTION_KEY` as the API.
3. `src/secrets.h`: use "Option B" from `secrets.example.h` (`MQTT_TLS 1`, host, user, password)
   and a `DEVICE_ID` that exists on a pole in the production database. The pole page in the
   municipal console shows it ("Controller sl-…"); demo data uses `sl-indore-mc-<pole number>`.
4. With TLS the board waits for internet time (SNTP) before connecting: certificates have
   validity dates. Trusted roots: `../common/sl_mqtt_ca/mqtt_ca.h` (DigiCert Global Root G2 and Global Root CA
   for EMQX Cloud, ISRG Root X1 for Let's Encrypt). A broker signed by another CA needs its root added there.

Supported commands: `set_output`, `set_auto`, `set_config`, `reboot`. `set_schedule` and
`ota_update` are rejected (no schedule on the bench: "auto" = fail-safe ON 100 %). Telemetry
every 30 s. `voltageV` comes from the ZMPT101B if fitted (below); current, power and energy are 0
(no current sensor). `motionDetected` comes from the vehicle radar if fitted (below).

## Mains voltage (ZMPT101B, optional)

**Danger: the input side carries 230 V mains.** Wire it with the mains switched off, use a
fused lead (0.5 A), keep the module in an insulated box, and never touch it while plugged in.

| ZMPT101B pin | Connect to                                                           |
| ------------ | -------------------------------------------------------------------- |
| Input L / N  | Mains live / neutral (through the fuse)                              |
| VCC          | ESP32 **5V/VIN** (its op-amp cannot swing a full wave on 3.3 V)      |
| GND          | ESP32 GND                                                            |
| OUT          | 10 kΩ → ADC pin; 20 kΩ from ADC pin to GND (scales 0–5 V to 0–3.3 V) |

ADC pin: GPIO 32 (esp32dev), GPIO 5 (ESP32-S3), GPIO 3 (ESP32-C3). Never connect OUT straight
to the ESP32 when the module runs on 5 V: it can exceed 3.3 V and damage the pin.

1. Set `#define ZMPT_FITTED 1` in `src/secrets.h` and flash.
2. Serial monitor prints every 5 s: `Mains … V | ADC … mV rms, mid … mV`. `mid` should be about
   1650 mV; otherwise check the wiring. Turn the module's blue pot until the ADC value is about
   300 mV rms at 230 V (which way raises it differs between modules). `CLIP` means the wave is
   cut off: turn it lower.
3. Calibrate once: measure mains with a multimeter, enter the value on the phone page under
   "Mains voltage" → "Calibrate". The board refuses while the wave is under 100 mV rms (ADC
   noise would read as phantom volts with the mains off) or clipped. The factor is saved on the
   board (survives restarts and re-flashing; "Calibration hatao" forgets it). Re-calibrate after
   turning the pot.

Uncalibrated or not-found sensors report 0 V. Under 30 V counts as no mains. Like production,
the board sends `over_voltage` (≥ 270 V) and `under_voltage` (50–180 V) events after 10 s and
`fault_cleared` when it is back to normal. The value shows as "Voltage" on the pole page in the
municipal console.

## DC lamp through a MOSFET (optional)

An N-channel MOSFET (e.g. U50N06A, pins G-D-S from the left with the print facing you) switches a
12/24 V DC lamp. It follows the street light driver: same ON/OFF, dimming (1 kHz PWM) and radar
boost from the phone page and the dashboard. Set `#define MOSFET_FITTED 1` in `src/secrets.h`.

| From                                   | To                            |
| -------------------------------------- | ----------------------------- |
| GPIO 10 (ESP32-S3), GPIO 25 (esp32dev) | 220 ohm, then MOSFET G        |
| 10k                                    | between MOSFET G and GND      |
| MOSFET S                               | DC supply minus and ESP32 GND |
| MOSFET D                               | lamp minus                    |
| DC supply plus                         | lamp plus                     |

DC only, never 230 V AC. A 3.3 V gate does not turn a 50N06 fully on: keep the load to about
1 A, or use a logic-level MOSFET (IRLZ44N, AO3400). A relay, motor or fan needs a 1N4007 across
the load (stripe to plus). Not on the ESP32-C3 bench board.

**Relay module instead of the MOSFET:** same pin (GPIO 10 on ESP32-S3, 25 on esp32dev), set
`RELAY_FITTED=1` and `MOSFET_FITTED=0` (board profile or `secrets.h`). The pin is then plain
ON/OFF, never PWM, so the relay does not chatter: any level above 0 % = ON. Modules marked "low
level trigger" switch on with LOW: set `RELAY_ACTIVE_LOW=1` (if the console says ON and the
relay is off, flip this). The relay contacts may switch 230 V only on a module rated for it and
only with the mains side fully covered.

## Vehicle radar (HLK-LD2451, optional)

The LD2451 is a 24 GHz radar for approaching vehicles (up to 100 m). The bench reads only its OT1
pin, which is HIGH while it reports a vehicle approaching; its UART (distance, speed) is not used.

| LD2451 pin | Connect to                                         |
| ---------- | -------------------------------------------------- |
| 1 VIN      | 5 V (needs > 300 mA: use a 5 V 2 A supply)         |
| 2 GND      | ESP32 GND                                          |
| 3 OT1      | GPIO 27 (esp32dev), GPIO 6 (ESP32-S3), GPIO 1 (C3) |
| 4 TX, 5 RX | not needed                                         |
| 6 OT2      | not connected                                      |

Its pins are 3.3 V level, so no resistors. Set `#define RADAR_FITTED 1` in `src/secrets.h`.

While a vehicle is reported, and for 20 s after the last one, the lamp is raised to at least
`motionBoostPercent` (default 100 %, saved on the board; `set_config` changes it, 0 turns the
boost off). On the bench "auto" is already 100 %, so dim the lamp first (phone page "Driver dim")
to see the boost. Telemetry reports `motionDetected: true` when a vehicle was seen since the last
report, and is sent at once when a vehicle arrives or the boost ends. The phone page shows the
radar state. Range, direction, speed and sensitivity are set with Hi-Link's HLKRadarTool app over
Bluetooth ("LD2451_xxxx").

## LoRa remote control (SX1262, optional, ESP32-S3 only)

A second board ([../lora-p2p-test](../lora-p2p-test)) controls this light over 866 MHz LoRa, with
no gateway and no Wi-Fi needed. Radar, voltage, current, the phone page and MQTT keep working;
LoRa is one more way in. Packets are signed with a shared key, so other LoRa devices cannot switch
the light. Wire format and radio settings: [../lora-p2p-test/README.md](../lora-p2p-test/README.md).

| SX1262 (Core1262-868M) | ESP32-S3                |
| ---------------------- | ----------------------- |
| 3V3 / GND (all four)   | 3V3 / GND (never 5 V)   |
| CLK / MOSI / MISO / CS | GPIO 12 / 11 / 13 / 14  |
| RESET / BUSY / DIO1    | GPIO 21 / 9 / 8         |
| RXEN / TXEN            | GPIO 2 / 1              |
| DIO2                   | not connected           |
| ANT                    | 868 MHz antenna, always |

In `src/secrets.h` set `#define LORA_FITTED 1` and `#define LORA_KEY "<32 hex characters>"` (the
same key as the remote's `secrets.h`). Boot shows `LoRa: ready 866.0 MHz SF10, device <id>`.

Commands from the remote act like MQTT `set_output` without `overrideUntil`: the light keeps the
new state until the next command from any side. `AUTO` = `set_auto` (fail-safe ON 100 %). The radar
still boosts the light, and a LoRa change is also reported over MQTT when the cloud is connected.

### Dashboard over LoRa (`LORA_ONLY`)

With `#define LORA_ONLY 1` this board does not join the router or the broker at all. A bridge
board (`../lora-p2p-test`, env `bridge_s3`) logs in to the broker **as this light** (same
`DEVICE_ID` and EMQX password) and forwards dashboard commands over LoRa, so the cloud sees an
ordinary light. Without `LORA_ONLY` the light and the bridge would keep kicking each other off
the broker. The phone page still works for calibration.

Extra commands the bridge uses: `SET <on 0/1> <dim> <seconds>` (= `set_output`, `seconds` 0 = no
timer), `BOOST <0-100>` (= `set_config motionBoostPercent`), `REBOOT`.
