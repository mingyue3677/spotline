'use strict';
const crypto = require('crypto');

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// Returns true when the Authorization header matches env credentials.
function checkBasicAuth(header, username, password) {
  if (!header || !header.startsWith('Basic ')) return false;
  let decoded;
  try {
    decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  } catch {
    return false;
  }
  const idx = decoded.indexOf(':');
  if (idx < 0) return false;
  const user = decoded.slice(0, idx);
  const pass = decoded.slice(idx + 1);
  return timingSafeEqualStr(user, username) && timingSafeEqualStr(pass, password);
}

// Normalize an OwnTracks payload into a stored point, or null to ignore.
// Only location/transition payloads with numeric lat/lon are kept.
// ssid/bssid and any other fields are deliberately dropped.
function normalizePoint(payload, nowMs) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload._type !== 'location' && payload._type !== 'transition') return null;
  const lat = Number(payload.lat);
  const lon = Number(payload.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const tst = Number(payload.tst);
  const sampledAt = Number.isFinite(tst) && tst > 0 ? tst * 1000 : nowMs;
  return {
    lat,
    lon,
    sampledAt,
    receivedAt: nowMs,
    battery: Number.isFinite(Number(payload.batt)) ? Number(payload.batt) : null,
    velocityKmh: Number.isFinite(Number(payload.vel)) ? Number(payload.vel) : null,
  };
}

// Build the privacy-filtered "spot" view from the latest point.
// Never includes coordinates, city, street or POI names.
function buildSpot(point, places, state, nowMs, opts = {}) {
  const staleAfterMs = opts.staleAfterMs ?? 2 * 60 * 60 * 1000;
  if (!point) {
    return { status: 'waiting', line: '[位置] 还没有收到定位。' };
  }
  const ageMs = nowMs - point.sampledAt;
  const stale = ageMs > staleAfterMs;

  let place = null;
  for (const p of places || []) {
    const d = haversineMeters(point.lat, point.lon, p.lat, p.lon);
    if (d <= (p.radiusMeters ?? 300)) {
      place = p.name;
      break;
    }
  }

  const moving = state.moving === true;
  const sinceMs = state.sinceMs ?? point.sampledAt;
  const durationMin = Math.max(0, Math.round((nowMs - sinceMs) / 60000));

  let where;
  if (place) where = `在『${place}』附近`;
  else if (moving) where = '在外面，移动中';
  else where = '在外面，停留中';

  const parts = [where];
  if (!place && durationMin >= 5) {
    parts.push(moving ? `已移动约 ${durationMin} 分钟` : `已停留约 ${durationMin} 分钟`);
  }
  if (point.battery !== null && point.battery !== undefined) {
    parts.push(point.battery <= 20 ? `电量低 ${point.battery}%` : `电量 ${point.battery}%`);
  }
  if (stale) parts.push('（最后已知，可能已过期）');

  return {
    status: stale ? 'stale' : 'ok',
    place, // named place only, or null
    moving,
    since: new Date(sinceMs).toISOString(),
    durationMinutes: durationMin,
    battery: point.battery ?? null,
    sampledAt: new Date(point.sampledAt).toISOString(),
    ageMinutes: Math.round(ageMs / 60000),
    line: `[位置] ${parts.join(' · ')}。`,
  };
}

// Decide moving/stationary from previous point; keeps "since" of current state.
function updateState(prevPoint, prevState, point) {
  if (!prevPoint) return { moving: false, sinceMs: point.sampledAt };
  const dist = haversineMeters(prevPoint.lat, prevPoint.lon, point.lat, point.lon);
  const dtMin = Math.max(0.1, (point.sampledAt - prevPoint.sampledAt) / 60000);
  const speedKmh = dist / 1000 / (dtMin / 60);
  const moving =
    (point.velocityKmh !== null && point.velocityKmh >= 3) || speedKmh >= 3;
  if (moving === prevState.moving) return prevState;
  return { moving, sinceMs: point.sampledAt };
}

module.exports = { haversineMeters, checkBasicAuth, normalizePoint, buildSpot, updateState };
