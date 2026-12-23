# Broker setup: EMQX Cloud Serverless (free tier)

HiveMQ Cloud Serverless, the usual free choice, is retired on 31 December 2026 and no longer accepts new clusters. EMQX Serverless offers the same things we need: TLS on port 8883, usernames, access rules, retained messages.

1. Create an account at https://cloud.emqx.com and a **Serverless** deployment. Pick the region nearest to you and leave the **spend limit at 0**, so it can never charge you.
2. On the deployment page copy the **address** (`something.emqxsl.com`).
   - Server: `MQTT_URL=mqtts://something.emqxsl.com:8883` in `server/.env`
   - Device: `MQTT_HOST` in `firmware/sketch/config.h`
3. **Access Control > Authentication > Add**: three users, each with its own long random password (for example from a password manager).

   | Username | Used by |
   |---|---|
   | `server` | the Node.js server |
   | `fridge1` | the ESP32 in Wokwi |
   | `fridge2` | the second node |

4. **Access Control > Authorization > Add**, tab **Username**:

   | Username | Topic | Action | Permission |
   |---|---|---|---|
   | `fridge1` | `curri/team1/pharmacy/fridge1/#` | Publish | Allow |
   | `fridge1` | `curri/team1/pharmacy/fridge1/cooling/set` | Subscribe | Allow |
   | `fridge2` | `curri/team1/pharmacy/fridge2/#` | Publish | Allow |
   | `fridge2` | `curri/team1/pharmacy/fridge2/cooling/set` | Subscribe | Allow |
   | `server` | `curri/team1/#` | Subscribe | Allow |
   | `server` | `curri/team1/+/+/cooling/set` | Publish | Allow |

   Then tab **All Users**: topic `#`, Publish & Subscribe, **Deny**. Username rules are checked first, so this blocks everything not listed above.
5. Run `npm run check` in `server`. Every line must say OK.

If the check reports an unknown certificate, download the CA certificate from the deployment page. Set `MQTT_CA_FILE` to it and paste its text into `firmware/sketch/certs.h`, as the check explains.

Limits of the free tier that matter here: 1 GB of traffic and 1 million session minutes a month, 10 published messages per second per client (the device replays its buffer at 8 per second), and messages for a disconnected server are kept for at most 2 hours or 1000 messages, about 20 minutes with two fridges.
