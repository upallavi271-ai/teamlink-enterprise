// ---------------------------------------------------------------------------
// MOBILE SIGN-IN FOR THE DIGITAL MARKETING CLIENT, mounted by routes/auth.js at /api/auth/phone (utils/clientPhoneLogin.js has the story). No session yet, so no requireAuth.
//
//   POST /send     { mobile }                          -> { sentVia, masked, ttlMinutes, resendInSeconds }   (the same answer for a known and an unknown number)
//   POST /verify   { mobile, code }                    -> the normal { token, user } for a client login of this number, or
//                                                         { state: 'new', ticket, masked } (ask name, business, email) | { state: 'waiting' } | { state: 'declined', message }
//   POST /signup   { ticket, name, business, email }   -> { waiting: true, masked }   (a request for the Admins; nothing is created until one approves)
// Each step has its own network-address limit on top of the per-number limits inside the util.
// ---------------------------------------------------------------------------
const express = require('express');
const CP = require('../utils/clientPhoneLogin');
const { rateLimit } = require('../utils/publicRateLimit');
const { ipOf } = require('../utils/clientIp');
const { logAudit } = require('../utils/audit');

module.exports = function clientPhoneRouter({ finishSignIn }) {
  const router = express.Router();
  // a refusal made on purpose (status + plain words) is answered as it is; anything else goes to the app's error handler
  const handle = (fn) => async (req, res, next) => {
    try { await fn(req, res, next); } catch (e) {
      if (e && e.status && e.status < 600) return res.status(e.status).json({ error: e.message, ...(e.extra || {}) });
      return next(e);
    }
  };
  const mobileOf = (req) => {
    const m = CP.normalise((req.body || {}).mobile);
    if (!m) throw CP.fail(400, 'Enter your 10-digit mobile number.');
    return m;
  };

  router.post('/send', rateLimit({ bucket: 'client-phone-send', max: 12, windowMs: 3600e3, message: 'Too many tries from your network. Please wait an hour and try again.' }), handle(async (req, res) => {
    const mobile = mobileOf(req);
    return res.json(await CP.sendCode({ mobile, ip: ipOf(req) }));
  }));

  router.post('/verify', rateLimit({ bucket: 'client-phone-verify', max: 40, windowMs: 600e3, message: 'Too many tries from your network. Please wait a few minutes and try again.' }), handle(async (req, res) => {
    const mobile = mobileOf(req);
    await CP.checkCode({ mobile, code: (req.body || {}).code, ip: ipOf(req) });
    const found = await CP.findLogin(mobile);
    if (found.kind === 'login') {
      await logAudit({ userId: found.user.id, action: 'Signed in with a mobile code (digital marketing client)', entity: 'User', entityId: found.user.id, toValue: CP.mask(mobile), reason: `IP ${ipOf(req)}` });
      return finishSignIn(req, res, found.user, { mfaPassed: true });
    }
    if (found.kind === 'refused') return res.status(403).json({ error: found.why });
    if (found.kind === 'many') return res.status(409).json({ error: 'This number is used by more than one company. Please sign in with your email and password.' });
    return res.json(await CP.stateOfUnknown(mobile));
  }));

  router.post('/signup', rateLimit({ bucket: 'client-phone-signup', max: 10, windowMs: 3600e3 }), handle(async (req, res) => {
    const b = req.body || {};
    return res.json(await CP.submitSignup({ ticket: b.ticket, name: b.name, business: b.business, email: b.email, ip: ipOf(req) }));
  }));

  return router;
};
