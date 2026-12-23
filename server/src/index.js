import { loadConfig } from './config.js';
import { startCore } from './core.js';
import { openDb } from './db.js';
import { telegramNotifier } from './telegram.js';
import { createWeb } from './web.js';

let cfg;
try { cfg = loadConfig(); } catch (e) { console.error(e.message); process.exit(1); }

const db = openDb(cfg.dbFile);
const core = startCore({ cfg, db, notify: telegramNotifier(cfg) });
const server = createWeb({ cfg, db, core }).listen(cfg.port, cfg.host, () =>
  console.log(`[web] dashboard on http://${cfg.host}:${cfg.port}`));

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, async () => {
    server.closeAllConnections();
    await core.stop();
    db.close();
    process.exit(0);
  });
}
