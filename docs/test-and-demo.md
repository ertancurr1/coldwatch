# Test and demo script

Run this once as the test and once live. Write what you **really** saw in the last column, take the screenshots, and copy the table into the report.

Before you start: server running, Telegram configured, Wokwi connected, dashboard open next to Wokwi.

| # | Requirement | Do this | Expected | Result |
|---|---|---|---|---|
| 1 | 3+ sensors | Drag the DHT22 and LDR sliders, move the door switch | Four values change on the dashboard within 10 s | |
| 2 | Actuator | Wait until the temperature reaches 6 °C | Relay clicks, blue LED on, dashboard says Running | |
| 3 | MQTT, wildcard | Start `npm run device` | fridge2 appears on the dashboard without a restart | |
| 4 | 24 h storage | Let both run for a day, then choose 24 h | Full chart. CSV download has both fridges' records | |
| 5 | Live dashboard | Compare Wokwi's LCD and the dashboard | Same temperature, plus min, average and max | |
| 6 | Alert | Open the door for about 2 minutes | Telegram: door alert, then above 8 °C. Close it: both alerts end | |
| 7 | Edge rule | Move the Wi-Fi switch to cut, open the door | LCD says OFFLINE, cooling starts, buzzer sounds | |
| 8 | Remote control | Press On, then Auto, on the dashboard | Relay follows. Reload the page: state is still right (retained) | |
| 9 | Security | `npm run check`; open the dashboard in a private window | All OK; login required | |
| A | Extension: offline buffer | Restore Wi-Fi after 5 minutes | `buf` on the LCD falls to 0, the gap in the chart fills in | |
| B | Failsafe | Press Off, open the door | At 8 °C the mode returns to Auto by itself | |

## Questions you should both be able to answer

- Why does the thermostat use two temperatures (4 and 6 °C) and not one?
- What happens to a reading if the broker never acknowledges it?
- Why is the cooling **state** retained but the **command** not?
- What can an attacker do who learns the password of `fridge1`? What can they not do?
- Why does the TLS connection need the correct time?
- Why do the rules run in their own task and not in `loop()`?
