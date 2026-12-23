import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AlertEngine } from '../src/alerts.js';
import { loadConfig } from '../src/config.js';
import { parseMessage } from '../src/contract.js';
import { openDb } from '../src/db.js';

const R = 'curri/team1', T = 1_800_000_000;
const parse = (t, p) => parseMessage(R, `${R}/${t}`, Buffer.from(typeof p === 'string' ? p : JSON.stringify(p)), T);
const good = { v: 5, u: 'C', ts: T, boot: 1, seq: 1 };

test('accepts a valid reading', () => {
  assert.deepEqual(parse('pharmacy/fridge1/temperature', good),
    { kind: 'reading', device: 'pharmacy/fridge1', metric: 'temperature', value: 5, ts: T, boot: 1, seq: 1 });
});
test('accepts the exact text the ESP32 firmware prints', () => {
  const line = '{"v":5.12,"u":"C","ts":1800000000,"boot":4294967295,"seq":7}';
  assert.equal(parse('pharmacy/fridge1/temperature', line).value, 5.12);
  const state = '{"mode":"AUTO","on":true,"failsafe":false,"alarms":["TEMP_HIGH"],"ts":1800000000}';
  assert.deepEqual(parse('pharmacy/fridge1/cooling/state', state).alarms, ['TEMP_HIGH']);
  assert.equal(parse('pharmacy/fridge1/status', '{"online":true,"fw":"1.0.0","boot":1}').online, true);
});
test('rejects malformed and hostile messages', () => {
  for (const bad of [{ ...good, v: 'x' }, { ...good, v: 500 }, { ...good, ts: T + 9999 }, { ...good, ts: T - 8 * 86400 }, { v: 5 }, 'not json', 'null'])
    assert.equal(parse('pharmacy/fridge1/temperature', bad), null);
  assert.equal(parse('pharmacy/fridge1/constructor', good), null);
  assert.equal(parse('pharmacy/<script>/temperature', good), null);
  assert.equal(parse('pharmacy/fridge1/temperature', JSON.stringify({ ...good, pad: 'x'.repeat(2000) })), null);
});
test('database ignores duplicates and computes min/max/average', () => {
  const db = openDb(':memory:'), r = { device: 'a/b', metric: 'temperature', boot: 1 };
  assert.equal(db.addReading({ ...r, seq: 1, ts: T, value: 4 }, T), true);
  assert.equal(db.addReading({ ...r, seq: 1, ts: T, value: 4 }, T), false);
  db.addReading({ ...r, seq: 2, ts: T + 10, value: 6 }, T);
  const s = db.stats('a/b', 'temperature', T - 1);
  assert.deepEqual([s.min, s.max, s.avg, s.n], [4, 6, 5, 2]);
});
test('temperature alert opens once and closes with a margin', () => {
  const e = new AlertEngine(), go = (value, ts) => e.reading({ device: 'd', metric: 'temperature', value, ts }).map((a) => `${a.type} ${a.rule}`);
  assert.deepEqual(go(8.0, 1), []);
  assert.deepEqual(go(8.1, 2), ['open TEMP_HIGH']);
  assert.deepEqual(go(9, 3), []);
  assert.deepEqual(go(7.9, 4), []);
  assert.deepEqual(go(7.6, 5), ['close TEMP_HIGH']);
  assert.deepEqual(go(1.9, 6), ['open TEMP_LOW']);
  assert.deepEqual(go(20, 5), [], 'older readings are ignored');
});
test('door alert after 30 s of measured time', () => {
  const e = new AlertEngine(), go = (value, ts) => e.reading({ device: 'd', metric: 'door', value, ts }).map((a) => a.type);
  assert.deepEqual([go(1, 0), go(1, 20), go(1, 30), go(0, 40)], [[], [], ['open'], ['close']]);
});
test('a restart does not notify again for an alert that is still open', () => {
  const e = new AlertEngine([{ device: 'd', rule: 'TEMP_HIGH' }]);
  assert.deepEqual(e.reading({ device: 'd', metric: 'temperature', value: 9, ts: 1 }), []);
});
test('refuses unsafe configuration', () => {
  const ok = { MQTT_URL: 'mqtts://x:8883', MQTT_USER: 'u', MQTT_PASSWORD: 'p', DASH_PASSWORD: 'long-enough-pw' };
  assert.ok(loadConfig(ok));
  assert.throws(() => loadConfig({ ...ok, MQTT_URL: 'mqtt://broker.example.com:1883' }), /TLS/);
  assert.throws(() => loadConfig({ ...ok, DASH_PASSWORD: 'admin' }), /12/);
});
