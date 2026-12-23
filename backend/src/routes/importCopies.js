// Removing the copies the 22 Dec interview sheet made (utils/importCopies.js). Admin / Super Admin only.
//   GET  /api/import-copies          how many of the listed copies are still there (nothing changes)
//   GET  /api/import-copies/list     which would be removed and which left, with the reason (nothing changes)
//   POST /api/import-copies/remove   { confirm: 'REMOVE' }
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const copies = require('../utils/importCopies');

const router = express.Router();
router.use(requireAuth);
router.use(require('../utils/permissions').requireInternal);
router.use((req, res, next) => {
  const admin = ['SUPER_ADMIN', 'ADMIN'].some((r) => [req.user.role, req.user.atsRole].includes(r));
  return admin ? next() : res.status(403).json({ error: 'Only an Admin can remove import copies.' });
});

router.get('/', async (req, res, next) => {
  try { res.json({ present: await copies.present() }); } catch (err) { next(err); }
});

router.get('/list', async (req, res, next) => {
  try { res.json(await copies.preview()); } catch (err) { next(err); }
});

router.post('/remove', express.json(), async (req, res, next) => {
  try {
    if (String((req.body && req.body.confirm) || '').trim().toUpperCase() !== 'REMOVE') return res.status(400).json({ error: 'Type REMOVE to confirm.' });
    const out = await copies.run(req.user);
    if (out.busy) return res.status(409).json({ error: 'Removing is already going on.' });
    return res.json(out);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
