const { PrismaClient } = require('@prisma/client');

// LONG LISTS OF IDS. Prisma assumes SQLite takes at most 999 values in one query and cuts a longer "id in (...)" into pieces - which it refuses to do
// when the query also has a NOT in it (error P2029, "requires this query to be split"). The Interview Calendar, the follow-ups and the applications
// list did not open for a recruiter whose work is over a thousand applications (found 2026-12-10). The SQLite inside Prisma takes 32,766; 20,000 here.
if (!process.env.QUERY_BATCH_SIZE) process.env.QUERY_BATCH_SIZE = '20000';

const prisma = new PrismaClient();

// ---------------------------------------------------------------------------
// SQLITE WRITE SETTINGS.
//
// Measured on this database, importing real data: 19.4ms per write with the
// defaults, 3.2ms with the two pragmas below. Six times faster, and the
// difference between a twenty-minute data import and a four-minute one — but
// it matters far more for ordinary use, because every one of those 19ms was a
// request waiting on the disk.
//
//   journal_mode=WAL    Writers stop blocking readers. In the default DELETE
//                       mode a single write locks the whole database, so one
//                       person saving a candidate stalls everybody else's
//                       screens. WAL is stored in the database file, so it is
//                       set once and stays set; it is repeated here so a fresh
//                       database gets it too.
//
//   synchronous=NORMAL  The default FULL fsyncs to disk on every single
//                       statement. NORMAL fsyncs at checkpoints instead.
//                       With WAL this is the configuration SQLite itself
//                       recommends: a crash of this application cannot corrupt
//                       or lose a committed transaction, and only a power cut
//                       or an OS crash could lose the last few. For a business
//                       app on one machine that is the right trade; an
//                       application that must survive a power cut mid-write
//                       would set FULL back and pay the 19ms.
//
// Applied per connection and on startup. Failures are logged, never thrown —
// a pragma that does not take is slow, not broken, and taking the whole API
// down over it would be a far worse outcome than the speed.
// ---------------------------------------------------------------------------
// Each pragma is applied on its own, because one failing must not skip the
// rest — and `PRAGMA journal_mode` RETURNS THE NEW MODE, which means it has to
// go through $queryRaw. Sending it through $executeRaw fails with "Execute
// returned results, which is not allowed in SQLite", and when all three shared
// one try block that error silently cost us synchronous=NORMAL as well.
(async () => {
  const pragma = async (sql, returnsRows) => {
    try {
      if (returnsRows) await prisma.$queryRawUnsafe(sql);
      else await prisma.$executeRawUnsafe(sql);
    } catch (err) {
      console.error(`[db] pragma failed (${sql}) —`, err.message.split('\n')[0]);
    }
  };
  await pragma('PRAGMA journal_mode=WAL', true);
  await pragma('PRAGMA synchronous=NORMAL', false);
  // Wait rather than fail when another connection holds the write lock.
  // busy_timeout also reports the value it set, so it reads like a query too.
  await pragma('PRAGMA busy_timeout=5000', true);
  // JOINING DESIGNATION: designation is written from many places (edit form, import, transfer, approval), so the database
  // itself keeps the old value the first time it changes. Made here, not only in a migration, so a rebuilt table gets it back.
  await pragma(`CREATE TRIGGER IF NOT EXISTS "Employee_keep_joining_designation" AFTER UPDATE OF "designation" ON "Employee"
    WHEN COALESCE(NEW."joiningDesignation", '') = '' AND COALESCE(OLD."designation", '') <> '' AND OLD."designation" IS NOT NEW."designation"
    BEGIN UPDATE "Employee" SET "joiningDesignation" = OLD."designation" WHERE "id" = NEW."id"; END`, false);
  await pragma(require('./utils/joiningDesignationRule').FIRST_DEPARTMENT_TRIGGER, false); // eslint-disable-line global-require
})();

// joindesig_: a new employee, whichever screen or import adds them, gets the joining designation of their department unless one
// was given (utils/joiningDesignationRule.js, founder 2026-12-05). Done before the write, so the offer letter made on Add has it.
prisma.$use(async (params, next) => {
  if (params.model === 'Employee' && params.args && ['create', 'createMany', 'upsert'].includes(params.action)) {
    const { fill } = require('./utils/joiningDesignationRule'); // eslint-disable-line global-require
    if (params.action === 'upsert') fill(params.args.create);
    else [].concat(params.args.data).forEach(fill);
  }
  return next(params);
});

