// ColdWatch: pharmacy fridge monitor (ESP32, Arduino framework)
//
// Two jobs run side by side:
//   controlTask()  reads sensors and runs the safety rules every 2 s. Never touches the network.
//   loop()         Wi-Fi, clock, TLS, MQTT. May block for seconds without delaying the rules.
// They share the controller and the sample buffer, protected by one mutex.

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <MQTT.h>               // 256dpi/arduino-mqtt: can PUBLISH with QoS 1 (PubSubClient cannot)
#include <ArduinoJson.h>
#include <DHT.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

#include "config.h"
#if __has_include("secrets.h")
#include "secrets.h"
#endif
#include "certs.h"
#include "control.h"
#include "sample_buffer.h"
#include "fridge_model.h"

#ifndef WIFI_SSID
#define WIFI_SSID WIFI_SSID_DEFAULT
#define WIFI_PASS WIFI_PASS_DEFAULT
#endif
#ifndef MQTT_PASSWORD
#define MQTT_PASSWORD ""
#endif

DHT dht(PIN_DHT, DHT22);
LiquidCrystal_I2C lcd(0x27, 16, 2);
WiFiClientSecure net;
MQTTClient mqtt(512);

// ---- State shared by both tasks (guarded by lock) ----
SemaphoreHandle_t lock;
Controller controller;
SampleBuffer<BUFFER_CAPACITY> buffer;
bool statePending = true;                 // cooling/state must be (re)published
volatile bool mqttOnline = false;         // for the LCD only

struct Guard {
  Guard() { xSemaphoreTake(lock, portMAX_DELAY); }
  ~Guard() { xSemaphoreGive(lock); }
};

String mqttPassword = MQTT_PASSWORD;
uint32_t bootId;

// ======================= Control task (the edge) =======================

float readLux() {
  // LDR module: 10k pull-up, LDR to GND, so the voltage falls as light rises.
  float ratio = constrain(analogRead(PIN_LDR), 1, 4094) / 4095.0f;
  float ohms = 10000.0f * ratio / (1.0f - ratio);
  return powf(50e3f * powf(10.0f, 0.7f) / ohms, 1.0f / 0.7f);   // gamma 0.7, 50k at 10 lux
}

void showOnLcd(float t, float h, bool valid, Mode mode, bool cooling, uint8_t alarms, size_t waiting) {
  char a[17], b[17];
  const char* m = mode == Mode::AUTO ? "AUTO" : mode == Mode::ON ? "ON" : "OFF";
  if (valid) snprintf(a, sizeof a, "%.1fC %.0f%% %s%s", t, h, m, cooling ? "*" : "");
  else       snprintf(a, sizeof a, "SENSOR FAULT");
  if (alarms & ALARM_TEMP_HIGH)     snprintf(b, sizeof b, "! TOO WARM");
  else if (alarms & ALARM_TEMP_LOW) snprintf(b, sizeof b, "! TOO COLD");
  else if (alarms & ALARM_DOOR)     snprintf(b, sizeof b, "! CLOSE DOOR");
  else snprintf(b, sizeof b, "%s buf:%u", mqttOnline ? "online" : "OFFLINE", (unsigned)waiting);
  char line[17];
  snprintf(line, sizeof line, "%-16s", a); lcd.setCursor(0, 0); lcd.print(line);
  snprintf(line, sizeof line, "%-16s", b); lcd.setCursor(0, 1); lcd.print(line);
}

