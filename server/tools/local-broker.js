// Small broker with logins and access rules, for the demo and the tests only.
import { createServer } from 'node:net';
import { Aedes } from 'aedes';

export async function startBroker(users, port = 0) {
  const broker = await Aedes.createBroker();
  broker.authenticate = (client, user, pass, cb) => {
    client.user = user;
    cb(null, Boolean(user && users[user] && users[user] === pass?.toString()));
  };
  // Same rules as docs/broker-setup.md: a device only reaches its own branch.
  const own = (c, topic) => c.user === 'server' || topic.split('/')[3] === c.user;
  broker.authorizePublish = (c, p, cb) =>
    cb(!c || (c.user === 'server' ? p.topic.endsWith('/cooling/set') : own(c, p.topic)) ? null : new Error('not allowed'));
  broker.authorizeSubscribe = (c, s, cb) => cb(null, own(c, s.topic) ? s : null);
  const server = createServer(broker.handle);
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    broker, port: server.address().port,
    stop: () => new Promise((r) => broker.close(() => server.close(r))),
  };
}
