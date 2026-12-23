// Simple fridge physics for the simulator. In Wokwi the DHT22 value only changes when
// you drag its slider, so this model adds the drift a real cabinet would show:
//   cabinet temperature = slider value + drift
// Drift rises with heat leaking in (faster with the door open) and falls while cooling.
// Rates are sped up so a full cooling cycle takes minutes, not an hour.
#pragma once

class FridgeModel {
 public:
  static constexpr float ROOM_C      = 22.0f;
  static constexpr float LEAK_CLOSED = 0.0006f;  // per second
  static constexpr float LEAK_OPEN   = 0.0040f;
  static constexpr float COOLING     = 0.035f;   // C per second

  // noise: random number in [-1, 1]
  void step(float dt, float sensorC, bool doorOpen, bool cooling, float noise) {
    float cabinet = sensorC + drift_;
    float k = doorOpen ? LEAK_OPEN : LEAK_CLOSED;
    drift_ += dt * ((ROOM_C - cabinet) * k - (cooling ? COOLING : 0.0f));
    humDrift_ += dt * ((doorOpen ? 20.0f : 0.0f) - humDrift_) * 0.02f;  // moist room air
    noise_ = noise;
  }
  float temperature(float sensorC) const { return sensorC + drift_ + noise_ * 0.06f; }
  float humidity(float sensorH) const {
    float h = sensorH + humDrift_ + noise_ * 0.5f;
    return h < 0 ? 0 : h > 100 ? 100 : h;
  }
  // Room light enters while the door is open.
  static float light(float sensorLux, bool doorOpen) { return sensorLux + (doorOpen ? 300.0f : 0.0f); }

 private:
  float drift_ = 0, humDrift_ = 0, noise_ = 0;
};
