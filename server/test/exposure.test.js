import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';

function measure(rows, since = 100, until = 200) {
  const db = openDb(':memory:');
  try {
    rows.forEach(([ts, value, device = 'pharmacy/fridge2', metric = 'temperature'], seq) =>
      db.addReading({ device, metric, ts, value, boot: 1, seq }, ts));
    const result = db.exposure('pharmacy/fridge2', since, until);
    return { ...result };
  } finally {
    db.close();
  }
}

test('counts elapsed warm and cold intervals, not boundary temperatures', () => {
  assert.deepEqual(measure([[100, 8.1], [110, 2], [120, 1.9], [140, 8], [150, 5]]),
    { outsideSeconds: 30, observedSeconds: 50 });
});

test('clips to the requested window and ignores gaps and future readings', () => {
  assert.deepEqual(measure([[90, 9], [110, 5], [160, 9], [170, 5], [210, 9]]),
    { outsideSeconds: 20, observedSeconds: 20 });
});

test('one sample or no samples does not imply a safe period', () => {
  assert.deepEqual(measure([[100, 9]]), { outsideSeconds: 0, observedSeconds: 0 });
  assert.deepEqual(measure([]), { outsideSeconds: 0, observedSeconds: 0 });
});

test('does not double count equal timestamps, other metrics or other fridges', () => {
  assert.deepEqual(measure([[100, 5], [100, 9], [110, 5],
    [105, 9, 'pharmacy/fridge1'], [105, 99, 'pharmacy/fridge2', 'humidity']]),
    { outsideSeconds: 10, observedSeconds: 10 });
});
