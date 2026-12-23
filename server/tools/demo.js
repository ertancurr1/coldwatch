// npm run demo: the whole system on this computer, no accounts needed.
// It fills 24 h of SIMULATED history first. Do not present this as a real 24-hour test.
import { startCore } from '../src/core.js';
import { openDb } from '../src/db.js';
import { createWeb } from '../src/web.js';
import { startBroker } from './local-broker.js';
import { VirtualFridge } from './virtual-fridge.js';

const pw = { server: 'demo-server', fridge1: 'demo-1', fridge2: 'demo-2' };
const b = await startBroker(pw);
const url = `mqtt://127.0.0.1:${b.port}`;
const cfg = { mqttUrl: url, mqttUser: 'server', mqttPassword: pw.server, root: 'curri/team1', dashUser: 'demo', dashPassword: 'demo-dashboard' };
const db = openDb(':memory:');

const fridges = ['fridge1', 'fridge2'].map((name) => new VirtualFridge({ url, username: name, password: pw[name], name }));
const now = Math.floor(Date.now() / 1000);
for (const [i, f] of fridges.entries()) {
  let closeAt = 0;
  for (let t = now - 86400; t < now; t += 2) {
    const hour = new Date(t * 1000).getHours();
    if (!f.door && hour >= 8 && hour < 20 && Math.random() < 2 / 1500) { f.door = true; closeAt = t + 8 + Math.random() * 25; }
    if (i === 0 && t >= now - 5 * 3600 && t < now - 5 * 3600 + 2) { f.door = true; closeAt = t + 170; }   // forgotten door
    if (f.door && t >= closeAt) f.door = false;
    f.step(2, t);
    if (t % 10 === 0 || t % 10 === 1) f.record(t);
  }
  f.door = false;
}
const core = startCore({ cfg, db, notify: async (m) => console.log('[alert]', m) });
await new Promise((r) => core.client.once('connect', r));
setTimeout(() => fridges.forEach((f) => f.run()), 300);
const port = Number(process.env.PORT || 3000);
createWeb({ cfg, db, core }).listen(port, '127.0.0.1', () =>
  console.log(`Demo with SIMULATED history: http://127.0.0.1:${port}  login: demo / demo-dashboard`));
