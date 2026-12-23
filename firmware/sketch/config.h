// ColdWatch device configuration. Nothing in this file is secret.
#pragma once
#include <stdint.h>

// ---- Identity and MQTT topic tree: curri/team1/<site>/<device>/<quantity> ----
#define DEVICE_ID   "fridge1"
#define TOPIC_BASE  "curri/team1/pharmacy/" DEVICE_ID
#define FW_VERSION  "1.0.0"

// ---- Broker (EMQX Cloud Serverless). Host name comes from the deployment page. ----
#define MQTT_HOST   "o4fecd1b.aka.eu-central-1.emqxsl.com"
#define MQTT_PORT   8883              // MQTT over TLS only
#define MQTT_USER   DEVICE_ID         // one credential per device
// The password is NOT here. Either type it in the Serial Monitor at boot
// (use this on the free Wokwi plan, where projects are public),
// or create secrets.h from secrets.example.h (git-ignored) for real hardware.

// ---- Wi-Fi: Wokwi's virtual access point. Real hardware: set it in secrets.h ----
#define WIFI_SSID_DEFAULT "Wokwi-GUEST"
#define WIFI_PASS_DEFAULT ""
#define WIFI_CHANNEL      6           // skips the scan, so Wokwi connects faster

// 1 = add the fridge physics model on top of the sensor values (Wokwi).
// 0 = report raw sensor values (real hardware).
#define SIMULATE_FRIDGE 1

// ---- Pins ----
constexpr int PIN_DHT     = 15;   // DHT22 data                       (digital)
constexpr int PIN_LDR     = 34;   // LDR module AO, ADC1: ADC2 is unusable with Wi-Fi (analog)
constexpr int PIN_DOOR    = 27;   // door contact to GND: LOW = closed (digital)
constexpr int PIN_NETCUT  = 26;   // demo switch: HIGH = pretend Wi-Fi is down
constexpr int PIN_COOLING = 25;   // relay that powers the compressor
constexpr int PIN_BUZZER  = 33;
constexpr int PIN_ALARM   = 32;   // red LED

// ---- Timing ----
constexpr uint32_t CONTROL_PERIOD_MS   = 2000;    // read sensors + run edge rules (DHT22 limit: 0.5 Hz)
constexpr uint32_t TELEMETRY_PERIOD_MS = 10000;   // one record every 10 s
constexpr uint32_t REPLAY_GAP_MS       = 500;     // 4 messages per 0.5 s: below EMQX Serverless' 10 per second
constexpr size_t   BUFFER_CAPACITY     = 1080;    // 1080 x 10 s = 3 hours without a connection
