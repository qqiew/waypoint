import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refusal } from '../lib/guard.js';

const req = (method, headers) => ({ method, headers: { host: '127.0.0.1:4321', ...headers } });
const json = { 'content-type': 'application/json' };

test('guard: Waypoint\'s own page and the Mac app are allowed', () => {
  assert.equal(refusal(req('GET', {}), 4321), null);
  assert.equal(refusal(req('POST', { ...json, origin: 'http://127.0.0.1:4321' }), 4321), null);
  assert.equal(refusal(req('PUT', { ...json, host: 'localhost:4321', origin: 'http://localhost:4321' }), 4321), null);
});

test('guard: other sites and host names are refused', () => {
  assert.ok(refusal(req('GET', { host: 'evil.example' }), 4321));
  assert.ok(refusal(req('GET', { host: 'evil.example:4321' }), 4321));
  assert.ok(refusal(req('POST', { ...json, origin: 'https://evil.example' }), 4321));
  assert.ok(refusal(req('POST', { ...json, origin: 'null' }), 4321));
  assert.ok(refusal(req('POST', { ...json, origin: 'http://localhost:3000' }), 4321));
  assert.ok(refusal(req('POST', { 'content-type': 'text/plain' }), 4321));
  assert.ok(refusal(req('POST', {}), 4321));
});