// specfmt_: a candidate's specialization is saved in one correct format whoever writes it - form, edit, sheet import, job portal (utils/specCanon.js,
// founder 2026-12-02: "vallu yela enter chesina, correct format lo theeskuney laaga arrange cheyyu"). Never throws.
prisma.$use(async (params, next) => {
  if (params.model === 'Candidate') { try { require('./utils/specCanon').hookArgs(params); } catch { /* saved as written */ } } // eslint-disable-line global-require
  return next(params);
});

// owner_: a new application that names no recruiter takes the one recruiter who already holds the candidate (utils/ownerOfNew.js,
// founder 2026-12-02: an imported application showed under the seat's recruiter instead). Never throws.
prisma.$use(async (params, next) => {
  if (params.model === 'Application' && (params.action === 'create' || params.action === 'createMany')) await require('./utils/ownerOfNew').fill(prisma, params); // eslint-disable-line global-require
  return next(params);
});

// dup_: every way a candidate comes in or changes gets its duplicate check (utils/candidateDupHook.js).
// Never throws; answers nothing when the duplicate tables are not there.
prisma.$use(async (params, next) => {
  const result = await next(params);
  if (params.model === 'Candidate' || params.model === 'CandidateResume' || params.model === 'CandidateDocument') {
    try { await require('./utils/candidateDupHook').after(params, result); } catch (err) { console.error('[dup] hook:', err.message); } // eslint-disable-line global-require
  }
  return result;
});

// autoscreen_: a new application on a job with "Auto-screen new applications" ON is screened a few seconds later (utils/autoScreen.js).
// Every door (portal, careers page, job boards, imports, Add) writes through here; never throws, nothing happens while no job has it on.
prisma.$use(async (params, next) => {
  const result = await next(params);
  if (params.model === 'Application' && params.action === 'create' && result && result.id) {
    try { require('./utils/autoScreen').onNewApplication(result.id); } catch { /* the sweep catches it */ } // eslint-disable-line global-require
  }
  return result;
});

// jobdup_: every way a job is created or changed keeps the duplicate-jobs worklist fresh (utils/jobDupHook.js).
// Only marks a cache stale; never throws, writes nothing.
prisma.$use(async (params, next) => {
  const result = await next(params);
  if (params.model === 'Requirement' || params.model === 'RequirementPosting') {
    try { require('./utils/jobDupHook').after(params); } catch { /* the worklist refreshes on its own */ } // eslint-disable-line global-require
  }
  return result;
});

// tlpartners_: a requirement saved with a partnered TL (utils/tlPartners.js, founder 2026-11-26: Education - Usha + Sirisha) gets the
// rest of the group as "also assigned" TLs, from whichever screen made or changed it. Runs after the save; never throws.
prisma.$use(async (params, next) => {
  const result = await next(params);
  if (params.model === 'Requirement' && (params.action === 'create' || params.action === 'update' || params.action === 'upsert') && result && result.id) {
    const id = result.id;
    setImmediate(() => { try { require('./utils/tlPartners').syncJob(id).catch(() => {}); } catch { /* next save catches up */ } }); // eslint-disable-line global-require
  }
  return result;
});

// vendorlink_: a bill booked in Accounts is linked to its vendor by the vendor's id the moment it is saved (utils/vendorExpenseLink.js).
// Only fills vendorId when the vendor text matches exactly one vendor master record; never throws.
prisma.$use(async (params, next) => {
  if (params.model === 'OfficeExpense' && (params.action === 'create' || params.action === 'update')) {
    try { await require('./utils/vendorExpenseLink').before(prisma, params); } catch (err) { console.error('[vendorlink] hook:', err.message); } // eslint-disable-line global-require
  }
  return next(params);
});

// owner_: an application created without a recruiter (portal, job board, careers page, import ...) goes to the requirement's own
// recruiter (utils/applicationOwner.js, founder 2026-10-26). Never throws.
prisma.$use(async (params, next) => {
  if (params.model === 'Application' && params.action === 'create') {
    try { await require('./utils/applicationOwner').before(prisma, params); } catch (err) { console.error('[owner] hook:', err.message); } // eslint-disable-line global-require
  }
  const result = await next(params);
  // a response routed to one of the job's response recipients: their bell, after the save (utils/responseRecipients.js)
  if (params.respRouted) { try { require('./utils/responseRecipients').afterRouted(result, params.respRouted); } catch { /* only the bell */ } } // eslint-disable-line global-require
  return result;
});

