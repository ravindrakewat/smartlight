# LoRa remote and bridge (SX1262 point-to-point, bench)

Controls SmartLight bench boards (`../driver-rgbw-test` with `LORA_FITTED 1`) over 866 MHz LoRa.
No gateway, no LoRaWAN. Two firmwares from one folder:

- **Remote** (`remote_s3`, `remote_esp32`, `src/remote.cpp`): you type commands in the serial
  monitor.
- **Bridge** (`bridge_s3`, `src/bridge.cpp`): connects up to 4 LoRa-only lights to the dashboard
  (Wi-Fi + MQTT on one side, LoRa on the other). See "Bridge" below.
  Not production firmware: production radio is planned as LoRaWAN
  (RAK3172 + IN865 gateway + ChirpStack) in `../../street-light-controller`.

## Setup

1. Wire the SX1262 (Core1262-868M) exactly as on the light (see `../driver-rgbw-test/README.md`,
   "LoRa remote control"). Old ESP32 (esp32dev): CLK 18, MOSI 23, MISO 19, CS 5, RESET 14,
   BUSY 27, DIO1 26, RXEN 32, TXEN 33. Antenna on before power.
2. Copy `src/secrets.example.h` to `src/secrets.h`. Put the **same** `LORA_KEY` as the light and
   the light's `DEVICE_ID` in `LORA_TARGET`.
3. `pio run -e remote_s3 -t upload` (or `remote_esp32`), then open the serial monitor (115200).

## Commands (serial monitor)

| Command      | What it does                                                  |
| ------------ | ------------------------------------------------------------- |
| `ON` / `OFF` | Light on (last level) / off                                   |
| `DIM 0-100`  | Set the level (`DIM 0` = off, the level is kept for `ON`)     |
| `AUTO`       | Back to auto (bench: fail-safe ON 100 %)                      |
| `PING`       | Read the light's state, voltage, current, power, PF and radar |
| `RANGE`      | PING every 5 s for a range walk; type again to stop           |
| `STATS`      | Sent, answered, failed, success %, packet loss %, retries     |
| `TO <id>`    | Talk to another light (saved in flash)                        |
| BOOT button  | Toggle ON / OFF                                               |

Signal guide: RSSI above -100 dBm good, -100 to -115 fair, below -120 dBm or SNR below -10 dB at
the limit.

## Bridge (dashboard over LoRa)

```
Dashboard -> API -> broker (EMQX) --Wi-Fi--> [bridge S3] ~~LoRa~~> [light S3, LORA_ONLY 1]
```

The bridge logs in to the broker once per light, with that light's `DEVICE_ID` and EMQX password,
and speaks MQTT protocol v1 for it. API, dashboard and broker need no change.

| From the cloud                          | Over LoRa         | Back to the cloud                         |
| --------------------------------------- | ----------------- | ----------------------------------------- |
| `set_output` (on, dimPercent, override) | `SET on dim secs` | ack `accepted` + telemetry                |
| `set_auto`                              | `AUTO`            | ack + telemetry                           |
| `set_config` `motionBoostPercent`       | `BOOST n`         | ack + telemetry                           |
| `set_config` `telemetryIntervalSec`     | (bridge only)     | ack; bridge polls at that interval        |
| `reboot`                                | `REBOOT`          | ack                                       |
| `set_schedule`, `ota_update`            | not sent          | ack `rejected`                            |
| every telemetry interval (default 60 s) | `PING`            | telemetry                                 |
| light does not answer (3 tries)         |                   | ack `rejected`; 3 misses = status offline |

Status is retained: `online` once the light answers, `offline` after 3 unanswered polls, and
the Last Will marks every light offline if the bridge drops off the broker. Telemetry reports
`network: "lorawan"` (closest v1 value) and the LoRa RSSI.

Setup:

1. Light: `LORA_FITTED 1` and `LORA_ONLY 1` in `driver-rgbw-test/src/secrets.h`, upload `esp32s3`.
2. Bridge: fill the bridge part of `src/secrets.h` (Wi-Fi, broker, `TENANT_ID`, `BRIDGE_LIGHTS`
   with each light's id and EMQX password), upload `bridge_s3`.
3. The light must be commissioned to a pole in the dashboard, and the cloud's MQTT worker must be
   running.

Limits: 1 to 4 lights per bridge (one TLS connection each), one radio so commands go one at a
time (a missing light can hold the queue ~9 s), a radar change shows on the dashboard at the next
poll, voltage faults are not forwarded yet, Wi-Fi comes from `secrets.h` only.

## Radio settings (both boards, `../common/sl_lora_link/sl_lora_link.h`)

866.0 MHz, SF10, BW 125 kHz, CR 4/5, sync word 0x12, 20 dBm, preamble 8. The SX1262 TCXO is tried
at 1.8 V first, then a plain crystal.

## Wire format (`SL2`)

One text line per packet, signed:

```
remote -> light:  SL2 <deviceId> <counter> <ON|OFF|DIM n|AUTO|PING|SET on dim secs|BOOST n|REBOOT> <tag>
light -> remote:  SL2 <deviceId> <counter> R OK <on 0/1> <output %> <V> <A> <W> <PF> <vehicle 0/1> <rssi> <snr> <manual 0/1> <Wh> <uptime s> <firmware> <tag>
                  SL2 <deviceId> <counter> R ERR <reason> <tag>
```

- `tag` = first 8 bytes of HMAC-SHA256(`LORA_KEY`, everything before ` <tag>`), 16 hex characters.
  Packets with a wrong tag are ignored.
- `counter` must grow. The light applies only a counter above the last one it accepted (saved in
  flash), so a recorded packet cannot be replayed. A retry with the same counter gets the same
  reply without being applied twice.
- A remote whose counter is behind (new board, flash erased) gets `R ERR old <last>` (signed),
  jumps ahead and resends once by itself.
- Packets are signed, not encrypted: anyone can read the light's state, nobody without the key can
  control it.

Limits of this bench link: use one sender per light at a time (remote or bridge; both share the
counter logic and resync, but two active senders keep pushing each other's counter), no
broadcast, replies only to commands (no unsolicited telemetry over LoRa).
