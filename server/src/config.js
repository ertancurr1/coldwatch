import { readFileSync } from 'node:fs';

// Reads settings from environment variables and refuses unsafe ones.
export function loadConfig(env = process.env) {
  const need = (k) => {
    if (!env[k]) throw new Error(`Missing ${k}. Copy .env.example to .env and fill it in.`);
    return env[k];
  };
  const url = need('MQTT_URL');
  const local = /^mqtt:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url);
  if (!url.startsWith('mqtts://') && !local) throw new Error('MQTT_URL must use mqtts:// (TLS).');
  if (need('DASH_PASSWORD').length < 12) throw new Error('DASH_PASSWORD must have at least 12 characters.');
  return {
    mqttUrl: url,
    mqttUser: need('MQTT_USER'),
    mqttPassword: need('MQTT_PASSWORD'),
    mqttCa: env.MQTT_CA_FILE ? readFileSync(env.MQTT_CA_FILE) : undefined,
    root: env.MQTT_ROOT || 'curri/team1',
    dashUser: env.DASH_USER || 'admin',
    dashPassword: env.DASH_PASSWORD,
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || 3000),
    dbFile: env.DB_FILE || './data/coldwatch.db',
    telegramToken: env.TELEGRAM_BOT_TOKEN || '',
    telegramChat: env.TELEGRAM_CHAT_ID || '',
  };
}
