// ---------------------------------------------------------------------------
// SIGN-IN WITH A CODE FOR THE DIGITAL MARKETING CLIENT, mounted by routes/auth.js at /api/auth/phone (utils/clientPhoneLogin.js has the story). No session yet, so no requireAuth.
// The one box takes a mobile number or an email.
//
//   POST /send     { who }                                  -> { sentVia, masked, kind, ttlMinutes, resendInSeconds }   (the same answer for a known and an unknown number / email)
//   POST /verify   { who, code }                            -> the normal { token, user, passwordNotSet } for a client login of this number / email, or
//                                                              { state: 'new', ticket, masked, kind } (ask name, business and the other contact) | { state: 'waiting' } | { state: 'declined', message }
//   POST /signup   { ticket, name, business, email?, mobile? } -> { waiting: true, masked }   (a request for the Admins; nothing is created until one approves)
// (choosing a password after the code is POST /api/auth/phone/password in routes/auth.js: it needs the new session.)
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
  const whoOf = (req) => {
    const b = req.body || {};
    const who = CP.parseWho(b.who != null ? b.who : (b.mobile != null ? b.mobile : b.email));
    if (!who) throw CP.fail(400, 'Enter your 10-digit mobile number or your email.');
    return who;
  };

  router.post('/send', rateLimit({ bucket: 'client-phone-send', max: 12, windowMs: 3600e3, message: 'Too many tries from your network. Please wait an hour and try again.' }), handle(async (req, res) => {
    const who = whoOf(req);
    return res.json(await CP.sendCode({ who, ip: ipOf(req) }));
  }));

  router.post('/verify', rateLimit({ bucket: 'client-phone-verify', max: 40, windowMs: 600e3, message: 'Too many tries from your network. Please wait a few minutes and try again.' }), handle(async (req, res) => {
    const who = whoOf(req);
    const codeId = await CP.checkCode({ who, code: (req.body || {}).code, ip: ipOf(req) });
    const found = await CP.findLogin(who);
    if (found.kind === 'login') {
      await CP.markSignedIn(codeId, found.user.id);
      await logAudit({ userId: found.user.id, action: 'Signed in with a code (digital marketing client)', entity: 'User', entityId: found.user.id, toValue: CP.maskWho(who), reason: `IP ${ipOf(req)}` });
      // a login that never chose its own password is offered to choose one now (the page asks; it can be left for later)
      return finishSignIn(req, res, found.user, { mfaPassed: true, extra: { passwordNotSet: !found.user.passwordChangedAt } });
    }
    if (found.kind === 'refused') return res.status(403).json({ error: found.why });
    if (found.kind === 'many') return res.status(409).json({ error: `This ${who.kind === 'email' ? 'email' : 'number'} is used by more than one login. Please sign in with your email and password.` });
    return res.json(await CP.stateOfUnknown(who));
  }));

  router.post('/signup', rateLimit({ bucket: 'client-phone-signup', max: 10, windowMs: 3600e3 }), handle(async (req, res) => {
    const b = req.body || {};
    return res.json(await CP.submitSignup({ ticket: b.ticket, name: b.name, business: b.business, email: b.email, mobile: b.mobile, ip: ipOf(req) }));
  }));

  return router;
};
