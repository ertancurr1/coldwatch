// End-to-end: virtual fridge -> broker with logins -> server -> database -> web API, and back.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import mqtt from 'mqtt';
import { startCore } from '../src/core.js';
import { openDb } from '../src/db.js';
import { createWeb } from '../src/web.js';
import { startBroker } from '../tools/local-broker.js';
import { VirtualFridge } from '../tools/virtual-fridge.js';

const D = 'pharmacy/fridge2';
const quiet = { log() {}, warn() {}, error() {} };
const sent = [];
let b, db, core, web, f, base, url;
const now = () => Math.floor(Date.now() / 1000);
const until = async (fn, what) => {
  for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail(`timeout: ${what}`);
};
const auth = { authorization: 'Basic ' + Buffer.from('admin:a-long-password').toString('base64') };
const post = (mode, headers = auth) => fetch(`${base}/api/cooling`, {
  method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ device: D, mode }) });
const count = () => db.stats(D, 'temperature', 0).n;

before(async () => {
  b = await startBroker({ server: 's', fridge1: 'one', fridge2: 'two' });
  url = `mqtt://127.0.0.1:${b.port}`;
  const cfg = { mqttUrl: url, mqttUser: 'server', mqttPassword: 's', root: 'curri/team1', dashUser: 'admin', dashPassword: 'a-long-password' };
  db = openDb(':memory:');
  core = startCore({ cfg, db, notify: async (m) => { sent.push(m); }, log: quiet });
  web = createWeb({ cfg, db, core }).listen(0, '127.0.0.1');
  await new Promise((r) => web.once('listening', r));
  base = `http://127.0.0.1:${web.address().port}`;
  await until(() => core.client.connected, 'server connects');
  f = new VirtualFridge({ url, username: 'fridge2', password: 'two', name: 'fridge2' });
  f.connect();
  await until(() => f.client.connected, 'device connects');
});
after(async () => { await f.stop(); await core.stop(); web.closeAllConnections(); web.close(); await b.stop(); });

test('readings travel from device to database and API', async () => {
  f.record(now() - 200);
  await until(() => count() === 1, 'reading stored');
  const s = await (await fetch(`${base}/api/snapshot`, { headers: auth })).json();
  assert.equal(s.devices[0].id, D);
  assert.equal(s.devices[0].online, true);
  assert.ok(Math.abs(s.devices[0].latest.temperature.value - 5) < 0.2);
});
test('dashboard needs a login', async () => {
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await post('ON', {})).status, 401);
  assert.equal((await fetch(base, { headers: auth })).status, 200);
});
test('command reaches the actuator and the state comes back retained', async () => {
  assert.equal((await post('ON')).status, 202);
  await until(() => f.cooling && core.snapshot().devices[0].state?.mode === 'ON', 'state confirmed');
  const c = await mqtt.connectAsync(url, { username: 'server', password: 's' });
  const got = new Promise((r) => c.on('message', (_t, p, pkt) => r([JSON.parse(p).mode, pkt.retain])));
  c.subscribe('curri/team1/+/+/cooling/state');
  assert.deepEqual(await got, ['ON', true]);
  await c.endAsync();
  assert.equal((await post('MAX')).status, 400);
  await post('AUTO');
  await until(() => f.mode === 'AUTO', 'auto again');
});
test('threshold alert is sent once and closed once', async () => {
  f.temp = 9; f.record(now() - 150); f.record(now() - 140);
  await until(() => db.alerts(D).length === 1, 'alert stored');
  f.temp = 5; f.record(now() - 130);
  await until(() => db.alerts(D)[0].closed, 'alert closed');
  assert.equal(sent.filter((m) => m.includes('above 8')).length, 1);
});
test('network outage: edge rule works, data is buffered and replayed with original times', async () => {
  const n = count();
  f.cutNetwork();
  await until(() => core.snapshot().devices[0].online === false, 'last will received');
  assert.equal((await post('ON')).status, 409, 'commands are refused while offline');
  f.temp = 6.5; f.step(2, now());
  assert.equal(f.cooling, true, 'cooling starts without a network');
  const t0 = now() - 120;
  for (let i = 0; i < 12; i++) f.record(t0 + i * 10);
  assert.equal(count(), n);
  f.connect();
  await until(() => count() === n + 12, 'buffer replayed');
  assert.equal(f.queue.length, 0);
  assert.equal(db.history(D, 'temperature', t0, 10).filter((p) => p.t >= t0 - 10).length >= 12, true);
  assert.ok(sent.some((m) => m.includes('lost its connection')) && sent.some((m) => m.includes('online again')));
});
test('broker rejects a wrong password and cross-device publishing', async () => {
  await assert.rejects(mqtt.connectAsync(url, { username: 'fridge2', password: 'wrong', reconnectPeriod: 0 }));
  const evil = await mqtt.connectAsync(url, { username: 'fridge1', password: 'one', reconnectPeriod: 0 });
  evil.on('error', () => {});
  const n = count();
  evil.publish(`curri/team1/${D}/temperature`, JSON.stringify({ v: 5, u: 'C', ts: now(), boot: 9, seq: 9 }));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(count(), n);
  evil.end(true);
});
