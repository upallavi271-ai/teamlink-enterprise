/*
 * SEND TO ATS REACHES THE ATS AT ONCE (2026-12-04: "send to ats click chesthey ats loo ki povali immediate ga").
 * The portal's Send to ATS marks the application Shortlisted; TeamLink looks for those every minute (utils/jobPortalBridge.js pollShortlisted)
 * and puts them at Verify. This tells TeamLink to look NOW, right after a Send to ATS has been answered. Nothing waits for it and nothing breaks
 * without it: the one-minute look stays as the safety net.
 *   deps: { api, secret, fetchImpl? }
 */
export function atsNow(deps) {
  return function mw(req, res, next) {
    if (req.method === 'POST') {
      res.on('finish', () => {
        if (res.statusCode < 200 || res.statusCode > 299 || !deps.secret || !deps.api) return;
        Promise.resolve((deps.fetchImpl || fetch)(`${String(deps.api).replace(/\/+$/, '')}/api/public/job-portal/shortlisted-now`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-job-portal-secret': deps.secret }, body: '{}', signal: AbortSignal.timeout(30000),
        })).catch(() => { /* the one-minute look picks it up */ });
      });
    }
    next();
  };
}
