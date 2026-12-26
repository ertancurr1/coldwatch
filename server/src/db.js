// Time-series storage in SQLite (built into Node, nothing to install).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS readings (
      device TEXT NOT NULL, metric TEXT NOT NULL,
      ts INTEGER NOT NULL,            -- when it was measured (device clock, UTC seconds)
      received INTEGER NOT NULL,      -- when it reached the server
      value REAL NOT NULL,
      boot INTEGER NOT NULL, seq INTEGER NOT NULL,
      UNIQUE (device, metric, boot, seq)   -- QoS 1 can deliver twice; the copy is ignored
    );
    CREATE INDEX IF NOT EXISTS readings_time ON readings (device, metric, ts);
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY, device TEXT NOT NULL, rule TEXT NOT NULL,
      message TEXT NOT NULL, opened INTEGER NOT NULL, closed INTEGER
    );
    CREATE TABLE IF NOT EXISTS events (
      ts INTEGER NOT NULL, device TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL
    );`);

  const q = {
    insert: db.prepare('INSERT OR IGNORE INTO readings (device, metric, ts, received, value, boot, seq) VALUES (?,?,?,?,?,?,?)'),
    latest: db.prepare('SELECT value, ts FROM readings WHERE device=? AND metric=? ORDER BY ts DESC LIMIT 1'),
    stats: db.prepare('SELECT MIN(value) AS min, MAX(value) AS max, AVG(value) AS avg, COUNT(*) AS n FROM readings WHERE device=? AND metric=? AND ts>=?'),
    // Estimate elapsed time from adjacent temperature readings, not from the number of samples.
    exposure: db.prepare(`WITH samples AS (
      SELECT ts, MAX(CASE WHEN value < 2 OR value > 8 THEN 1 ELSE 0 END) AS outside
      FROM readings WHERE device=? AND metric='temperature' AND ts>=? AND ts<=?
      GROUP BY ts
    ), intervals AS (
      SELECT ts, outside, LEAD(ts) OVER (ORDER BY ts) AS next_ts FROM samples
    ), covered AS (
      SELECT outside, next_ts - MAX(ts, ?) AS seconds
      FROM intervals WHERE next_ts - ts BETWEEN 1 AND 35
    )
    SELECT COALESCE(SUM(seconds * outside), 0) AS outsideSeconds,
           COALESCE(SUM(seconds), 0) AS observedSeconds
    FROM covered WHERE seconds > 0`),
    history: db.prepare(`SELECT CAST(ts/? AS INTEGER)*? AS t, AVG(value) AS avg, MIN(value) AS min, MAX(value) AS max
                         FROM readings WHERE device=? AND metric=? AND ts>=? GROUP BY t ORDER BY t`),
    devices: db.prepare('SELECT DISTINCT device FROM readings ORDER BY device'),
    raw: db.prepare('SELECT ts, received, metric, value FROM readings WHERE device=? AND ts>=? ORDER BY ts, metric'),
    openAlert: db.prepare('INSERT INTO alerts (device, rule, message, opened) VALUES (?,?,?,?)'),
    closeAlert: db.prepare('UPDATE alerts SET closed=? WHERE device=? AND rule=? AND closed IS NULL'),
    active: db.prepare('SELECT * FROM alerts WHERE closed IS NULL'),
    alerts: db.prepare('SELECT * FROM alerts WHERE device=? ORDER BY (closed IS NULL) DESC, opened DESC LIMIT 50'),
    event: db.prepare('INSERT INTO events VALUES (?,?,?,?)'),
    prune: db.prepare('DELETE FROM readings WHERE ts < ?'),
  };

  return {
    // true = stored, false = duplicate
    addReading: (r, received) => q.insert.run(r.device, r.metric, r.ts, received, r.value, r.boot, r.seq).changes === 1,
    latest: (d, m) => q.latest.get(d, m) ?? null,
    stats: (d, m, since) => q.stats.get(d, m, since),
    // The 35-second gap limit matches the dashboard's short-gap tolerance.
    exposure: (d, since, until) => q.exposure.get(d, since - 35, until, since),
    history: (d, m, since, bucket) => q.history.all(bucket, bucket, d, m, since),
    devices: () => q.devices.all().map((r) => r.device),
    raw: (d, since) => q.raw.iterate(d, since),
    openAlert: (d, rule, msg, ts) => q.openAlert.run(d, rule, msg, ts),
    closeAlert: (d, rule, ts) => q.closeAlert.run(ts, d, rule),
    activeAlerts: () => q.active.all(),
    alerts: (d) => q.alerts.all(d),
    addEvent: (d, kind, detail, ts = Math.floor(Date.now() / 1000)) => q.event.run(ts, d, kind, detail),
    prune: (before) => q.prune.run(before).changes,
    close: () => db.close(),
  };
}
