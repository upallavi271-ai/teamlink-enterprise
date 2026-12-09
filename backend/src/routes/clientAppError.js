// POST /api/portal/client/app-error : a screen crashed on a client login's phone (2026-12-09). The signed-in client app sends a short note
// (marketing/clientAppError.js decides what TeamLink sees). Behind login; anyone who is not a client login is answered "ok" and nothing is kept.
// The app ignores the answer (a failed note is never shown to the client); the body is read by the server's own JSON parser and the note is clipped here.
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const Phone = require('../marketing/clientPhone');
const E = require('../marketing/clientAppError');

const router = express.Router();
router.use(requireAuth);
router.post('/', async (req, res) => {
  if (!Phone.isClientUser(req.user)) return res.json({ ok: true });
  await E.report(req.user, req.body || {});
  return res.json({ ok: true });
});
module.exports = router;
