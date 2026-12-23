// npm run check: tests the broker certificate, both logins and the access rules before the demo.
import { X509Certificate } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import tls from 'node:tls';
import mqtt from 'mqtt';

const { MQTT_URL = '', MQTT_USER, MQTT_PASSWORD, MQTT_ROOT = 'curri/team1', MQTT_CA_FILE, DEVICE_USER, DEVICE_PASSWORD } = process.env;
const ca = MQTT_CA_FILE ? readFileSync(MQTT_CA_FILE) : undefined;
const url = new URL(MQTT_URL);
let failed = 0;
const report = (ok, text, hint = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${text}${ok || !hint ? '' : `\n     ${hint}`}`); if (!ok) failed++; };
const connect = (username, password) => mqtt.connectAsync(MQTT_URL, { username, password, ca, reconnectPeriod: 0, connectTimeout: 8000 }, false);

if (url.protocol === 'mqtts:') {
  await new Promise((done) => {
    const s = tls.connect({ host: url.hostname, port: url.port || 8883, servername: url.hostname, rejectUnauthorized: false, ca }, () => {
      let c = s.getPeerCertificate(true);
      while (c.issuerCertificate && c.issuerCertificate !== c) c = c.issuerCertificate;
      const top = c.issuer?.CN;
      report(s.authorized, `TLS certificate trusted by this computer (root: ${top})`,
        `${s.authorizationError}. Download the CA certificate from the EMQX console and set MQTT_CA_FILE.`);
      const file = new URL('../../firmware/sketch/certs.h', import.meta.url);
      if (!existsSync(file)) { console.log('SKIP firmware/sketch/certs.h not found, so the device certificate was not checked'); s.end(); return done(); }
      const pems = readFileSync(file, 'utf8').match(/-----BEGIN[\s\S]+?END CERTIFICATE-----/g) ?? [];
      const known = pems.map((p) => new X509Certificate(p).subject.match(/CN=(.*)/)[1]);
      report(known.includes(top), `The firmware trusts the same root (certs.h has: ${known.join(', ')})`,
        `Paste the CA certificate from the EMQX console into firmware/sketch/certs.h, between R"PEM( and )PEM".`);
      s.end(); done();
    });
    s.on('error', (e) => { report(false, `TLS connection to ${url.host}`, e.message); done(); });
  });
}

let server, device;
try { server = await connect(MQTT_USER, MQTT_PASSWORD); report(true, `Login as "${MQTT_USER}"`); }
catch (e) { report(false, `Login as "${MQTT_USER}"`, e.message); }
try { device = await connect(DEVICE_USER, DEVICE_PASSWORD); report(true, `Login as "${DEVICE_USER}"`); }
catch (e) { report(false, `Login as "${DEVICE_USER}"`, e.message); }

if (server && device) {
  device.on('error', () => {});
  const got = [];
  server.on('message', (t) => got.push(t));
  await server.subscribeAsync(`${MQTT_ROOT}/+/+/+`, { qos: 1 }).catch(() => {});
  const own = `${MQTT_ROOT}/pharmacy/${DEVICE_USER}/selftest`, other = `${MQTT_ROOT}/pharmacy/not-${DEVICE_USER}/selftest`;
  device.publish(own, 'x');
  await new Promise((r) => setTimeout(r, 1500));
  report(got.includes(own), 'The device can publish on its own branch', 'Check the Allow rules in docs/broker-setup.md.');
  device.publish(other, 'x');
  await new Promise((r) => setTimeout(r, 1500));
  report(!got.includes(other), "The device cannot publish on another device's branch", 'The deny rule (# for all users) is missing.');
}
server?.end(true); device?.end(true);
console.log(failed ? `\n${failed} problem(s) to fix` : '\nBroker is ready');
process.exit(failed ? 1 : 0);
