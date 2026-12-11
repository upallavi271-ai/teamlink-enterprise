// ---------------------------------------------------------------------------
// A CLIENT'S STATE, DISTRICT AND WORK STATUS, ON THE SERVER (founder 2026-12-03: "ee filters anni TL logins lo, recruiter logins lo vundali,
// requirements lo kuda vundali"): the Requirements list filters by its client's State / District / Work status the same way the Clients
// page reads them (pages/Clients.jsx stateOf / districtOf; utils/clientFollowLog.js workStatusFromFacts). Read-only; cached two minutes.
//   all() -> Map(clientId -> { state, district, desk })
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { placeFromTable } = require('./clientPlaceTable'); // the town its address names -> its district (2026-12-11)

const STATE_NAMES = ['Telangana', 'Andhra Pradesh', 'Karnataka', 'Tamil Nadu', 'Maharashtra', 'Kerala', 'Odisha', 'Gujarat', 'Rajasthan', 'Uttar Pradesh', 'Madhya Pradesh', 'Punjab', 'Haryana', 'Delhi', 'West Bengal', 'Bihar', 'Jharkhand', 'Chhattisgarh', 'Goa', 'Uttarakhand', 'Assam', 'Puducherry'];
const TTL_MS = 2 * 60 * 1000;
let CACHE = { at: 0, map: new Map(), p: null };

function placeName(v) {
  const t = String(v || '').split(',')[0].replace(/\s+/g, ' ').trim().replace(/[\s\-–.]+$/, '').replace(/^near\s+/i, '');
  if (!t || !/[a-z]/i.test(t)) return '';
  if (/^hyd\.?$/i.test(t)) return 'Hyderabad';
  if (t !== t.toLowerCase() && t !== t.toUpperCase()) return t;
  if (t.length <= 4 && t === t.toUpperCase()) return t;
  return t.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
}
function stateOf(c) {
  const own = String(c.state || '').trim();
  const hay = `${own} ${c.street || ''} ${c.location || ''}`.toLowerCase().replace(/tamilnadu/g, 'tamil nadu').replace(/\borissa\b/g, 'odisha').replace(/madhyapradesh/g, 'madhya pradesh').replace(/andhrapradesh/g, 'andhra pradesh').replace(/westbengal/g, 'west bengal').replace(/pondicherry/g, 'puducherry');
  const hit = STATE_NAMES.find((n) => n.toLowerCase() === own.toLowerCase()) || STATE_NAMES.find((n) => hay.includes(n.toLowerCase())); // the record's own State first
  if (hit) return hit;
  if (/\b(ap|a\.p\.)\b/i.test(`${own} ${c.street || ''}`)) return 'Andhra Pradesh';
  if (/\b(ts|t\.s\.)\b/i.test(`${own} ${c.street || ''}`)) return 'Telangana';
  return own ? placeName(own) : '';
}
// { state, district, city }: the record and its address first, then the table of towns
function placeOf(c) {
  const own = stateOf(c);
  const t = placeFromTable(c, own);
  return { state: own || t.state, district: t.district || districtOf(c), city: t.city };
}
function districtOf(c) {
  const t = `${c.street || ''}, ${c.location || ''}`.replace(/\n/g, ', ');
  const m = /([A-Za-z][A-Za-z .-]{1,40}?)\s*\(?\s*dist(?:rict)?\.?\s*\)?(?=[\s,.-]|$)/i.exec(t) || /\bdist(?:rict)?\.?\s*[:-]?\s*([A-Za-z][A-Za-z .-]{1,40})/i.exec(t);
  if (!m) return '';
  const name = m[1].split(',').pop().replace(/[-.\s]+$/g, '').replace(/^\s*[-.]+/, '').trim();
  return name.length >= 3 ? placeName(name) : '';
}

async function build() {
  const CFL = require('./clientFollowLog'); // eslint-disable-line global-require
  const LC = require('./clientLifecycle'); // eslint-disable-line global-require
  const clients = await prisma.client.findMany({ select: { id: true, name: true, state: true, street: true, location: true, billingAddress: true, status: true } });
  const marks = await prisma.appSetting.findMany({ where: { key: { startsWith: 'clientwork.' } } });
  const stored = new Map(marks.map((m) => { try { const v = JSON.parse(m.value); return [m.key.slice('clientwork.'.length), v]; } catch { return [m.key, {}]; } }));
  const facts = await CFL.requirementFacts(clients.map((c) => c.id));
  const map = new Map();
  clients.forEach((c) => {
    const st = stored.get(c.id) || {};
    const desk = CFL.workStatusFromFacts(st.status || null, { ...(facts.get(c.id) || {}), storedAt: st.at ? new Date(st.at).getTime() : 0, lifecycle: LC.lifecycleOf(c.status) });
    const pl = placeOf(c);
    map.set(c.id, { state: pl.state || null, district: pl.district || null, city: pl.city || null, desk: desk || null });
  });
  return map;
}
async function all() {
  if (CACHE.at && Date.now() - CACHE.at < TTL_MS) return CACHE.map;
  if (!CACHE.p) {
    CACHE.p = build().then((m) => { CACHE = { at: Date.now(), map: m, p: null }; return m; })
      .catch((e) => { CACHE.p = null; console.error('[clientPlaces]', e && e.message); return CACHE.map; }); // eslint-disable-line no-console
  }
  return CACHE.p;
}
// the client ids whose `field` (state | district | desk) is one of `values`
async function clientIdsWhere(field, values) {
  const want = new Set(values);
  const m = await all();
  return [...m].filter(([, v]) => want.has(v[field] || 'Not given')).map(([id]) => id);
}

module.exports = { all, clientIdsWhere, stateOf, districtOf, placeOf };
