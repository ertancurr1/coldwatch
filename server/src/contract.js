// The MQTT contract between device and server: topics, units and payload checks.
export const METRICS = {
  temperature: { unit: '°C', min: -40, max: 80 },
  humidity:    { unit: '%',  min: 0,   max: 100 },
  light:       { unit: 'lx', min: 0,   max: 200000 },
  door:        { unit: '',   min: 0,   max: 1 },
};
export const MODES = ['AUTO', 'ON', 'OFF'];

const DAY = 86400;
const NAME = /^[a-z0-9_-]{1,32}$/i;

// Two wildcard subscriptions cover every site and every device, present and future.
export const subscriptions = (root) => [`${root}/+/+/+`, `${root}/+/+/cooling/state`];
export const commandTopic = (root, device) => `${root}/${device}/cooling/set`;

// Returns { kind, device: 'site/name', ... } or null. Everything from the network is untrusted.
export function parseMessage(root, topic, payload, now = Date.now() / 1000) {
  if (!topic.startsWith(root + '/') || payload.length > 1024) return null;
  const [site, name, ...rest] = topic.slice(root.length + 1).split('/');
  if (!NAME.test(site) || !NAME.test(name || '')) return null;
  const device = `${site}/${name}`;
  const what = rest.join('/');

  let msg;
  try { msg = JSON.parse(payload.toString()); } catch { return null; }
  if (typeof msg !== 'object' || msg === null) return null;

  if (what === 'status') return { kind: 'status', device, online: msg.online === true };

  if (what === 'cooling/state') {
    if (!MODES.includes(msg.mode)) return null;
    const alarms = Array.isArray(msg.alarms)
      ? msg.alarms.filter((a) => /^[A-Z_]{1,20}$/.test(a)).slice(0, 8) : [];
    return { kind: 'state', device, mode: msg.mode, on: msg.on === true, failsafe: msg.failsafe === true, alarms };
  }

  const m = Object.hasOwn(METRICS, what) && METRICS[what];
  if (m) {
    const ok = Number.isFinite(msg.v) && msg.v >= m.min && msg.v <= m.max &&
      Number.isInteger(msg.ts) && msg.ts > now - 7 * DAY && msg.ts < now + 300 &&
      Number.isInteger(msg.boot) && Number.isInteger(msg.seq);
    return ok ? { kind: 'reading', device, metric: what, value: msg.v, ts: msg.ts, boot: msg.boot, seq: msg.seq } : null;
  }
  return null;
}
