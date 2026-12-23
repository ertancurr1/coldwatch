// npm run device: second node (fridge2). Keys: d = open/close door, n = cut/restore network, q = quit
import { readFileSync } from 'node:fs';
import { VirtualFridge } from './virtual-fridge.js';

const { MQTT_URL, MQTT_ROOT, MQTT_CA_FILE, DEVICE_USER, DEVICE_PASSWORD } = process.env;
if (!MQTT_URL || !DEVICE_USER || !DEVICE_PASSWORD) {
  console.error('Set MQTT_URL, DEVICE_USER and DEVICE_PASSWORD in .env');
  process.exit(1);
}
const f = new VirtualFridge({ url: MQTT_URL, username: DEVICE_USER, password: DEVICE_PASSWORD, root: MQTT_ROOT, name: DEVICE_USER,
  gapMs: 500, ca: MQTT_CA_FILE ? readFileSync(MQTT_CA_FILE) : undefined });
f.run();
setInterval(() => console.log(`${f.temp.toFixed(1)}C door=${f.door ? 'open' : 'closed'} cooling=${f.cooling ? 'on' : 'off'} ` +
  `${f.mode} ${f.client?.connected ? 'online' : 'OFFLINE'} waiting=${f.queue.length} ${f.alarms.join(',')}`), 5000);

if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.on('data', (k) => {
    const c = k.toString();
    if (c === 'd') { f.door = !f.door; f.record(Math.floor(Date.now() / 1000)); console.log(`door ${f.door ? 'opened' : 'closed'}`); }
    if (c === 'n') { if (f.client) { f.cutNetwork(); console.log('network cut'); } else { f.connect(); console.log('network restored'); } }
    if (c === 'q' || c === '\u0003') process.exit(0);
  });
}
