// Turns readings into alerts. One notification when a problem starts, one when it ends.
// It works on measurement time, so records replayed after an outage are judged correctly.
export const LIMITS = {
  tempMax: 8, tempMin: 2,   // required storage range
  margin: 0.3,              // must come back this far inside before the alert closes
  humidityMax: 75, humidityMargin: 5,
  doorSeconds: 30,
};

export class AlertEngine {
  // active: alerts still open in the database, so a restart does not notify again
  constructor(active = [], limits = LIMITS) {
    this.lim = limits;
    this.active = new Set(active.map((a) => `${a.device}|${a.rule}`));
    this.lastTs = new Map();
    this.doorSince = new Map();
  }

  #set(device, rule, bad, message, ts, out) {
    const key = `${device}|${rule}`;
    if (bad === true && !this.active.has(key)) {
      this.active.add(key);
      out.push({ type: 'open', device, rule, message, ts });
    } else if (bad === false && this.active.has(key)) {
      this.active.delete(key);
      out.push({ type: 'close', device, rule, message: message || 'back to normal', ts });
    }
  }

  reading({ device, metric, value, ts }) {
    const out = [], L = this.lim, key = `${device}|${metric}`;
    if (ts < (this.lastTs.get(key) ?? 0)) return out;   // older than what was already judged
    this.lastTs.set(key, ts);

    // bad: true = open, false = close, undefined = in the margin, leave as is
    if (metric === 'temperature') {
      const v = value.toFixed(1);
      this.#set(device, 'TEMP_HIGH', value > L.tempMax ? true : value <= L.tempMax - L.margin ? false : undefined,
        value > L.tempMax ? `Temperature ${v} °C is above ${L.tempMax} °C` : `Temperature back to ${v} °C`, ts, out);
      this.#set(device, 'TEMP_LOW', value < L.tempMin ? true : value >= L.tempMin + L.margin ? false : undefined,
        value < L.tempMin ? `Temperature ${v} °C is below ${L.tempMin} °C` : `Temperature back to ${v} °C`, ts, out);
    } else if (metric === 'humidity') {
      const v = value.toFixed(0);
      this.#set(device, 'HUMIDITY_HIGH', value > L.humidityMax ? true : value <= L.humidityMax - L.humidityMargin ? false : undefined,
        value > L.humidityMax ? `Humidity ${v} % is above ${L.humidityMax} %` : `Humidity back to ${v} %`, ts, out);
    } else if (metric === 'door') {
      if (value < 0.5) {
        this.doorSince.delete(device);
        this.#set(device, 'DOOR_OPEN', false, 'Door closed', ts, out);
      } else {
        if (!this.doorSince.has(device)) this.doorSince.set(device, ts);
        const open = ts - this.doorSince.get(device);
        if (open >= L.doorSeconds) this.#set(device, 'DOOR_OPEN', true, `Door open for ${open} s`, ts, out);
      }
    }
    return out;
  }

  status({ device, online }, ts) {
    const out = [];
    this.#set(device, 'OFFLINE', !online, online ? 'Device is online again' : 'Device lost its connection', ts, out);
    return out;
  }
}
