# ColdWatch: pharmacy fridge monitor

An ESP32 watches a medicine fridge that must stay between 2 and 8 °C. It cools and sounds an alarm by itself, even without internet, and sends every reading over MQTT (TLS) to a server with a live dashboard and Telegram alerts.

Team: Ertan Curri (device), Servenay Guc (server)

```
ESP32 (Wokwi)  --MQTT over TLS-->  EMQX Cloud  -->  Node.js server + SQLite  -->  dashboard, Telegram
 sensors, edge rules, buffer  <--  cooling/set  <--      buttons on the dashboard
```

## Try it in one minute (no accounts)

Needs Node.js 22.13 or newer.

```
cd server
npm install
npm run demo
```

Open http://127.0.0.1:3000, login `lunacurri` / `lunacurri123`. This starts a local broker, two software fridges and 24 h of **simulated** history.

## Full setup

1. Broker, logins and access rules: [docs/broker-setup.md](docs/broker-setup.md)
2. Server:
   ```
   cd server
   npm install
   cp .env.example .env      # fill it in
   npm run check             # tests certificate, logins and access rules
   npm start
   ```
3. Device in Wokwi:
   1. Set `MQTT_HOST` in `firmware/sketch/config.h`.
   2. Open https://wokwi.com/projects/new/esp32. In the arrow menu next to the file tabs choose **Upload file(s)** and select everything in `firmware/sketch` **except `secrets.h`**.
   3. Press play. When the Serial Monitor asks for it, type the password of `fridge1`. It is never saved, because free Wokwi projects are public.
4. Optional second node: `npm run device` in `server`.

## What is where

| Path                              | Content                                          |
| --------------------------------- | ------------------------------------------------ |
| `firmware/sketch/sketch.ino`      | control task, Wi-Fi, TLS, MQTT                   |
| `firmware/sketch/control.h`       | edge rules: thermostat, alarms, failsafe         |
| `firmware/sketch/sample_buffer.h` | 3-hour buffer for outages                        |
| `firmware/sketch/fridge_model.h`  | physics that make the simulated sensor realistic |
| `firmware/sketch/diagram.json`    | Wokwi wiring                                     |
| `server/src`                      | MQTT intake, SQLite, alerts, web API             |
| `server/public`                   | dashboard                                        |
| `server/tools`                    | demo, second node, broker check                  |
| `docs`                            | MQTT contract, broker setup, deployment          |

## Tests

```
g++ -std=c++17 -o t firmware/test/test_logic.cpp && ./t     # edge logic
cd server && npm test                                       # server, end to end
```
