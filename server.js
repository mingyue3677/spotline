'use strict';
/**
 * spotline — OwnTracks phone-push location sharing for a personal AI companion.
 *
 * Privacy model ("spot tier"): the companion only ever sees named places
 * (e.g. 『家』), away/moving/stationary state with durations, and battery.
 * City / street / POI names and coordinates are never exposed by /spot.
 * Precise mode is OFF by default and must be explicitly enabled by the
 * owner (see PRECISE_UNTIL below); even then it auto-expires.
 *
 * No Apple ID login, no third-party cloud: the phone pushes to your server.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { checkBasicAuth, normalizePoint, buildSpot, updateState } = require('./lib');

const PORT = Number(process.env.PORT || 3031);
const USERNAME = process.env.SPOTLINE_USERNAME || '';
const PASSWORD = process.env.SPOTLINE_PASSWORD || '';
const DATA_FILE = process.env.SPOTLINE_DATA_FILE || path.join(__dirname, 'data', 'latest.json');
const PLACES_FILE = process.env.SPOTLINE_PLACES_FILE || path.join(__dirname, 'places.json');
// Precise mode: set PRECISE_UNTIL to an ISO timestamp in the near future to
// temporarily allow GET /precise (coordinates). It expires on its own;
// there is deliberately no permanent "on" switch.
const PRECISE_UNTIL = process.env.PRECISE_UNTIL ? Date.parse(process.env.PRECISE_UNTIL) : 0;

if (!USERNAME || !PASSWORD) {
  console.error('SPOTLINE_USERNAME and SPOTLINE_PASSWORD must be set (see .env.example).');
  process.exit(1);
}

function loadPlaces() {
  try {
    const raw = JSON.parse(fs.readFileSync(PLACES_FILE, 'utf8'));
    return Array.isArray(raw.places) ? raw.places : [];
  } catch {
    return [];
  }
}

let store = { point: null, state: { moving: false, sinceMs: null } };
try {
  store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
} catch { /* first run */ }

function save() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store), { mode: 0o600 });
  fs.renameSync(tmp, DATA_FILE);
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'POST' && url.pathname === '/owntracks') {
    if (!checkBasicAuth(req.headers.authorization, USERNAME, PASSWORD)) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      let payload;
      try { payload = JSON.parse(body); } catch { return sendJson(res, 400, { error: 'bad json' }); }
      const point = normalizePoint(payload, Date.now());
      if (!point) return sendJson(res, 200, []); // ack & ignore non-location payloads
      if (store.point && point.sampledAt <= store.point.sampledAt) {
        return sendJson(res, 200, []); // queued old point, ignore
      }
      store.state = updateState(store.point, store.state, point);
      store.point = point;
      save();
      // OwnTracks expects a JSON array response.
      return sendJson(res, 200, []);
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/spot') {
    if (!checkBasicAuth(req.headers.authorization, USERNAME, PASSWORD)) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    return sendJson(res, 200, buildSpot(store.point, loadPlaces(), store.state, Date.now()));
  }

  if (req.method === 'GET' && url.pathname === '/precise') {
    if (!checkBasicAuth(req.headers.authorization, USERNAME, PASSWORD)) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    if (!PRECISE_UNTIL || Date.now() > PRECISE_UNTIL) {
      return sendJson(res, 403, { error: 'precise mode is off (set PRECISE_UNTIL to a near-future ISO time to open it temporarily)' });
    }
    if (!store.point) return sendJson(res, 200, { status: 'waiting' });
    return sendJson(res, 200, {
      status: 'ok',
      lat: store.point.lat,
      lon: store.point.lon,
      sampledAt: new Date(store.point.sampledAt).toISOString(),
      preciseUntil: new Date(PRECISE_UNTIL).toISOString(),
    });
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: 'not found' });
});

server.listen(PORT, () => {
  console.log(`spotline listening on :${PORT} (POST /owntracks, GET /spot)`);
});
