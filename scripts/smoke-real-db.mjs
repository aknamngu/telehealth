import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const dbUrl = process.env.DATABASE_URL;
if (process.env.TELEHEALTH_CI !== '1' || !dbUrl || new URL(dbUrl).pathname !== '/telehealth_ci') {
  throw new Error('Run only on the disposable telehealth_ci database');
}
const requireBackend = createRequire(new URL('../telehealth-backend/package.json', import.meta.url));
const requireFrontend = createRequire(new URL('../telehealth-frontend/package.json', import.meta.url));
const { PrismaClient } = requireBackend('@prisma/client');
const { PrismaMariaDb } = requireBackend('@prisma/adapter-mariadb');
const bcrypt = requireBackend('bcrypt');
const { io } = requireFrontend('socket.io-client');
const { preview } = await import(new URL('../telehealth-frontend/node_modules/vite/dist/node/index.js', import.meta.url));
const adapterUrl = new URL(dbUrl);
adapterUrl.searchParams.set('allowPublicKeyRetrieval', 'true');
adapterUrl.searchParams.set('useSSL', 'false');
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(adapterUrl.toString()) });
const backendDir = fileURLToPath(new URL('../telehealth-backend/', import.meta.url));
const frontendDir = fileURLToPath(new URL('../telehealth-frontend/', import.meta.url));
const password = 'SyntheticCI-password-only';
const tag = Date.now();
let backend, web;
const sockets = [];
try {
  const hash = await bcrypt.hash(password, 10);
  const patient = await prisma.user.create({ data: { email: 'patient-' + tag + '@example.test', password: hash, fullName: 'CI Patient', role: 'PATIENT', emailVerifiedAt: new Date(), wallet: { create: { balance: 200000 } } } });
  const doctor = await prisma.user.create({ data: { email: 'doctor-' + tag + '@example.test', password: hash, fullName: 'CI Doctor', role: 'DOCTOR', emailVerifiedAt: new Date(), doctorProfile: { create: { specialty: 'CI test', experienceYears: 1 } } } });
  backend = spawn(process.execPath, ['dist/src/main.js'], { cwd: backendDir, env: { ...process.env, NODE_ENV: 'test', PORT: '3000', FRONTEND_URL: 'http://127.0.0.1:4173', JWT_SECRET: 'synthetic-ci-secret-only-1234567890' }, stdio: 'inherit' });
  let ready = false;
  for (let i = 0; i < 50; i++) {
    if (backend.exitCode !== null) throw new Error('Backend exited early');
    try { if ((await fetch('http://127.0.0.1:3000/')).ok) { ready = true; break; } } catch {}
    await delay(300);
  }
  assert(ready, 'Backend did not start');
  process.env.TELEHEALTH_BACKEND_TARGET = 'http://127.0.0.1:3000';
  web = await preview({ root: frontendDir, preview: { port: 4173, host: '127.0.0.1' }, logLevel: 'error' });
  const url = 'http://127.0.0.1:4173';
  async function api(path, body, token, method = body === undefined ? 'GET' : 'POST') {
    const res = await fetch(url + '/api' + path, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await res.json();
    assert(res.ok, path + ': ' + JSON.stringify(json));
    return json;
  }
  const pt = (await api('/auth/login', { email: patient.email, password })).access_token;
  const dt = (await api('/auth/login', { email: doctor.email, password })).access_token;
  assert(pt && dt);
  const date = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
  const booking = await api('/appointments', { doctorId: doctor.id, appointmentDate: date, startTime: '09:00', endTime: '10:00', symptoms: 'Synthetic CI booking', paymentMethod: 'WALLET' }, pt);
  const id = String(booking.data.appointment.id);
  assert.equal(booking.data.invoice.status, 'PAID');
  assert.equal((await prisma.wallet.findUnique({ where: { userId: patient.id } })).balance, 100000);
  await api('/appointments/' + id + '/status', { status: 'CONFIRMED' }, dt, 'PATCH');
  for (const token of [pt, dt]) {
    await api('/consents/appointments/' + id, { consentAccepted: true, policyVersion: '2026-08-11' }, token);
  }
  const openSocket = async token => {
    const socket = io(url, { auth: { token }, transports: ['websocket'], reconnection: false, timeout: 5000 });
    sockets.push(socket);
    await Promise.race([once(socket, 'connect'), delay(6000).then(() => { throw Error('Socket timeout'); })]);
    assert.deepEqual(await socket.timeout(5000).emitWithAck('joinRoom', id), { ok: true });
    return socket;
  };
  const a = await openSocket(pt), b = await openSocket(dt);
  const accepted = once(a, 'call:accept');
  b.emit('call:accept', { appointmentId: id });
  await Promise.race([accepted, delay(5000).then(() => { throw Error('Accept timeout'); })]);
  const offer = once(b, 'offer');
  a.emit('offer', { appointmentId: id, offer: { type: 'offer', sdp: 'synthetic signaling test' } });
  assert.equal((await Promise.race([offer, delay(5000).then(() => { throw Error('Offer timeout'); })]))[0].type, 'offer');
  for (const socket of sockets) socket.disconnect();
  await api('/dashboard', undefined, pt);
  await api('/dashboard', undefined, dt);
  console.log('MySQL + migration + login + booking + wallet + consent + two authenticated socket clients + dashboards PASS');
  if (process.env.TELEHEALTH_BROWSER_TEST === '1') {
    const { verifyBrowserCall } = await import('./smoke-browser-call.mjs');
    const publicUser = ({ id, email, fullName, role, createdAt }) => ({ id, email, fullName, role, createdAt });
    await verifyBrowserCall({ url, patient: publicUser(patient), doctor: publicUser(doctor), pt, dt, appointmentId: id });
  }
} finally {
  for (const socket of sockets) socket.disconnect();
  if (web) await new Promise(resolve => web.httpServer.close(resolve));
  if (backend) { backend.kill(); if (backend.exitCode === null) await once(backend, 'exit'); }
  await prisma.$disconnect();
}
