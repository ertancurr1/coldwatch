# MQTT contract

The device and the server only share this page. Change it together.

Topic tree: `curri/team1/<site>/<device>/<quantity>`

| Topic (after `curri/team1/pharmacy/fridge1`) | Sender | QoS | Retained | Payload |
|---|---|---|---|---|
| `/temperature` `/humidity` `/light` `/door` | device | 1 | no | `{"v":5.12,"u":"C","ts":1800000000,"boot":123,"seq":7}` |
| `/cooling/state` | device | 1 | **yes** | `{"mode":"AUTO","on":true,"failsafe":false,"alarms":[],"ts":1800000000}` |
| `/cooling/set` | server | 1 | no | `{"mode":"AUTO"}`, `"ON"` or `"OFF"` |
| `/status` | device, or the broker as last will | 1 | **yes** | `{"online":true}` / `{"online":false}` |

- `ts`: UTC seconds when the value was **measured**, not sent.
- `boot` + `seq`: random number per start plus a counter. Together they identify a record, so a repeated delivery is ignored.
- `door`: 1 = open.

Server subscriptions (wildcards): `curri/team1/+/+/+` and `curri/team1/+/+/cooling/state`. A new fridge appears on the dashboard without any change to the server.

## Why QoS 1

- QoS 0 can lose a record silently, which leaves a hole in a medicine log.
- QoS 1 gives an acknowledgement (PUBACK). The device deletes a record from its buffer only after it. A rare duplicate is harmless, because the database has a unique key.
- QoS 2 needs four packets instead of two to prevent duplicates that are already handled.

## Why commands are not retained

A retained or queued "ON" could be executed hours later, when a device reconnects. Only the **state** is retained, so a dashboard that opens later sees the truth at once. For the same reason the device uses a clean session, while the server uses a persistent one: after a short restart it still receives the queued readings.