// scorehist_: every change of an application's Fit score (matchScore) is kept with its date, weights version and reason (utils/scoreHistory.js);
// a requirement whose key fields change re-scores its open applications in the background. Never throws, never waits.
prisma.$use(async (params, next) => {
  const result = await next(params);
  if (params.model === 'Application' && (params.action === 'create' || params.action === 'update')) {
    try { await require('./utils/scoreHistory').afterApplicationWrite(params, result); } catch { /* the trail catches up on the next change */ } // eslint-disable-line global-require
  } else if (params.model === 'Requirement' && params.action === 'update') {
    try { require('./utils/scoreHistory').afterRequirementWrite(params, result); } catch { /* the Fit catches up on the next change */ } // eslint-disable-line global-require
  }
  return result;
});

// seat_: a Naukri / Shine mailbox follows its HRMS position at once (founder 2026-10-29: "aa recruiter position kii avaraina ostey
// automatic gaa aa recruiter kii assign ayii povali"): any write to a seat, a seat tenure or a person's status / joining / email
// asks utils/mailboxSeats.js to move the mailboxes to the new holder (debounced, in the background). Never throws, never waits.
prisma.$use(async (params, next) => {
  const result = await next(params);
  if (/^(create|createMany|update|updateMany|upsert|delete|deleteMany)$/.test(params.action)) {
    try { require('./utils/mailboxSeats').afterWrite(params); } catch { /* the hourly run catches up */ } // eslint-disable-line global-require
  }
  return result;
});

// webmail_: a status written for a person (exit, relieve, rejoin, import, edit) closes or opens their company webmail sign-in a few seconds later
// (utils/webmailAccess.js, founder 2026-12-05). Never throws, never waits; the 5-minute run catches anything missed.
prisma.$use(async (params, next) => {
  const result = await next(params);
  if (params.model === 'Employee' && /^(create|createMany|update|updateMany|upsert)$/.test(params.action)) {
    try { require('./utils/webmailAccess').afterWrite(params); } catch { /* the 5-minute run catches up */ } // eslint-disable-line global-require
    // assets_: a person who left hands their assets on to their seat a few seconds later (assetsOnExit in utils, founder 2026-12-07); same 5-minute run.
    try { require('./utils/assetsOnExit').afterWrite(params); } catch { /* the 5-minute run catches up */ } // eslint-disable-line global-require
  } else if (params.model === 'PositionAssignment' && /^(create|createMany|update|updateMany|upsert)$/.test(params.action)) {
    // assets_: somebody put in a seat gets the assets kept for that seat, a few seconds later
    try { require('./utils/assetsOnExit').afterWrite(params); } catch { /* the 5-minute run catches up */ } // eslint-disable-line global-require
  }
  return result;
});

