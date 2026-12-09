// ---------------------------------------------------------------------------
// HOW MANY TIMES A PERSON WAS REJECTED (founder 2026-12-09: "oka candidate multiple times reject ithey, ey candidate enni times reject
// ayyaaru ani dashboard lo teliyali").
//
// A person counts once per requirement they were rejected on: the application is at Rejected now, or was moved to Rejected at some
// point (then opened again). The same requirement rejected twice is one. Only people rejected on two or more requirements are kept.
//
//   load({ fresh })   reads it (cached 2 minutes, one read at a time) -> Map candidateId -> { n, clients (how many different), list: ['REQ-0059 · MGM Hospitals', ...] }
//   peek(id)          the cached entry, or null (call load() first)
// Read-only; the whole company (a person's rejections elsewhere count too - that is the point).
// ---------------------------------------------------------------------------
const prisma = require('../db');

const MAX_AGE_MS = 2 * 60 * 1000;
let map = new Map();
let at = 0;
let reading = null;

async function read() {
  const rows = await prisma.$queryRawUnsafe(`
    SELECT a."candidateId" AS "cid", a."id" AS "aid", r."reqCode" AS "code", cl."name" AS "client", a."updatedAt" AS "at"
    FROM "Application" a
    LEFT JOIN "Requirement" r ON r."id" = a."requirementId"
    LEFT JOIN "Client" cl ON cl."id" = r."clientId"
    WHERE a."stage" = 'REJECTED'
       OR a."id" IN (SELECT DISTINCT "applicationId" FROM "ApplicationStageEvent" WHERE "toStage" = 'REJECTED')`);
  const by = new Map();
  rows.forEach((x) => {
    if (!x.cid) return;
    const e = by.get(x.cid) || { ids: new Set(), clients: new Set(), list: [] };
    if (e.ids.has(x.aid)) return;
    e.ids.add(x.aid);
    if (x.client) e.clients.add(x.client);
    e.list.push([x.code, x.client].filter(Boolean).join(' · ') || 'A requirement');
    by.set(x.cid, e);
  });
  const out = new Map();
  by.forEach((e, cid) => { if (e.ids.size >= 2) out.set(cid, { n: e.ids.size, clients: e.clients.size, clientNames: [...e.clients], list: e.list }); });
  return out;
}

async function load({ fresh = false } = {}) {
  if (!fresh && at && Date.now() - at < MAX_AGE_MS) return map;
  if (!reading) {
    reading = read().then((m) => { map = m; at = Date.now(); return m; }).finally(() => { reading = null; });
  }
  return reading;
}

const peek = (cid) => (cid && map.get(cid)) || null;

module.exports = { load, peek };