void controlTask(void*) {
  FridgeModel model;
  uint32_t seq = 0, lastSample = 0;
  bool first = true, lastDoor = false, lastCooling = false;
  uint8_t lastAlarms = 0;
  Mode lastMode = Mode::AUTO;
  TickType_t wake = xTaskGetTickCount();

  for (;;) {
    float t = dht.readTemperature();
    float h = dht.readHumidity();
    bool valid = !isnan(t) && !isnan(h);
    bool contactOpen = digitalRead(PIN_DOOR) == HIGH;
    float lux = readLux();

#if SIMULATE_FRIDGE
    if (valid) {
      bool ajar = contactOpen || lux > Limits().doorLux;
      model.step(CONTROL_PERIOD_MS / 1000.0f, t, ajar, lastCooling, random(-1000, 1001) / 1000.0f);
      t = model.temperature(t);
      h = model.humidity(h);
    }
    lux = FridgeModel::light(lux, contactOpen);
#endif

    uint32_t now = millis();
    bool cooling, buzzer; uint8_t alarms; Mode mode; size_t waiting;
    {
      Guard g;
      controller.step({t, valid, contactOpen, lux, now});
      cooling = controller.cooling(); buzzer = controller.buzzer();
      alarms = controller.alarms();   mode = controller.mode();
      bool door = controller.doorOpen();

      if (cooling != lastCooling || alarms != lastAlarms || mode != lastMode) statePending = true;
      // One record every 10 s, plus one immediately when the door moves.
      if (first || now - lastSample >= TELEMETRY_PERIOD_MS || door != lastDoor) {
        buffer.push({++seq, now, valid ? t : NAN, valid ? h : NAN, lux, (uint8_t)door});
        lastSample = now;
      }
      waiting = buffer.size();
      first = false; lastDoor = door; lastCooling = cooling; lastAlarms = alarms; lastMode = mode;
    }

    digitalWrite(PIN_COOLING, cooling);
    digitalWrite(PIN_ALARM, buzzer);
    if (buzzer) tone(PIN_BUZZER, 2000, 400);   // short beep on each cycle
    showOnLcd(t, h, valid, mode, cooling, alarms, waiting);
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(CONTROL_PERIOD_MS));
  }
}

// ======================= Network (loop) =======================

bool clockReady() { return time(nullptr) > 1700000000; }

void onCommand(String& topic, String& payload) {
  JsonDocument doc;
  const char* m = deserializeJson(doc, payload) ? nullptr : doc["mode"].as<const char*>();
  Mode mode;
  if (m && !strcmp(m, "AUTO"))     mode = Mode::AUTO;
  else if (m && !strcmp(m, "ON"))  mode = Mode::ON;
  else if (m && !strcmp(m, "OFF")) mode = Mode::OFF;
  else { Serial.println("[cmd] ignored, unknown payload"); return; }
  Guard g;
  controller.setMode(mode);
  statePending = true;                    // confirm even if nothing changed
  Serial.printf("[cmd] mode %s\n", m);
}

bool publishState() {
  JsonDocument doc;
  {
    Guard g;
    if (!statePending) return true;
    Mode m = controller.mode();
    doc["mode"] = m == Mode::AUTO ? "AUTO" : m == Mode::ON ? "ON" : "OFF";
    doc["on"] = controller.cooling();
    doc["failsafe"] = controller.failsafeTripped();
    JsonArray a = doc["alarms"].to<JsonArray>();
    uint8_t f = controller.alarms();
    if (f & ALARM_TEMP_HIGH) a.add("TEMP_HIGH");
    if (f & ALARM_TEMP_LOW)  a.add("TEMP_LOW");
    if (f & ALARM_DOOR)      a.add("DOOR_OPEN");
    if (f & ALARM_SENSOR)    a.add("SENSOR_FAULT");
    statePending = false;
  }
  doc["ts"] = (uint32_t)time(nullptr);
  char out[256];
  serializeJson(doc, out);
  if (mqtt.publish(TOPIC_BASE "/cooling/state", out, true, 1)) return true;   // retained, QoS 1
  Guard g;
  statePending = true;
  return false;
}

bool publishMetric(const char* name, const char* unit, float value, const Sample& s, uint32_t ts) {
  if (isnan(value)) return true;          // a failed sensor sends nothing, never a fake number
  char topic[96], out[160];
  snprintf(topic, sizeof topic, TOPIC_BASE "/%s", name);
  snprintf(out, sizeof out, "{\"v\":%.2f,\"u\":\"%s\",\"ts\":%lu,\"boot\":%lu,\"seq\":%lu}",
           value, unit, (unsigned long)ts, (unsigned long)bootId, (unsigned long)s.seq);
  return mqtt.publish(topic, out, false, 1);   // returns true only after the broker's PUBACK
}

// Send the oldest waiting record. It leaves the buffer only after all four messages are acknowledged.
void sendOneSample() {
  static uint32_t lastSent = 0;
  if (millis() - lastSent < REPLAY_GAP_MS) return;
  Sample s; size_t left;
  { Guard g; if (!buffer.peek(s)) return; }
  lastSent = millis();
  uint32_t ts = sampleEpoch(time(nullptr), millis(), s.takenMs);
  bool ok = publishMetric("temperature", "C", s.tempC, s, ts) &&
            publishMetric("humidity", "%", s.humidity, s, ts) &&
            publishMetric("light", "lx", s.lux, s, ts) &&
            publishMetric("door", "open", s.door, s, ts);
  if (!ok) { Serial.println("[mqtt] not acknowledged, record kept"); mqtt.disconnect(); return; }
  { Guard g; buffer.popIf(s.seq); left = buffer.size(); }
  Serial.printf("[tx] #%lu %.2fC %.1f%% %.0flx door=%u waiting=%u\n", (unsigned long)s.seq,
                s.tempC, s.humidity, s.lux, s.door, (unsigned)left);
}

