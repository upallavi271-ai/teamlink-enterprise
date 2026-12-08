// ---------------------------------------------------------------------------
// /api/portal/client/plan : "MY PLAN" for the "Social posts" CLIENT LOGIN (the phone app, 2026-12-08). The client sees the three plans and their prices with GST, starts its one free week
// (no card), pays once for the months it chooses through a Razorpay payment link, and sees its payments. Everything is in marketing/clientSelfPlan.js.
//   GET  /         the plans, prices, the free week, the plan running now, an open payment, the payments made
//   POST /trial    { plan }                     start the free week (once per company)
//   POST /pay      { plan, months, gstin }      open a Razorpay payment link for that plan and months (GST added); answers { url } to go to
//   POST /check                                 ask Razorpay whether the company's open payment links are paid (after coming back from Razorpay, or "I have paid")
// Behind login (requireAuth) + the client wall (utils/externalPortalAuth.js allows /api/portal/client/*) + the "Approve our creative work" tick, and ONLY the login's own company.
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const CT = require('../utils/clientPortalTypes');
const Phone = require('../marketing/clientPhone');
const Plan = require('../marketing/clientSelfPlan');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const send = (res, out) => (out && out.error ? res.status(out.status || 400).json({ error: out.error }) : res.json(out));
const guard = (req, res, next) => {
  const u = req.user;
  if (!Phone.isClientUser(u)) return res.status(403).json({ error: 'This is for client logins.' });
  if (!CT.hasCap(u, 'CREATIVE')) return res.status(403).json({ error: 'Plans are not part of your access yet: ask your TeamLink contact to add them.' });
  return next();
};
router.use((req, res, next) => { res.set({ 'Cache-Control': 'no-store' }); next(); });
router.use(requireAuth, guard);
router.get('/', wrap(async (req, res) => send(res, await Plan.status(req.user))));
router.post('/trial', wrap(async (req, res) => send(res, await Plan.startTrial(req.user, req.body || {}))));
router.post('/pay', wrap(async (req, res) => send(res, await Plan.pay(req.user, req.body || {}, req))));
router.post('/check', wrap(async (req, res) => send(res, await Plan.check(req.user))));

module.exports = router;
