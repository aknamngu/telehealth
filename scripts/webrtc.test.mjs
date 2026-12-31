import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PendingIce, attachMedia } from '../telehealth-frontend/src/webrtc.ts';
test('early ICE is queued until SDP arrives', async () => {
  const queue = new PendingIce(), seen = [];
  const peer = { remoteDescription: null, addIceCandidate: async c => seen.push(c) };
  const early = { candidate: 'early' };
  await queue.add(peer, early);
  assert.deepEqual(seen, []);
  peer.remoteDescription = { type: 'offer' };
  await queue.flush(peer);
  await queue.add(peer, { candidate: 'late' });
  assert.deepEqual(seen, [early, { candidate: 'late' }]);
});
test('remounting video reattaches the same stable stream', () => {
  const stream = {}, first = { srcObject: null, play: async () => {} }, next = { srcObject: null, play: async () => {} };
  attachMedia(first, stream);
  attachMedia(null, stream);
  attachMedia(next, stream);
  assert.equal(first.srcObject, stream);
  assert.equal(next.srcObject, stream);
});
test('clearing ICE prevents candidates from a previous call leaking into a new call', async () => {
  const queue = new PendingIce(), seen = [];
  const peer = { remoteDescription: null, addIceCandidate: async c => seen.push(c) };
  await queue.add(peer, { candidate: 'old' }); queue.clear();
  peer.remoteDescription = { type: 'offer' }; await queue.flush(peer);
  assert.deepEqual(seen, []);
});
