import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const requireBackend = createRequire(new URL('../telehealth-backend/package.json', import.meta.url));
const requireFrontend = createRequire(new URL('../telehealth-frontend/package.json', import.meta.url));
const { Server } = requireBackend('socket.io');
const { io } = requireFrontend('socket.io-client');
const root = fileURLToPath(new URL('../telehealth-frontend/', import.meta.url));
const { createServer: vite, preview } = await import(new URL('../telehealth-frontend/node_modules/vite/dist/node/index.js', import.meta.url));
const backend = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ path: req.url, method: req.method }));
});
const sockets = new Server(backend);
sockets.on('connection', client => client.on('joinRoom', async (id, done) => { await client.join(id); done({ ok: true }); }));
sockets.on('connection', client => client.on('signal', data => client.to(data.room).emit('signal', data)));
backend.listen(0, '127.0.0.1');
await once(backend, 'listening');
process.env.TELEHEALTH_BACKEND_TARGET = 'http://127.0.0.1:' + backend.address().port;
const clients = [];
async function check(server, name) {
  const url = 'http://127.0.0.1:' + server.httpServer.address().port;
  for (const host of ['demo.trycloudflare.com', 'demo.ngrok-free.app']) {
    const response = await new Promise((resolve, reject) => {
      const req = request(url + '/api/health?probe=1', { headers: { Host: host }, method: 'POST' }, res => { let body = ''; res.on('data', chunk => body += chunk); res.on('end', () => resolve({ status: res.statusCode, body })); });
      req.on('error', reject); req.end();
    });
    assert.equal(response.status, 200, host);
    assert.deepEqual(JSON.parse(response.body), { path: '/health?probe=1', method: 'POST' });
  }
  const a = io(url, { transports: ['websocket'], reconnection: false, timeout: 3000 });
  const b = io(url, { transports: ['websocket'], reconnection: false, timeout: 3000 });
  clients.push(a, b);
  await Promise.race([Promise.all([once(a, 'connect'), once(b, 'connect')]), new Promise((_, reject) => setTimeout(() => reject(Error('Socket connect timeout')), 5000).unref())]);
  for (const socket of [a, b]) assert.deepEqual(await socket.timeout(3000).emitWithAck('joinRoom', 'demo'), { ok: true });
  const message = once(b, 'signal');
  a.emit('signal', { room: 'demo', kind: 'offer' });
  assert.deepEqual((await Promise.race([message, new Promise((_, reject) => setTimeout(() => reject(Error('Signal timeout')), 4000).unref())]))[0], { room: 'demo', kind: 'offer' });
  a.disconnect(); b.disconnect();
  console.log(name + ': HTTP (Cloudflare and ngrok Host), 2 WebSocket clients, signaling PASS');
}
let dev, prod;
try {
  dev = await vite({ root, server: { port: 0, host: '127.0.0.1', hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'error' });
  await dev.listen();
  await check(dev, 'Vite dev');
  await dev.close(); dev = null;
  prod = await preview({ root, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
  await check(prod, 'Vite preview');
} finally {
  for (const client of clients) client.disconnect();
  if (dev) await dev.close();
  if (prod) await new Promise(resolve => prod.httpServer.close(resolve));
  await sockets.close();
}
