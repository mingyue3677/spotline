'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkBasicAuth, normalizePoint, buildSpot, updateState } = require('../lib');

const basic = (u, p) => 'Basic ' + Buffer.from(`${u}:${p}`).toString('base64');

test('basic auth accepts correct, rejects wrong/missing', () => {
  assert.strictEqual(checkBasicAuth(basic('alice', 'secret'), 'alice', 'secret'), true);
  assert.strictEqual(checkBasicAuth(basic('alice', 'nope'), 'alice', 'secret'), false);
  assert.strictEqual(checkBasicAuth(basic('bob', 'secret'), 'alice', 'secret'), false);
  assert.strictEqual(checkBasicAuth(undefined, 'alice', 'secret'), false);
});

// Synthetic coordinates only (0,0 area) — never real places.
const HOME = { name: '家', lat: 0, lon: 0, radiusMeters: 300 };
const NOW = Date.parse('2026-01-01T12:00:00Z');

test('normalizePoint drops ssid/bssid and non-location payloads', () => {
  const p = normalizePoint(
    { _type: 'location', lat: 0.001, lon: 0.001, tst: NOW / 1000, batt: 72, ssid: 'X', bssid: 'aa:bb' },
    NOW
  );
  assert.strictEqual(p.battery, 72);
  assert.strictEqual('ssid' in p, false);
  assert.strictEqual('bssid' in p, false);
  assert.strictEqual(normalizePoint({ _type: 'encrypted', data: '...' }, NOW), null);
  assert.strictEqual(normalizePoint({ _type: 'card' }, NOW), null);
});

test('spot line at a named place contains no coordinates or city', () => {
  const point = { lat: 0.001, lon: 0.001, sampledAt: NOW, battery: 72, velocityKmh: 0 };
  const spot = buildSpot(point, [HOME], { moving: false, sinceMs: NOW }, NOW);
  assert.strictEqual(spot.place, '家');
  assert.match(spot.line, /在『家』附近/);
  assert.doesNotMatch(spot.line, /0\.001/);
  assert.strictEqual('lat' in spot, false);
  assert.strictEqual('lon' in spot, false);
});

test('spot line away + moving, with duration and low battery first-class', () => {
  const point = { lat: 0.1, lon: 0.1, sampledAt: NOW, battery: 15, velocityKmh: 40 };
  const spot = buildSpot(point, [HOME], { moving: true, sinceMs: NOW - 30 * 60000 }, NOW);
  assert.strictEqual(spot.place, null);
  assert.match(spot.line, /移动中/);
  assert.match(spot.line, /电量低 15%/);
});

test('stale point is labelled, waiting when no point', () => {
  assert.strictEqual(buildSpot(null, [], {}, NOW).status, 'waiting');
  const old = { lat: 0, lon: 0, sampledAt: NOW - 5 * 3600000, battery: null, velocityKmh: null };
  const spot = buildSpot(old, [HOME], { moving: false, sinceMs: old.sampledAt }, NOW);
  assert.strictEqual(spot.status, 'stale');
  assert.match(spot.line, /最后已知/);
});

test('updateState detects movement by speed', () => {
  const a = { lat: 0, lon: 0, sampledAt: NOW, velocityKmh: null };
  const b = { lat: 0.01, lon: 0, sampledAt: NOW + 60000, velocityKmh: null };
  const s = updateState(a, { moving: false, sinceMs: NOW }, b);
  assert.strictEqual(s.moving, true);
});
