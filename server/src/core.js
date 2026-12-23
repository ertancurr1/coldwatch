// Connects the parts: MQTT in -> check -> store -> alert -> live dashboard, and commands out.
import { EventEmitter } from 'node:events';
import mqtt from 'mqtt';
import { AlertEngine } from './alerts.js';
import { commandTopic, METRICS, MODES, parseMessage, subscriptions } from './contract.js';

const now = () => Math.floor(Date.now() / 1000);

export function startCore({ cfg, db, notify, log = console }) {
  const live = new EventEmitter();
  live.setMaxListeners(100);
  const engine = new AlertEngine(db.activeAlerts());
  const devices = new Map();   // 'site/name' -> { online, state }
  const dev = (id) => {
    if (!devices.has(id)) devices.set(id, { online: false, state: null });
    return devices.get(id);
  };
  db.devices().forEach(dev);

  function handleAlerts(list) {
    for (const a of list) {
      if (a.type === 'open') db.openAlert(a.device, a.rule, a.message, a.ts);
      else db.closeAlert(a.device, a.rule, a.ts);
      const late = now() - a.ts > 60 ? ` (measured ${new Date(a.ts * 1000).toLocaleTimeString('en-GB')}, reported late)` : '';
      notify(`${a.type === 'open' ? '🔴' : '🟢'} ${a.device}: ${a.message}${late}`);
      live.emit('push', { type: 'alert', device: a.device });
    }
  }

  function onMessage(topic, payload) {
    const m = parseMessage(cfg.root, topic, payload);
    if (!m) { log.warn(`[mqtt] rejected message on ${topic.slice(0, 80)}`); return; }
    const d = dev(m.device);
    if (m.kind === 'reading') {
      if (!db.addReading(m, now())) return;            // duplicate delivery
      handleAlerts(engine.reading(m));
      live.emit('push', { type: 'reading', device: m.device, metric: m.metric, value: m.value, ts: m.ts });
    } else if (m.kind === 'status') {
      if (d.online !== m.online) db.addEvent(m.device, 'status', m.online ? 'online' : 'offline');
      d.online = m.online;
      handleAlerts(engine.status(m, now()));
      live.emit('push', { type: 'status', device: m.device, online: m.online });
    } else {
      d.state = { mode: m.mode, on: m.on, failsafe: m.failsafe, alarms: m.alarms };
      db.addEvent(m.device, 'cooling', JSON.stringify(d.state));
      live.emit('push', { type: 'state', device: m.device, state: d.state });
    }
  }

  // Fixed client id + clean:false = the broker queues QoS 1 messages while the server restarts.
  const client = mqtt.connect(cfg.mqttUrl, {
    username: cfg.mqttUser, password: cfg.mqttPassword, ca: cfg.mqttCa,
    clientId: 'coldwatch-server', clean: false, reconnectPeriod: 3000, keepalive: 30,
  });
  client.on('connect', () => {
    log.log('[mqtt] connected');
    client.subscribe(subscriptions(cfg.root), { qos: 1 }, (err, granted) => {
      if (err || granted?.some((g) => g.qos > 2)) log.error('[mqtt] subscription refused: check the access rules');
    });
    live.emit('push', { type: 'broker', connected: true });
  });
  client.on('close', () => live.emit('push', { type: 'broker', connected: false }));
  client.on('error', (e) => log.error(`[mqtt] ${e.message}`));
  client.on('message', (topic, payload) => {
    try { onMessage(topic, payload); } catch (e) { log.error('[core]', e); }
  });

  const pruner = setInterval(() => db.prune(now() - 30 * 86400), 3600e3);   // keep 30 days
  pruner.unref();

  return {
    live, client,
    snapshot() {
      return {
        broker: client.connected,
        devices: [...devices].map(([id, d]) => ({
          id, ...d,
          latest: Object.fromEntries(Object.keys(METRICS).map((m) => [m, db.latest(id, m)])),
        })),
      };
    },
    // The dashboard never sets the state itself: it asks, and shows what the device confirms.
    async command(device, mode, user) {
      if (!devices.has(device)) return { status: 404, error: 'Unknown device' };
      if (!MODES.includes(mode)) return { status: 400, error: 'Mode must be AUTO, ON or OFF' };
      if (!client.connected) return { status: 503, error: 'The server is not connected to the broker' };
      if (!devices.get(device).online) return { status: 409, error: 'The device is offline, so the command was not sent' };
      await client.publishAsync(commandTopic(cfg.root, device), JSON.stringify({ mode }), { qos: 1, retain: false });
      db.addEvent(device, 'command', `${mode} by ${user}`);
      return { status: 202, ok: true };
    },
    async stop() { clearInterval(pruner); await client.endAsync(true); },
  };
}
