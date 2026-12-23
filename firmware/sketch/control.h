// Edge rules. Plain C++ with no Arduino or network code, so the same logic
// is unit-tested on a PC (firmware/test) and keeps working when Wi-Fi is down.
#pragma once
#include <stdint.h>

enum class Mode : uint8_t { AUTO, ON, OFF };

enum Alarm : uint8_t {
  ALARM_TEMP_HIGH = 1 << 0,
  ALARM_TEMP_LOW  = 1 << 1,
  ALARM_DOOR      = 1 << 2,
  ALARM_SENSOR    = 1 << 3,
};

struct Limits {
  float coolOnC    = 6.0f;      // AUTO: start cooling at or above this
  float coolOffC   = 4.0f;      // AUTO: stop cooling at or below this
  float safeMinC   = 2.0f;      // required storage range is 2-8 C
  float safeMaxC   = 8.0f;
  float doorLux    = 50.0f;     // light inside a "closed" fridge = door is ajar
  uint32_t doorAlarmMs = 30000; // door may be open this long before the buzzer
  uint32_t minOffMs    = 5000;  // compressor rest time (about 3 minutes on a real one)
};

struct Inputs {
  float tempC;
  bool  tempValid;
  bool  doorContactOpen;
  float lux;
  uint32_t nowMs;
};

class Controller {
 public:
  explicit Controller(Limits l = Limits()) : lim_(l) {}

  void setMode(Mode m) { mode_ = m; failsafe_ = false; }
  Mode mode() const { return mode_; }
  bool cooling() const { return cooling_; }
  uint8_t alarms() const { return alarms_; }
  bool buzzer() const { return alarms_ != 0; }
  bool doorOpen() const { return doorOpen_; }
  bool failsafeTripped() const { return failsafe_; }

  void step(const Inputs& in) {
    // 1. Door: open if the contact says so, OR if there is light inside.
    //    The second sensor catches a stuck contact and a door left ajar.
    doorOpen_ = in.doorContactOpen || in.lux > lim_.doorLux;
    if (!doorOpen_) doorTiming_ = false;
    else if (!doorTiming_) { doorTiming_ = true; doorSince_ = in.nowMs; }

    // 2. Alarms
    alarms_ = 0;
    if (!in.tempValid) alarms_ |= ALARM_SENSOR;
    else {
      if (in.tempC > lim_.safeMaxC) alarms_ |= ALARM_TEMP_HIGH;
      if (in.tempC < lim_.safeMinC) alarms_ |= ALARM_TEMP_LOW;
    }
    if (doorTiming_ && in.nowMs - doorSince_ >= lim_.doorAlarmMs) alarms_ |= ALARM_DOOR;

    // 3. Failsafe: a manual command may never push the medicine out of range.
    if ((mode_ == Mode::OFF && (alarms_ & ALARM_TEMP_HIGH)) ||
        (mode_ == Mode::ON  && (alarms_ & ALARM_TEMP_LOW))) {
      mode_ = Mode::AUTO;
      failsafe_ = true;
    }

    // 4. Cooling decision. A blind fridge stays off: freezing ruins vaccines for good.
    bool want = cooling_;
    if (!in.tempValid) want = false;
    else if (mode_ == Mode::ON)  want = true;
    else if (mode_ == Mode::OFF) want = false;
    else if (in.tempC >= lim_.coolOnC)  want = true;   // hysteresis: between
    else if (in.tempC <= lim_.coolOffC) want = false;  // 4 and 6 C keep the last state

    // 5. Compressor protection: rest before restarting.
    if (want && !cooling_ && hasStopped_ && in.nowMs - stoppedAt_ < lim_.minOffMs) want = false;
    if (!want && cooling_) { stoppedAt_ = in.nowMs; hasStopped_ = true; }
    cooling_ = want;
  }

 private:
  Limits lim_;
  Mode mode_ = Mode::AUTO;
  bool cooling_ = false, doorOpen_ = false, doorTiming_ = false;
  bool hasStopped_ = false, failsafe_ = false;
  uint32_t doorSince_ = 0, stoppedAt_ = 0;
  uint8_t alarms_ = 0;
};
