// ---------------------------------------------------------------------------
// /api/portal/client/social : the "Social posts" client login connects its OWN social accounts (2026-12-08; marketing/clientSocial.js).
//   GET    /                   which sign-ins are set up in TeamLink, and the ids of the accounts this company connected itself
//   POST   /connect            { platform: facebook | youtube | linkedin, pageId? }  -> { url } of Facebook's / Google's / LinkedIn's own sign-in page
//   GET    /facebook/pages?k=  the Pages the person manages, after Facebook sent the browser back to /client-accounts?facebook=pick&k=..
//   POST   /facebook/pages     { k, ids }  the Pages ticked are kept, each with its Instagram account
//   DELETE /:id                remove an account the company connected itself
// Behind login (requireAuth) + the client wall (utils/externalPortalAuth.js allows /api/portal/client/*) + the "Approve our creative work" tick; only the login's own company.
// ---------------------------------------------------------------------------
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const CT = require('../utils/clientPortalTypes');
const Phone = require('../marketing/clientPhone');
const Social = require('../marketing/clientSocial');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const send = (res, out) => (out && out.error ? res.status(out.status || 400).json({ error: out.error }) : res.json(out));
const guard = (req, res, next) => {
  const u = req.user;
  if (!Phone.isClientUser(u)) return res.status(403).json({ error: 'This is for client logins.' });
  if (!CT.hasCap(u, 'CREATIVE')) return res.status(403).json({ error: 'Social media posts are not part of your access yet: ask your TeamLink contact to add them.' });
  return next();
};
router.use((req, res, next) => { res.set({ 'Cache-Control': 'no-store' }); next(); });
router.use(requireAuth, guard);
router.get('/', wrap(async (req, res) => send(res, await Social.view(req.user))));
router.post('/connect', wrap(async (req, res) => send(res, await Social.start(req.user, req, req.body || {}))));
router.get('/facebook/pages', wrap(async (req, res) => send(res, await Social.pages(req.user, String(req.query.k || '')))));
router.post('/facebook/pages', wrap(async (req, res) => send(res, await Social.pickPages(req.user, String((req.body || {}).k || ''), (req.body || {}).ids))));
router.delete('/:id', wrap(async (req, res) => send(res, await Social.disconnect(req.user, req.params.id))));

module.exports = router;