// Lets you type the broker password in the Serial Monitor, so it is never saved in a public project.
bool havePassword() {
  static bool asked = false;
  static String typed;
  if (mqttPassword.length()) return true;
  if (!asked) { Serial.println("\n>>> Type the MQTT password for " MQTT_USER " and press Enter:"); asked = true; }
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (typed.length()) { mqttPassword = typed; typed = ""; Serial.println("[mqtt] password received"); return true; }
    } else typed += c;
  }
  return false;
}

bool ensureWifi() {
  static bool started = false, wasUp = false;
  if (digitalRead(PIN_NETCUT) == HIGH) {              // demo: outage switch
    if (started) { mqtt.disconnect(); WiFi.disconnect(true); started = false; Serial.println("[wifi] cut by switch"); }
    wasUp = false;
    return false;
  }
  if (!started) {
    WiFi.mode(WIFI_STA);
    if (!strcmp(WIFI_SSID, "Wokwi-GUEST")) WiFi.begin(WIFI_SSID, WIFI_PASS, WIFI_CHANNEL);
    else WiFi.begin(WIFI_SSID, WIFI_PASS);
    started = true;
  }
  bool up = WiFi.status() == WL_CONNECTED;            // the ESP32 core reconnects by itself
  if (up && !wasUp) {
    Serial.printf("[wifi] connected, IP %s\n", WiFi.localIP().toString().c_str());
    configTime(0, 0, "pool.ntp.org", "time.google.com");   // TLS needs the right time
  }
  wasUp = up;
  return up;
}

bool ensureMqtt() {
  static uint32_t nextTry = 0, wait = 1000;
  if (mqtt.connected()) return true;
  mqttOnline = false;
  if (!clockReady() || !havePassword() || (int32_t)(millis() - nextTry) < 0) return false;

  Serial.print("[mqtt] connecting over TLS... ");
  if (!mqtt.connect("coldwatch-" DEVICE_ID, MQTT_USER, mqttPassword.c_str())) {
    Serial.printf("failed (error %d, code %d), next try in %lu s\n",
                  mqtt.lastError(), mqtt.returnCode(), (unsigned long)wait / 1000);
    if (mqtt.returnCode() == 4 || mqtt.returnCode() == 5)  Serial.println("[mqtt] wrong user or password: restart and type it again");
    nextTry = millis() + wait;
    wait = min<uint32_t>(wait * 2, 60000);            // back off, do not hammer the broker
    return false;
  }
  Serial.println("connected");
  wait = 1000;
  mqtt.subscribe(TOPIC_BASE "/cooling/set", 1);
  char st[96];
  snprintf(st, sizeof st, "{\"online\":true,\"fw\":\"%s\",\"boot\":%lu}", FW_VERSION, (unsigned long)bootId);
  mqtt.publish(TOPIC_BASE "/status", st, true, 1);
  { Guard g; statePending = true; }
  mqttOnline = true;
  return true;
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_DOOR, INPUT_PULLUP);
  pinMode(PIN_NETCUT, INPUT_PULLUP);
  pinMode(PIN_COOLING, OUTPUT);
  pinMode(PIN_ALARM, OUTPUT);
  dht.begin();
  lcd.init();
  lcd.backlight();
  bootId = esp_random();
  lock = xSemaphoreCreateMutex();

  // The fridge is protected from the first second, before any network exists.
  xTaskCreatePinnedToCore(controlTask, "control", 6144, nullptr, 2, nullptr, 1);

  net.setCACert(ROOT_CAS);                            // verify the broker, never setInsecure()
  mqtt.begin(MQTT_HOST, MQTT_PORT, net);
  mqtt.setOptions(30, true, 8000);                    // keep-alive 30 s, clean session, 8 s timeout
  mqtt.setWill(TOPIC_BASE "/status", "{\"online\":false}", true, 1);
  mqtt.onMessage(onCommand);
  Serial.println("ColdWatch " FW_VERSION " - device " DEVICE_ID);
}

void loop() {
  if (ensureWifi() && ensureMqtt()) {
    mqtt.loop();
    if (publishState()) sendOneSample();
  } else {
    mqttOnline = false;
  }
  delay(20);
}
