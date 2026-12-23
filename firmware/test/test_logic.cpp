// PC tests for the edge logic:  g++ -std=c++17 -Wall -o t firmware/test/test_logic.cpp && ./t
#include <cmath>
#include <cstdio>
#include "../sketch/control.h"
#include "../sketch/fridge_model.h"
#include "../sketch/sample_buffer.h"

static int failed = 0, passed = 0;
#define CHECK(c) do { if (c) passed++; else { failed++; printf("FAIL line %d: %s\n", __LINE__, #c); } } while (0)

static Inputs in(float t, uint32_t ms, bool door = false, float lux = 1, bool valid = true) {
  return {t, valid, door, lux, ms};
}

int main() {
  { // hysteresis: on at 6, stays on at 5, off at 4, stays off at 5
    Controller c;
    c.step(in(5, 0));       CHECK(!c.cooling());
    c.step(in(6, 2000));    CHECK(c.cooling());
    c.step(in(5, 4000));    CHECK(c.cooling());
    c.step(in(4, 6000));    CHECK(!c.cooling());
    c.step(in(5, 60000));   CHECK(!c.cooling());
  }
  { // compressor rests 5 s before restarting
    Controller c;
    c.step(in(7, 0)); c.step(in(3.9f, 2000));
    c.step(in(7, 4000));    CHECK(!c.cooling());
    c.step(in(7, 8000));    CHECK(c.cooling());
  }
  { // 2-8 C alarms; exactly 2 and 8 are still allowed
    Controller c;
    c.step(in(8, 0));       CHECK(c.alarms() == 0);
    c.step(in(8.1f, 1));    CHECK(c.alarms() == ALARM_TEMP_HIGH && c.buzzer());
    c.step(in(2, 2));       CHECK(c.alarms() == 0);
    c.step(in(1.9f, 3));    CHECK(c.alarms() == ALARM_TEMP_LOW);
  }
  { // manual OFF is honoured until the medicine is at risk, then AUTO takes over
    Controller c;
    c.setMode(Mode::OFF);
    c.step(in(7.5f, 0));    CHECK(!c.cooling() && c.mode() == Mode::OFF);
    c.step(in(8.2f, 2000)); CHECK(c.cooling() && c.mode() == Mode::AUTO && c.failsafeTripped());
  }
  { // manual ON cannot freeze the fridge
    Controller c;
    c.setMode(Mode::ON);
    c.step(in(3, 0));       CHECK(c.cooling());
    c.step(in(1.9f, 2000)); CHECK(!c.cooling() && c.mode() == Mode::AUTO);
  }
  { // door alarm after 30 s, resets when closed, survives millis() rollover
    Controller c; uint32_t t0 = 0xFFFFFFFF - 10000;
    c.step(in(5, t0, true));          CHECK(c.doorOpen() && !c.buzzer());
    c.step(in(5, t0 + 29000, true));  CHECK(!c.buzzer());
    c.step(in(5, t0 + 30000, true));  CHECK(c.alarms() == ALARM_DOOR);
    c.step(in(5, t0 + 32000, false)); CHECK(c.alarms() == 0);
  }
  { // contact says closed but there is light inside
    Controller c;
    c.step(in(5, 0, false, 200)); CHECK(c.doorOpen());
  }
  { // failed sensor: cooling off, alarm on, even in manual ON
    Controller c; c.setMode(Mode::ON);
    c.step(in(5, 0)); c.step(in(NAN, 2000, false, 1, false));
    CHECK(!c.cooling() && c.alarms() == ALARM_SENSOR);
  }
  { // ring buffer: order, overflow, guarded pop
    SampleBuffer<3> b; Sample s;
    for (uint32_t i = 1; i <= 4; i++) b.push({i, i, 0, 0, 0, 0});
    CHECK(b.size() == 3 && b.lost() == 1);
    CHECK(b.peek(s) && s.seq == 2);
    b.popIf(1); CHECK(b.size() == 3);
    b.popIf(2); CHECK(b.peek(s) && s.seq == 3 && b.size() == 2);
  }
  { // timestamps are back-dated, including across rollover
    CHECK(sampleEpoch(1000000, 60000, 0) == 999940);
    CHECK(sampleEpoch(1000000, 5000, 0xFFFFFFFF - 4999) == 999990);
  }
  { // closed loop, 2 simulated hours: the edge rule alone keeps 2-8 C
    Controller c; FridgeModel m; float lo = 99, hi = -99; int starts = 0; bool prev = false;
    for (uint32_t ms = 0; ms < 7200000; ms += 2000) {
      m.step(2, 5, false, c.cooling(), 0);
      float t = m.temperature(5); c.step(in(t, ms));
      if (t < lo) lo = t;
      if (t > hi) hi = t;
      if (c.cooling() && !prev) starts++;
      prev = c.cooling();
    }
    printf("closed loop 2 h: min %.2f max %.2f, %d cooling cycles\n", lo, hi, starts);
    CHECK(lo > 3.5f && hi < 6.5f && starts > 5);
  }
  { // door left open: 8 C is crossed and cooling cannot win until it closes
    Controller c; FridgeModel m; uint32_t cross = 0;
    for (uint32_t ms = 0; ms < 600000 && !cross; ms += 2000) {
      m.step(2, 5, true, c.cooling(), 0);
      c.step(in(m.temperature(5), ms, true, 300));
      if (c.alarms() & ALARM_TEMP_HIGH) cross = ms;
    }
    printf("door open: 8 C crossed after %u s\n", cross / 1000);
    CHECK(cross > 0);
  }
  printf("%d passed, %d failed\n", passed, failed);
  return failed != 0;
}
