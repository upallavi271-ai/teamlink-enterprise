// ---------------------------------------------------------------------------
// GSTIN -> THE OFFICIAL NAME (founder 2026-11-30: "clients ki gstin numbers vunnai, avi enter cheyyaganey, vaalla official names
// raavali"). The legal name, trade name, address and status registered with GST, read from a GST verification service (Cashfree
// Secure ID: POST /verification/gstin, headers x-client-id / x-client-secret, body { GSTIN }). The keys live in Administration >
// Integrations > "GST lookup" (utils/integrationStore.js, the secret encrypted); nothing is looked up without them.
//
// The GST portal's own search has a captcha and is never automated. A number is checked for its checksum first (utils/gstin.js), so
// a typing slip costs no call; an answer is kept for 30 days (AppSetting gstlookup.<GSTIN>), so the same number is paid for once.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { checkGstin, stateName } = require('./gstin');

const KEEP_MS = 30 * 86400000;
const CHANNEL = 'gst-lookup';

async function keys() {
  const { readConfig } = require('./integrationStore'); // eslint-disable-line global-require
  const c = await readConfig(CHANNEL).catch(() => null);
  const v = (c && c.values) || {};
  const id = String(v['Client ID'] || '').trim();
  const secret = String(v['Client secret'] || '').trim();
  if (!id || !secret) return null;
  const sandbox = /sandbox|test/i.test(String(v.Environment || ''));
  return { id, secret, url: sandbox ? 'https://sandbox.cashfree.com/verification/gstin' : 'https://api.cashfree.com/verification/gstin' };
}

// GSTIN -> { ok, gstin, state, pan, legalName, tradeName, address, pincode, status, constitution, registeredOn, cached } or
// { ok: false, error, notConnected?, invalid? }. The state and PAN come from the number itself even when no service is connected.
async function lookup(raw) {
  const gstin = String(raw || '').toUpperCase().replace(/\s+/g, '');
  const chk = checkGstin(gstin);
  if (!chk || !chk.ok) return { ok: false, invalid: true, error: (chk && chk.error) || 'This is not a valid GSTIN (15 characters, the last one a check letter).' };
  const fromNumber = { gstin, state: stateName(gstin.slice(0, 2)) || null, pan: gstin.slice(2, 12) };
  const cacheKey = `gstlookup.${gstin}`;
  const kept = await prisma.appSetting.findUnique({ where: { key: cacheKey } }).catch(() => null);
  if (kept) {
    try { const v = JSON.parse(kept.value); if (Date.now() - new Date(v.at).getTime() < KEEP_MS) return { ...v.data, cached: true }; } catch { /* look it up again */ }
  }
  const k = await keys();
  if (!k) return { ok: false, notConnected: true, ...fromNumber, error: 'The GST lookup service is not connected yet (Administration > Integrations > GST lookup).' };
  let res; let body;
  try {
    res = await fetch(k.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-client-id': k.id, 'x-client-secret': k.secret },
      body: JSON.stringify({ GSTIN: gstin }),
      signal: AbortSignal.timeout(15000),
    });
    body = await res.json().catch(() => ({}));
  } catch (e) {
    return { ok: false, ...fromNumber, error: 'The GST lookup service did not answer. Try again in a minute.' };
  }
  if (!res.ok) {
    const code = String((body && body.code) || '');
    const why = res.status === 401 ? 'The GST lookup keys are not right (Administration > Integrations > GST lookup).'
      : code === 'insufficient_balance' ? 'The GST lookup account has no balance left.'
        : res.status === 429 ? 'Too many GST lookups just now. Try again in a minute.'
          : (body && body.message) || `GST lookup failed (${res.status}).`;
    return { ok: false, ...fromNumber, error: why };
  }
  if (!body || body.valid === false || !body.legal_name_of_business) {
    const out = { ok: false, ...fromNumber, notFound: true, error: (body && body.message) || 'This GSTIN is not registered with GST.' };
    await prisma.appSetting.upsert({ where: { key: cacheKey }, create: { key: cacheKey, value: JSON.stringify({ at: new Date().toISOString(), data: out }) }, update: { value: JSON.stringify({ at: new Date().toISOString(), data: out }) } }).catch(() => {});
    return out;
  }
  const split = body.principal_place_split_address || {};
  const data = {
    ok: true,
    ...fromNumber,
    legalName: String(body.legal_name_of_business || '').trim(),
    tradeName: String(body.trade_name_of_business || '').trim() || null,
    address: String(body.principal_place_address || '').trim() || null,
    pincode: split.pincode ? String(split.pincode) : null,
    city: split.city || split.district || null,
    status: body.gst_in_status || null,
    constitution: body.constitution_of_business || null,
    registeredOn: body.date_of_registration || null,
  };
  if (split.state) data.state = split.state;
  await prisma.appSetting.upsert({ where: { key: cacheKey }, create: { key: cacheKey, value: JSON.stringify({ at: new Date().toISOString(), data }) }, update: { value: JSON.stringify({ at: new Date().toISOString(), data }) } }).catch(() => {});
  return data;
}

module.exports = { lookup, CHANNEL };
