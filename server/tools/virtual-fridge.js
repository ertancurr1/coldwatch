// A software fridge that follows the same MQTT contract, edge rules and physics as the ESP32 firmware
// (compare with firmware/sketch/control.h and fridge_model.h). Used as a second node and in tests.
import mqtt from 'mqtt';

const ROOM = 22, LEAK_CLOSED = 0.0006, LEAK_OPEN = 0.004, COOLING = 0.035;

export class VirtualFridge {
  constructor({ url, username, password, root = 'curri/team1', site = 'pharmacy', name = 'fridge2', sampleMs = 10000, gapMs = 0, ca }) {
    Object.assign(this, { url, username, password, name, sampleMs, gapMs, ca });
    this.base = `${root}/${site}/${name}`;
    this.boot = Math.floor(Math.random() * 2 ** 32);
    this.seq = 0; this.queue = [];
    this.temp = 5; this.hum = 45; this.door = false; this.cooling = false;
    this.mode = 'AUTO'; this.failsafe = false; this.alarms = []; this.doorSince = null;
  }

  // One physics + rules step of dt seconds at time ts (UTC seconds)
  step(dt, ts) {
    this.temp += dt * ((ROOM - this.temp) * (this.door ? LEAK_OPEN : LEAK_CLOSED) - (this.cooling ? COOLING : 0));
    this.hum += dt * ((this.door ? 65 : 45) - this.hum) * 0.02;
    const t = this.temp;
    if (!this.door) this.doorSince = null; else this.doorSince ??= ts;
    const alarms = [];
    if (t > 8) alarms.push('TEMP_HIGH');
    if (t < 2) alarms.push('TEMP_LOW');
    if (this.doorSince !== null && ts - this.doorSince >= 30) alarms.push('DOOR_OPEN');
    if ((this.mode === 'OFF' && t > 8) || (this.mode === 'ON' && t < 2)) { this.mode = 'AUTO'; this.failsafe = true; }
    const before = JSON.stringify([this.cooling, this.mode, this.alarms]);
    if (this.mode !== 'AUTO') this.cooling = this.mode === 'ON';
    else if (t >= 6) this.cooling = true;
    else if (t <= 4) this.cooling = false;
    this.alarms = alarms;
    if (before !== JSON.stringify([this.cooling, this.mode, this.alarms])) this.publishState();
  }

  record(ts) {
    const noise = () => Math.random() * 2 - 1;
    this.queue.push({ ts, seq: ++this.seq, values: {
      temperature: [this.temp + noise() * 0.06, 'C'], humidity: [this.hum + noise() * 0.5, '%'],
      light: [this.door ? 300 + noise() * 10 : 1, 'lx'], door: [this.door ? 1 : 0, 'open'],
    } });
    this.drain();
  }

  async drain() {
    if (this.draining) return;
    this.draining = true;
    while (this.queue.length && this.client?.connected) {
      const s = this.queue[0];
      try {
        await Promise.all(Object.entries(s.values).map(([m, [v, u]]) => this.client.publishAsync(`${this.base}/${m}`,
          JSON.stringify({ v: +v.toFixed(2), u, ts: s.ts, boot: this.boot, seq: s.seq }), { qos: 1 })));
        this.queue.shift();     // only after every PUBACK
        if (this.gapMs) await new Promise((r) => setTimeout(r, this.gapMs));
      } catch { break; }
    }
    this.draining = false;
  }

  publishState() {
    if (!this.client?.connected) return;
    this.client.publish(`${this.base}/cooling/state`, JSON.stringify({ mode: this.mode, on: this.cooling,
      failsafe: this.failsafe, alarms: this.alarms, ts: Math.floor(Date.now() / 1000) }), { qos: 1, retain: true });
  }

  connect() {
    this.client = mqtt.connect(this.url, {
      username: this.username, password: this.password, clientId: `coldwatch-${this.name}`,
      ca: this.ca, clean: true, queueQoSZero: false, reconnectPeriod: 2000,
      will: { topic: `${this.base}/status`, payload: '{"online":false}', qos: 1, retain: true },
    });
    this.client.on('error', (e) => console.error(`[${this.name}] ${e.message}`));
    this.client.on('connect', () => {
      this.client.subscribe(`${this.base}/cooling/set`, { qos: 1 });
      this.client.publish(`${this.base}/status`, JSON.stringify({ online: true, boot: this.boot }), { qos: 1, retain: true });
      this.publishState();
      this.drain();
    });
    this.client.on('message', (_t, p) => {
      let m; try { m = JSON.parse(p).mode; } catch { return; }
      if (!['AUTO', 'ON', 'OFF'].includes(m)) return;
      this.mode = m; this.failsafe = false;
      if (m !== 'AUTO') this.cooling = m === 'ON';
      this.publishState();
    });
  }

  // Abrupt loss: no goodbye message, so the broker publishes the last will.
  cutNetwork() { this.client?.stream.destroy(); this.client?.end(true); this.client = null; }

  run() {
    this.connect();
    const tick = () => Math.floor(Date.now() / 1000);
    this.timers = [setInterval(() => this.step(2, tick()), 2000), setInterval(() => this.record(tick()), this.sampleMs)];
    this.record(tick());
  }
  stop() { this.timers?.forEach(clearInterval); return this.client?.endAsync(true); }
}