// push_: a notification written for a person is also sent to the phones they switched alerts on for (utils/webPush.js).
// Runs after the write, in the background; a person with no phone registered costs one indexed count. Never throws, never waits.
prisma.$use(async (params, next) => {
  const startedAt = new Date(Date.now() - 1000);
  const result = await next(params);
  if (params.model === 'Notification' && (params.action === 'create' || params.action === 'createMany')) {
    try {
      const push = require('./utils/webPush'); // eslint-disable-line global-require
      if (params.action === 'create') push.onNotification(result);
      else push.onNotificationRows([].concat((params.args && params.args.data) || []), startedAt);
    } catch (err) { console.error('[push] hook:', err.message); }
  }
  return result;
});
// mkonly_: a company that buys ONLY digital marketing (Client.marketingOnly, made by AI Marketing > Client plans > Client login) is NOT an ATS client (founder 2026-11-25: "it must show only in
// AI Marketing"). Every ordinary LIST read of Client (findMany / findFirst / count / aggregate / groupBy: the Clients list, pickers, dashboards, counts, reminders, duplicate checks) leaves it out.
// A query that NAMES the field (marketingOnly: ...) sees what it asks for: that is how AI Marketing finds its own records. Reads by id (findUnique: the client login finds its own company) and
// every write are untouched. Never throws.
const CLIENT_LIST_READS = new Set(['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy']);
prisma.$use(async (params, next) => {
  if (params.model === 'Client' && CLIENT_LIST_READS.has(params.action)) {
    try {
      if (!params.args) params.args = {};
      const w = params.args.where;
      if (!(w && JSON.stringify(w).includes('"marketingOnly"'))) params.args.where = w ? { AND: [w, { marketingOnly: false }] } : { marketingOnly: false };
    } catch { /* an unusual where: the query runs as it was written */ }
  }
  return next(params);
});
// busy_: "database is locked" (SQLITE_BUSY) on a single write means another write held the database longer than the 5-second wait, and THIS write did
// nothing. It is tried again up to 3 more times (0.4 s, 1.2 s, 2.4 s) instead of failing - the monitoring agents' uploads, Omni events and audit lines were being
// lost that way (1,494 times in the error log, 2026-11-26). Writes inside an interactive transaction are never retried here (the transaction decides).
const BUSY_WRITES = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany', 'executeRaw', 'executeRawUnsafe', '$executeRaw', '$executeRawUnsafe']);
const isBusy = (e) => /database is locked|SQLITE_BUSY|database table is locked/i.test(String((e && e.message) || ''));
prisma.$use(async (params, next) => {
  if (!BUSY_WRITES.has(params.action) || params.runInTransaction) return next(params);
  const waits = [400, 1200, 2400];
  for (let i = 0; ; i += 1) {
    try { return await next(params); } catch (e) { // eslint-disable-line no-await-in-loop
      if (i >= waits.length || !isBusy(e)) throw e;
      await new Promise((r) => setTimeout(r, waits[i])); // eslint-disable-line no-await-in-loop
    }
  }
});
// teampop_: every ATS change (new application, step move, interview, joining, rejection, new requirement, new client) becomes a pop-up for everyone
// concerned (utils/teamPopups.js, founder 2026-11-27). Gathered a few seconds, then told; never throws, never slows the write beyond one read.
prisma.$use(async (params, next) => {
  const TP = require('./utils/teamPopups'); // eslint-disable-line global-require
  let watch = false;
  try { watch = TP.watches(params); } catch { watch = false; }
  if (!watch) return next(params);
  const was = await TP.before(params).catch(() => null);
  const result = await next(params);
  try { TP.after(params, result, was); } catch (err) { console.error('[team-popups] hook:', err.message); } // eslint-disable-line no-console
  return result;
});
// sealnotes_: the edits TeamLink itself makes to old audit lines (decisions, merges, a deleted login) are noted, so the nightly tamper
// check can tell them from a change made behind the app's back (utils/auditSealNotes.js, 2026-12-04).
require('./utils/auditSealNotes').hook(prisma);
// keys_: "settings whose key starts with ..." by the key index, not by reading all half a million settings (utils/settingKeys.js, 2026-12-04:
// three of those searches run before every request and stalled TeamLink for a minute after updates).
prisma.$use(require('./utils/settingKeys').prismaHook());
// atsver_: any ATS write raises the "ATS data changed" number (open histories / search reload) and clears the joinings / drops / rejections caches
// at once (utils/atsVersion.js, founder 2026-11-27: "ats lo updates ayina prathi saari, annitlo update avvali")
prisma.$use(require('./utils/atsVersion').prismaHook());
// memo_: a write made by the server itself (job, import, hook) raises the data version the short answer memo is keyed on (utils/responseMemo.js)
prisma.$use(require('./utils/responseMemo').prismaHook());
// joined_: a person marked Joined on one requirement is closed on the others still waiting at Selected / Offer (utils/joinedElsewhere.js, 2026-11-28).
require('./utils/joinedElsewhere').hook(prisma);
// one fact, every screen: interview done -> the step; the step moved on -> the calendar; Joined -> the joining fields (utils/stepSync.js, 2026-11-28)
require('./utils/stepSync').hook(prisma);
// "not for this client again": a new application of a blocked person + client is closed at once (utils/clientNo.js, 2026-12-09)
require('./utils/clientNo').hook(prisma);
// one meeting link per client: the first link stays the client's, an online interview without a link gets it (utils/clientMeet.js, 2026-12-07)
require('./utils/clientMeet').hook(prisma);
// an automatic follow-up ends with its step: moving on closes the other steps' automatic follow-ups (utils/followUpAutoClose.js, 2026-12-07)
require('./utils/followUpAutoClose').hook(prisma);

module.exports = prisma;
