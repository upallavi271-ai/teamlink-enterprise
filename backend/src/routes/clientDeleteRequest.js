// POST /api/portal/client/delete-request : a client login asks TeamLink to delete their login and data (2026-12-26; Google Play's account-deletion rule).
// Behind login, client logins only (anyone else is answered 403 with words). marketing/clientDeleteRequest.js tells the Admins and writes the Audit row; nothing is deleted here.
// A failure is answered 500 with words, never 502 / 503 (the app's save-retry would send a POST again on those).
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const D = require('../marketing/clientDeleteRequest');

const router = express.Router();
router.use(requireAuth);
router.post('/', async (req, res) => {
  try {
    return res.json(await D.ask(req.user));
  } catch (e) {
    if (e && e.status === 403) return res.status(403).json({ error: e.message });
    // eslint-disable-next-line no-console
    console.error('[client delete request] could not record it: %s', e && e.message);
    return res.status(500).json({ error: 'Your request could not be sent just now. Please try again in a few minutes.' });
  }
});
module.exports = router;
