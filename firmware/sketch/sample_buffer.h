// Ring buffer for readings that the broker has not acknowledged yet.
// When it is full, the oldest record is overwritten and counted as lost.
#pragma once
#include <stddef.h>
#include <stdint.h>

struct Sample {
  uint32_t seq;       // record number since boot; lets the server drop duplicates
  uint32_t takenMs;   // millis() at measurement time; turned into real time when sent
  float tempC;        // NAN when the sensor failed
  float humidity;
  float lux;
  uint8_t door;       // 1 = open
};

template <size_t N>
class SampleBuffer {
 public:
  void push(const Sample& s) {
    if (count_ == N) { head_ = (head_ + 1) % N; count_--; lost_++; }
    data_[(head_ + count_) % N] = s;
    count_++;
  }
  bool peek(Sample& out) const {
    if (!count_) return false;
    out = data_[head_];
    return true;
  }
  // Remove the oldest record only if it is still the one that was sent:
  // an overflow may have replaced it while the network call was running.
  void popIf(uint32_t seq) {
    if (count_ && data_[head_].seq == seq) { head_ = (head_ + 1) % N; count_--; }
  }
  size_t size() const { return count_; }
  uint32_t lost() const { return lost_; }

 private:
  Sample data_[N];
  size_t head_ = 0, count_ = 0;
  uint32_t lost_ = 0;
};

// Real time of a sample, from how long ago it was taken. Works for records taken
// before the clock was synchronised, and across the 49-day millis() rollover.
inline uint32_t sampleEpoch(uint32_t nowEpoch, uint32_t nowMs, uint32_t takenMs) {
  return nowEpoch - (nowMs - takenMs) / 1000;
}
