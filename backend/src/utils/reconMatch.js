// ---------------------------------------------------------------------------
// RECON MATCH - the automatic matching ladder (Accounts reconciliation spec 5/6).
//
// PURE FUNCTIONS: nothing here reads or writes the database. routes/bank.js loads
// the context (loadContext) and applies the decision. A decision is one of
//   confidence 'auto'    safe to act on without a person (exact, unambiguous)
//   confidence 'review'  something is known but not certain: the line becomes
//                        "Needs Review" with the reason; NOTHING is written
//   confidence 'none'    nothing recognised
//
// THE LADDER (first rung that says something wins; a conflict anywhere = review):
//   1  exact transaction reference (UTR / cheque no / payment id) + exact amount
//   2  exact invoice number (or saved payment reference) + amount that fits
//   3  exact or normalised-exact vendor / client (name, saved alias) + exact amount
//      (+ date within the tolerance for bills)
//   4  narration / category suggestions - always review, never automatic
//
// NO FUZZY MATCHING. Names are normalised (case, spaces, punctuation, common
// company suffixes such as PVT LTD) and then must appear WHOLE, on word
// boundaries, in the narration. Amounts are compared in integer paise: a
// difference of one paisa is a different amount. There is no rupee tolerance.
//
// ALLOCATION POLICY (documented, see allocationPolicy()):
//   Oldest due first, whole invoices. A credit that names its invoice number goes
//   to that invoice. A credit that names only the client is applied automatically
//   ONLY when exactly one open invoice has a balance equal to the amount. Every
//   other case (several invoices, part payment, extra money) waits as Unallocated
//   for a person, with the oldest-due-first split pre-filled as a suggestion.
// ---------------------------------------------------------------------------
const toPaise = (n) => Math.round((Number(n) || 0) * 100);

const SUFFIX = /\b(PVT|PRIVATE|LTD|LIMITED|LLP|INC|CO|COMPANY|CORP|CORPORATION|THE|INDIA|OPC)\b/g;
// an apostrophe joins its word (St. Peter's = ST PETERS, as banks print it) instead of splitting it
const norm = (s) => String(s || '').toUpperCase().replace(/['’`]/g, '').replace(/[^A-Z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
// "ABC Technologies Pvt. Ltd." -> "ABC TECHNOLOGIES"
const idKey = (s) => norm(s).replace(SUFFIX, ' ').replace(/\s+/g, ' ').trim();
const squash = (s) => norm(s).replace(/ /g, '');

// Whole-phrase, word-boundary containment of a normalised phrase in a normalised text.
function hasPhrase(textNorm, phraseNorm) {
  if (!phraseNorm) return false;
  return ` ${textNorm} `.indexOf(` ${phraseNorm} `) >= 0;
}

const NARR_NOISE = new Set(['NEFT', 'RTGS', 'IMPS', 'UPI', 'CR', 'DR', 'CHQ', 'CHEQUE', 'TRF', 'TRANSFER', 'PAYMENT', 'BY', 'TO', 'FROM', 'REF', 'UTR', 'NO']);

// ---- references ------------------------------------------------------------
// Pull the identifiers out of a narration: NEFT / RTGS UTRs, IMPS / UPI reference
// numbers and cheque numbers. Everything uppercased and alphanumeric only.
function extractRefs(narration, reference, externalId) {
  const out = new Set();
  const add = (v) => {
    const t = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (t.length >= 6 && /\d/.test(t) && !/^(.)\1+$/.test(t) && !/^0+$/.test(t)) out.add(t);
  };
  add(reference);
  add(externalId);
  const n = String(narration || '').toUpperCase();
  (n.match(/\b[A-Z]{4}[A-Z0-9]?\d{9,}\b/g) || []).forEach(add); // NEFT / RTGS UTR e.g. HDFCN52026..., SBIN... , RTGS
  (n.match(/\b\d{12}\b/g) || []).forEach(add); // IMPS / UPI RRN
  (n.match(/\b(?:CHQ|CHEQUE|CHQ\.?\s?NO|INSTRUMENT)\W*(?:NO\W*)?(\d{6,})\b/g) || []).forEach((m) => add((m.match(/\d{6,}/) || [])[0]));
  (n.match(/\bUTR\W*(?:NO\W*)?([A-Z0-9]{8,})\b/g) || []).forEach((m) => add(m.replace(/^UTR\W*(NO\W*)?/, '')));
  return [...out];
}

// ---- invoice numbers --------------------------------------------------------
// A pattern for one invoice number that tolerates different separators:
// TY26-073 matches "TY26-073", "TY26073", "TY26 073" but never "TY26-0731".
function numberPattern(invNo) {
  const groups = String(invNo || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  if (!groups.length) return null;
  return new RegExp(`(?<![A-Z0-9])${groups.join('[^A-Z0-9]{0,2}')}(?![A-Z0-9])`);
}
const strongNumber = (invNo) => {
  const t = squash(invNo);
  return t.length >= 5 && /[A-Z]/.test(t) && /\d/.test(t);
};
const weakNumber = (invNo) => /^\d{4,}$/.test(squash(invNo));

// Invoices whose number is written in the narration (longest match wins when one
// number is the front part of another: TY26-073 inside TY26-073-1).
function invoicesNamed(narrationUpper, invoices) {
  const hits = [];
  invoices.forEach((inv) => {
    if (!inv.invoiceNumber) return;
    const strong = strongNumber(inv.invoiceNumber);
    if (!strong && !weakNumber(inv.invoiceNumber)) return;
    const re = numberPattern(inv.invoiceNumber);
    if (re && re.test(narrationUpper)) hits.push({ inv, strong });
  });
  return hits.filter((h) => !hits.some((o) => o !== h && squash(o.inv.invoiceNumber).length > squash(h.inv.invoiceNumber).length && squash(o.inv.invoiceNumber).startsWith(squash(h.inv.invoiceNumber))));
}

// ---- who is named ------------------------------------------------------------
// clients: [{ id, name, legalName }]; aliases: [{ clientId, alias }]; rules: BankRule rows.
function clientKeys(ctx) {
  if (ctx._clientKeys) return ctx._clientKeys;
  const keys = [];
  const push = (clientId, text, via) => {
    const k = idKey(text);
    if (k.length >= 5 || (k.includes(' ') && k.length >= 4)) keys.push({ clientId, key: k, via });
  };
  ctx.clients.forEach((c) => { push(c.id, c.name, 'name'); if (c.legalName) push(c.id, c.legalName, 'legal name'); });
  (ctx.clientAliases || []).forEach((a) => push(a.clientId, a.alias, 'saved alias'));
  // a person-confirmed narration mapping: BankRule kind 'client' (category = the client's name)
  (ctx.rules || []).filter((r) => r.kind === 'client').forEach((r) => {
    const c = ctx.clients.find((x) => x.name === r.category);
    if (c) { const k = norm(r.match); if (k.length >= 4) keys.push({ clientId: c.id, key: k, via: 'saved mapping' }); }
  });
  ctx._clientKeys = keys;
  return keys;
}

// ---- the client's name as banks actually print it (founder 2026-10-29: "client name narration lo unte automatic ga match avvadam ledu")
// Only when the exact name is NOT found, three careful readings are tried - each still needs ONE client, and the amount
// rules of rung 3 stay as they are (a name alone never settles anything):
//   spelling   the same words with the usual spelling variants: TH/T, SH/S, BH/B, double letters (MAMATA = MAMATHA,
//              SRI = SHRI), "and"/"&" left out, and short forms banks use (ENGG, EDUCATL, INST, HOSP, CLG, UNIV)
//   cut short  the bank cut the payer's name at its field limit: "LORDS INSTITUTE OF ENGINEERING T-" is the start of
//              "Lords Institute of Engineering & Technology". It must be the START of the name, at least 3 words and 15
//              letters, end exactly where the bank's field ends (a '-' or '/' or the end), and fit no other client.
//   part       one part of a joined name: "Sanjivani Group of Institutes, Maharashtra & Sanjivani University" ->
//              "SANJIVANI UNIVERSITY" - a part counts only when it carries the client's own word (SANJIVANI), never a
//              generic part such as "Management Sciences".
// Our own company's name (TeamLink, the beneficiary on every receipt) is never read this way.
const ABBR = {
  ENGG: 'ENGINEERING', ENGINEER: 'ENGINEERING', EDUCATL: 'EDUCATIONAL', EDNL: 'EDUCATIONAL', INST: 'INSTITUTE', INSTT: 'INSTITUTE',
  HOSP: 'HOSPITAL', CLG: 'COLLEGE', COLL: 'COLLEGE', UNIV: 'UNIVERSITY', SCI: 'SCIENCES', ACAD: 'ACADEMY',
};
const GENERIC = new Set(['COLLEGE', 'COLLEGES', 'INSTITUTE', 'INSTITUTES', 'INSTITUTIONS', 'INSTITUTION', 'UNIVERSITY', 'GROUP', 'ENGINEERING', 'MEDICAL', 'SCIENCES', 'SCIENCE',
  'TECHNOLOGY', 'MANAGEMENT', 'HOSPITAL', 'HOSPITALS', 'EDUCATION', 'EDUCATIONAL', 'SOCIETY', 'TRUST', 'ACADEMY', 'SCHOOL', 'WOMEN', 'RESEARCH', 'CENTRE', 'CENTER',
  'FOUNDATION', 'SRI', 'SHRI', 'DEGREE', 'JUNIOR', 'PHARMACY', 'NURSING', 'HEALTH', 'CARE', 'HEALTHCARE', 'SUPER', 'SPECIALITY', 'MULTI', 'INDUSTRIES', 'SERVICES', 'OF', 'FOR', 'AND']);
const OWN = /\bTEAM ?LINK/;
const sound = (w) => w.replace(/([BCDGKPST])H/g, '$1').replace(/(.)\1+/g, '$1');
const looseWord = (w) => sound(ABBR[w] || w);
// normalised words -> loose words ("and" dropped)
const looseWords = (textNorm) => textNorm.split(' ').filter((w) => w && w !== 'AND').map(looseWord);

function looseKeys(ctx) {
  if (ctx._looseKeys) return ctx._looseKeys;
  const out = [];
  ctx.clients.forEach((c) => {
    [c.name, c.legalName].filter(Boolean).forEach((text) => {
      if (OWN.test(norm(text))) return;
      const whole = looseWords(idKey(text));
      if (whole.length >= 2) out.push({ clientId: c.id, words: whole, via: 'name, spelt differently' });
      const parts = String(text).split(/[&,/()]|\band\b/i).map((p) => looseWords(idKey(p))).filter((p) => p.length >= 2);
      if (parts.length > 1) {
        const own = (p) => p.filter((w) => w.length >= 3 && !GENERIC.has(w));
        parts.forEach((p, i) => {
          const others = new Set(parts.filter((_, j) => j !== i).flatMap(own));
          if (own(p).some((w) => others.has(w)) && p.join(' ') !== whole.join(' ')) out.push({ clientId: c.id, words: p, via: 'part of the name' });
        });
      }
    });
  });
  ctx._looseKeys = out;
  return out;
}

// the narration as loose words, each knowing whether the bank's field ends right after it
function narrWords(narrRaw) {
  const toks = String(narrRaw || '').toUpperCase().replace(/['’`]/g, '').match(/[A-Z0-9]+|[-/|]/g) || [];
  const out = [];
  toks.forEach((t, i) => {
    if (/^[-/|]$/.test(t) || t === 'AND') return;
    out.push({ w: looseWord(t), ends: i === toks.length - 1 || /^[-/|]$/.test(toks[i + 1]) });
  });
  return out;
}

function looseClient(narrNorm, narrRaw, ctx) {
  const text = looseWords(narrNorm);
  const textJoined = ` ${text.join(' ')} `;
  const words = narrRaw != null ? narrWords(narrRaw) : null;
  const whole = new Map(); // clientId -> { phrase, via }   the name (or a part of it) is there, spelt differently
  const cut = new Map(); // clientId -> letters             the start of the name, cut where the bank's field ends
  looseKeys(ctx).forEach((k) => {
    const phrase = k.words.join(' ');
    if (phrase.length >= 8 && textJoined.includes(` ${phrase} `)) {
      const p = whole.get(k.clientId);
      if (!p || phrase.length > p.phrase.length) whole.set(k.clientId, { phrase, via: k.via });
      return;
    }
    if (!words || k.via !== 'name, spelt differently' || k.words.length < 3) return;
    for (let i = 0; i < words.length; i += 1) {
      if (words[i].w !== k.words[0]) continue; // eslint-disable-line no-continue
      let j = 0;
      while (j < k.words.length && i + j < words.length && words[i + j].w === k.words[j]) j += 1;
      if (j >= k.words.length) continue; // eslint-disable-line no-continue -- the whole name: caught above
      let used = j; let letters = k.words.slice(0, j).join(' ').length;
      const next = words[i + j];
      if (next && k.words[j].startsWith(next.w) && next.ends) { used = j + 1; letters += next.w.length + 1; } // last word cut
      else if (!(j > 0 && words[i + j - 1].ends)) continue; // eslint-disable-line no-continue -- not where the field ends
      if (used >= 3 && letters >= 15) cut.set(k.clientId, Math.max(cut.get(k.clientId) || 0, letters));
    }
  });
  if (whole.size) {
    // as with exact names: one inside another (SANJIVANI UNIVERSITY inside a longer name) - the longest is the one named
    const list = [...whole.entries()];
    const top = list.filter(([, a]) => !list.some(([, b]) => b !== a && b.phrase.length > a.phrase.length && ` ${b.phrase} `.includes(` ${a.phrase} `)));
    if (top.length === 1) return { clientId: top[0][0], key: null, via: top[0][1].via };
    return { ambiguous: top.map((x) => x[0]) };
  }
  if (!cut.size) return null;
  if (cut.size === 1) { const [id] = [...cut.keys()]; return { clientId: id, key: null, via: 'name cut short by the bank' }; }
  return { ambiguous: [...cut.keys()] }; // the start fits more than one client - a person decides
}

function payerClients(narrNorm, ctx) {
  const out = new Map();
  (ctx.rules || []).filter((r) => r.kind === 'client' && r.source === 'payer').forEach((r) => {
    const key = norm(r.match);
    const c = (ctx.clients || []).find((x) => String(x.name || '').trim().toLowerCase() === String(r.category || '').trim().toLowerCase());
    if (c && key.length >= 5 && hasPhrase(narrNorm, key)) out.set(c.id, { clientId: c.id, key });
  });
  return [...out.values()];
}

// The ONE client named in the narration, or { ambiguous: [...] }, or null.
// narrRaw (optional): the narration as printed, so a name the bank cut short at its field limit can be recognised.
function clientNamed(narrNorm, ctx, narrRaw) {
  // A "Paid from" name a person saved on a client (Invoices page, founder 2026-12-05) beats any other reading.
  const saved = payerClients(narrNorm, ctx);
  if (saved.length === 1) return { clientId: saved[0].clientId, key: saved[0].key, via: 'the "Paid from" name saved on the client' };
  if (saved.length > 1) return { ambiguous: saved.map((x) => x.clientId) };
  const hits = new Map();
  clientKeys(ctx).forEach((k) => {
    // a mapping key is matched against the plain narration; a name key against the narration with suffix words removed too
    if (hasPhrase(narrNorm, k.key) || hasPhrase(idKey(narrNorm), k.key)) {
      const prev = hits.get(k.clientId);
      if (!prev || k.key.length > prev.key.length) hits.set(k.clientId, k);
    }
  });
  if (!hits.size) return looseClient(narrNorm, narrRaw, ctx);
  const list = [...hits.values()];
  // one name inside another (SAI inside SAI ESTATES): the longest phrase is the one named
  const longest = list.filter((a) => !list.some((b) => b !== a && b.key.length > a.key.length && hasPhrase(b.key, a.key)));
  if (longest.length === 1) return { clientId: longest[0].clientId, key: longest[0].key, via: longest[0].via };
  return { ambiguous: longest.map((x) => x.clientId) };
}

function vendorKeys(ctx) {
  if (ctx._vendorKeys) return ctx._vendorKeys;
  const keys = new Map(); // key -> display name
  const push = (name, via) => {
    const k = idKey(name);
    if (k.length >= 5) keys.set(k, { name: String(name).trim(), via });
  };
  (ctx.vendors || []).forEach((v) => push(v, 'vendor'));
  (ctx.rules || []).filter((r) => (r.kind || 'expense') === 'expense' && r.vendor).forEach((r) => {
    const k = norm(r.match);
    if (k.length >= 4) keys.set(k, { name: r.vendor, via: 'saved mapping' });
  });
  ctx._vendorKeys = keys;
  return keys;
}
function vendorsNamed(narrNorm, ctx) {
  const out = [];
  vendorKeys(ctx).forEach((v, key) => { if (hasPhrase(narrNorm, key) || hasPhrase(idKey(narrNorm), key)) out.push({ key, ...v }); });
  return out.filter((a) => !out.some((b) => b !== a && b.key.length > a.key.length && hasPhrase(b.key, a.key)));
}

// ---- money --------------------------------------------------------------------
const invoiceTotalP = (i) => toPaise(i.amount) + toPaise(i.gst) - toPaise(i.tds);
const outstandingP = (i) => invoiceTotalP(i) - toPaise(i.receivedAmount) - toPaise(i.creditedAmount) - toPaise(i.adjustedAmount) + toPaise(i.debitedAmount);
const isOpen = (i) => i.status !== 'Cancelled' && outstandingP(i) > 50; // 50 paise = the app's "settled" tolerance
const joinedBy = (i, date) => !i.joiningDate || !date || String(i.joiningDate).slice(0, 10) <= String(date).slice(0, 10);
// GROSS - TDS is what leaves the bank for a bill (OfficeExpense.monthlyAmount is gross).
const expenseNetP = (e) => toPaise(e.monthlyAmount) - toPaise(e.tdsAmount);

const dayNum = (s) => Math.floor(new Date(`${String(s).slice(0, 10)}T00:00:00Z`).getTime() / 86400000);
const daysApart = (a, b) => (a && b ? Math.abs(dayNum(a) - dayNum(b)) : null);

// Money marked received on an invoice with no receipt row behind it (an old import / a Paid mark), in paise.
function missingEvidenceP(inv, ctx) {
  if (!ctx._rowsP) {
    ctx._rowsP = new Map();
    (ctx.payments || []).forEach((p) => ctx._rowsP.set(p.invoiceId, (ctx._rowsP.get(p.invoiceId) || 0) + toPaise(p.amount)));
  }
  return toPaise(inv.receivedAmount) - (ctx._rowsP.get(inv.id) || 0);
}

// The ONE set of items (at most 12 looked at, 1+ items) whose values add up exactly to target; null when none or more than one.
function exactSubset(list, valueP, targetP) {
  const items = list.slice(0, 12).map((x) => ({ x, v: valueP(x) })).filter((o) => o.v > 0);
  let found = null;
  let count = 0;
  const n = items.length;
  for (let mask = 1; mask < (1 << n) && count < 2; mask += 1) {
    let sum = 0;
    for (let k = 0; k < n; k += 1) if (mask & (1 << k)) sum += items[k].v;
    if (sum === targetP) { count += 1; found = mask; }
  }
  if (count !== 1) return null;
  return items.filter((_, k) => found & (1 << k)).map((o) => o.x);
}

const oldestDueFirst = (list) => [...list].sort((a, b) => String(a.dueDate || a.invoiceDate || '9999').localeCompare(String(b.dueDate || b.invoiceDate || '9999'))
  || String(a.invoiceDate || '').localeCompare(String(b.invoiceDate || '')) || String(a.invoiceNumber || '').localeCompare(String(b.invoiceNumber || '')));

function allocationPolicy() {
  return 'Oldest due first, whole invoices. Automatic only when the invoice number is in the narration, or the client is named and exactly one open invoice has a balance equal to the amount. Anything else waits in Unallocated Payments for a person to approve.';
}

// oldest-due-first split of an amount over a list of open invoices (suggestion only)
function suggestSplit(openInvoices, amountP) {
  let left = amountP;
  const parts = [];
  oldestDueFirst(openInvoices).forEach((inv) => {
    if (left <= 0) return;
    const out = outstandingP(inv);
    const take = Math.min(left, out);
    if (take > 0) { parts.push({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, amount: take / 100, outstanding: out / 100 }); left -= take; }
  });
  return { parts, unallocated: left / 100 };
}

const R = {
  auto: (o) => ({ confidence: 'auto', ...o }),
  review: (reason, o = {}) => ({ confidence: 'review', reviewReason: reason, ...o }),
  none: (why) => ({ confidence: 'none', why }),
};

// ---- credits ---------------------------------------------------------------------
function decideCredit(txn, ctx) {
  const amountP = toPaise(txn.amount);
  const narrNorm = norm(`${txn.description || ''} ${txn.reference || ''}`);
  const narrUpper = String(`${txn.description || ''} ${txn.reference || ''}`).toUpperCase();
  const refs = extractRefs(txn.description, txn.reference, txn.externalId);
  const evidence = [];

  // RUNG 1 - a receipt already recorded with this exact reference.
  const payHits = (ctx.payments || []).filter((p) => {
    const pr = String(p.reference || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return pr.length >= 6 && refs.includes(pr);
  });
  if (payHits.length) {
    const exact = payHits.filter((p) => toPaise(p.amount) === amountP && !p.bankTxnId);
    if (payHits.length === 1 && exact.length === 1) {
      const inv = ctx.invoices.find((i) => i.id === exact[0].invoiceId);
      return R.auto({
        rule: 1, kind: 'receipt-proof', action: { type: 'linkPayment', paymentId: exact[0].id },
        invoiceId: exact[0].invoiceId, invoiceNumber: inv ? inv.invoiceNumber : null, client: inv && inv.client ? inv.client.name : null,
        evidence: [`reference ${payHits[0].reference} is already on a recorded receipt of exactly ${exact[0].amount}`, 'direction: money in'],
      });
    }
    const why = payHits.some((p) => p.bankTxnId) ? 'The reference belongs to a receipt that already has a bank line' : (payHits.length > 1 ? 'The reference is on more than one recorded receipt' : `The reference matches a recorded receipt of ${payHits[0].amount}, but the bank amount is ${txn.amount}`);
    return R.review(why, { rule: 1, kind: 'receipt-proof', conflicts: [why], candidates: { paymentIds: payHits.map((p) => p.id) } });
  }

  // RUNG 1b - the narration names ONE invoice (a strong number) that already has a receipt of exactly this amount recorded
  // by hand with no bank line: this line is that receipt's proof (no money moves). Checked before rung 2 so a payment
  // recorded before the statement was imported is never received a second time.
  {
    const named1 = invoicesNamed(narrUpper, ctx.invoices.filter((i) => i.status !== 'Cancelled'));
    if (named1.length === 1 && named1[0].strong) {
      const inv = named1[0].inv;
      const waiting = (ctx.payments || []).filter((p) => p.invoiceId === inv.id && !p.bankTxnId && toPaise(p.amount) === amountP);
      if (waiting.length === 1) {
        return R.auto({
          rule: 1, kind: 'receipt-proof', action: { type: 'linkPayment', paymentId: waiting[0].id },
          invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, client: inv.client ? inv.client.name : null,
          evidence: [`invoice number ${inv.invoiceNumber} is written in the narration`, `a receipt of exactly ${waiting[0].amount} on that invoice has no bank line yet`, 'direction: money in'],
        });
      }
      if (waiting.length > 1) {
        const why = `Invoice ${inv.invoiceNumber} has ${waiting.length} recorded receipts of exactly ${amountP / 100} with no bank line - pick which one this line is`;
        return R.review(why, { rule: 1, kind: 'receipt-proof', invoiceId: inv.id, conflicts: [why], candidates: { paymentIds: waiting.map((p) => p.id) } });
      }
    }
  }

  // who is named (used by rungs 2 and 3, and to detect conflicts)
  const named = clientNamed(narrNorm, ctx, txn.description);
  const namedId = named && !named.ambiguous ? named.clientId : null;

  // RUNG 2 - an invoice number written in the narration (or a UTR typed on the invoice's proof).
  const open = ctx.invoices.filter((i) => i.status !== 'Cancelled');
  let hits = invoicesNamed(narrUpper, open).map((h) => h.inv);
  const byProofRef = open.filter((i) => i.proofRef && refs.includes(String(i.proofRef).toUpperCase().replace(/[^A-Z0-9]/g, '')) && String(i.proofRef).replace(/[^A-Za-z0-9]/g, '').length >= 6);
  byProofRef.forEach((i) => { if (!hits.includes(i)) hits.push(i); });
  if (hits.length) {
    const live = hits.filter(isOpen);
    if (hits.length === 1 && live.length === 1) {
      const inv = live[0];
      const out = outstandingP(inv);
      const strong = strongNumber(inv.invoiceNumber) || byProofRef.includes(inv);
      if (named && named.ambiguous) {
        return R.review('The narration names more than one client as well as invoice ' + inv.invoiceNumber, { rule: 2, kind: 'invoice', invoiceId: inv.id, conflicts: ['more than one client in the narration'] });
      }
      if (namedId && namedId !== inv.clientId) {
        return R.review(`The narration names a different client than invoice ${inv.invoiceNumber}`, { rule: 2, kind: 'invoice', invoiceId: inv.id, conflicts: ['client in the narration differs from the invoice client'] });
      }
      if (amountP > out) {
        return R.review(`Pays ${txn.amount} but invoice ${inv.invoiceNumber} has only ${out / 100} outstanding`, {
          rule: 2, kind: 'invoice', invoiceId: inv.id, candidates: { invoiceIds: [inv.id] }, suggested: suggestSplit([inv], amountP), conflicts: ['amount is more than the invoice outstanding'],
        });
      }
      if (!strong && amountP !== out) {
        return R.review(`Invoice number ${inv.invoiceNumber} is a bare number and the amount does not clear it exactly`, { rule: 2, kind: 'invoice', invoiceId: inv.id, candidates: { invoiceIds: [inv.id] } });
      }
      evidence.push(`invoice number ${inv.invoiceNumber} is written in the narration`, amountP === out ? `amount ${txn.amount} clears the invoice exactly` : `amount ${txn.amount} is a part payment of ${out / 100}`, 'direction: money in');
      if (namedId) evidence.push('the client named in the narration is the invoice client');
      return R.auto({
        rule: 2, kind: 'invoice', action: { type: 'settle', parts: [{ invoiceId: inv.id, amount: amountP / 100 }] },
        invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, clientId: inv.clientId, client: inv.client ? inv.client.name : null, partial: amountP < out, evidence,
      });
    }
    const why = hits.length > 1 ? `The narration names ${hits.length} invoices (${hits.map((h) => h.invoiceNumber).join(', ')})` : `Invoice ${hits[0].invoiceNumber} is already settled`;
    const liveList = live.length ? live : hits;
    return R.review(why, { rule: 2, kind: 'invoices', candidates: { invoiceIds: hits.map((h) => h.id) }, suggested: live.length ? suggestSplit(live, amountP) : null });
  }

  // RUNG 3 - the client named, and the amount.
  if (named && named.ambiguous) {
    return R.review('The narration could be more than one client', { rule: 3, kind: 'client', candidates: { clientIds: named.ambiguous } });
  }
  if (namedId) {
    // Money pays only candidates who had joined by the day it came (founder 2026-12-05: "24 July kii mundhuu candidates").
    const owing = ctx.invoices.filter((i) => i.clientId === namedId && isOpen(i));
    const theirs = owing.filter((i) => joinedBy(i, txn.date));
    const client = ctx.clients.find((c) => c.id === namedId);
    const equal = theirs.filter((i) => outstandingP(i) === amountP);
    // 2026-10-28 (founder: "client name match ayina statement match avvali"): with the client named, the line also
    // matches when (a) it clears an exact combination of their open invoices (one way only), or (b) it is exactly the
    // money already marked received on their invoice(s) with no receipt row behind it (an old import / Paid mark) - then
    // the line becomes that money's evidence and NO money moves. Both possible = a person decides.
    const openFit = equal.length === 1 ? [equal[0]] : (equal.length ? null : exactSubset(theirs, outstandingP, amountP));
    const waiting = ctx.invoices.filter((i) => i.clientId === namedId && i.status !== 'Cancelled' && missingEvidenceP(i, ctx) > 50);
    const evidFit = exactSubset(waiting, (i) => missingEvidenceP(i, ctx), amountP);
    const said = `client "${client.name}" is named in the narration (${named.via})`;
    if (openFit && evidFit) {
      const why = `${client.name} named; ${amountP / 100} fits their open invoice(s) ${openFit.map((i) => i.invoiceNumber).join(', ')} AND money already marked received on ${evidFit.map((i) => i.invoiceNumber).join(', ')} - pick which`;
      return R.review(why, { rule: 3, kind: 'client', clientId: namedId, client: client.name, conflicts: [why], candidates: { invoiceIds: [...openFit, ...evidFit].map((i) => i.id) } });
    }
    if (openFit) {
      return R.auto({
        rule: 3, kind: 'invoice', action: { type: 'settle', parts: openFit.map((i) => ({ invoiceId: i.id, amount: outstandingP(i) / 100 })) },
        invoiceId: openFit[0].id, invoiceNumber: openFit.map((i) => i.invoiceNumber).join(', '), clientId: namedId, client: client.name,
        evidence: [said, openFit.length === 1 ? `exactly one of their open invoices (${openFit[0].invoiceNumber}) has a balance of ${amountP / 100}` : `the amount clears exactly their open invoices ${openFit.map((i) => i.invoiceNumber).join(' + ')} (no other combination does)`, 'direction: money in'],
      });
    }
    if (evidFit) {
      return R.auto({
        rule: 3, kind: 'receipt-proof', action: { type: 'evidence', parts: evidFit.map((i) => ({ invoiceId: i.id, amount: missingEvidenceP(i, ctx) / 100 })) },
        invoiceId: evidFit[0].id, invoiceNumber: evidFit.map((i) => i.invoiceNumber).join(', '), clientId: namedId, client: client.name,
        evidence: [said, `${evidFit.map((i) => i.invoiceNumber).join(' + ')} already show${evidFit.length === 1 ? 's' : ''} exactly ${amountP / 100} received with no payment record behind it - this line is that payment (no money moves)`, 'direction: money in'],
      });
    }
    const split = suggestSplit(theirs, amountP);
    // 2026-11-16 (founder: cash deposit / any narration with the client or college NAME -> payment status and proof automatic):
    // the client is named clearly and no exact fit exists, so the money goes oldest-due-first over THEIR open invoices
    // (part payment = Partially Paid, more than they owe = the rest stays unallocated on the line). Several invoices of exactly
    // this amount stay a person's choice; undo (unmatch) reverses everything.
    if (equal.length <= 1 && split.parts.length) {
      return R.auto({
        rule: 3, kind: 'invoice', action: { type: 'settle', parts: split.parts.map((p) => ({ invoiceId: p.invoiceId, amount: p.amount })) },
        invoiceId: split.parts[0].invoiceId, invoiceNumber: split.parts.map((p) => p.invoiceNumber).join(', '), clientId: namedId, client: client.name,
        evidence: [said, `no invoice balance equals ${amountP / 100}: applied oldest due first over their open invoices (${split.parts.map((p) => `${p.invoiceNumber} ${p.amount}`).join(', ')})${split.unallocated > 0 ? `, ${split.unallocated} more than they owe stays unallocated` : ''}`, 'direction: money in'],
      });
    }
    // The client's invoices are marked received with no payment record (Paid but no proof) and this line is part of / all of
    // that money: it becomes the proof, oldest first, no money moves.
    if (!theirs.length && waiting.length) {
      let left = amountP;
      const ev = [];
      oldestDueFirst(waiting).forEach((i) => {
        if (left <= 0) return;
        const take = Math.min(left, missingEvidenceP(i, ctx));
        if (take > 0) { ev.push({ invoiceId: i.id, invoiceNumber: i.invoiceNumber, amount: take / 100 }); left -= take; }
      });
      if (ev.length && left === 0) {
        return R.auto({
          rule: 3, kind: 'receipt-proof', action: { type: 'evidence', parts: ev.map((p) => ({ invoiceId: p.invoiceId, amount: p.amount })) },
          invoiceId: ev[0].invoiceId, invoiceNumber: ev.map((p) => p.invoiceNumber).join(', '), clientId: namedId, client: client.name,
          evidence: [said, `${ev.map((p) => p.invoiceNumber).join(' + ')} already show money received with no payment record; this line (${amountP / 100}) is that payment, oldest first (no money moves)`, 'direction: money in'],
        });
      }
    }
    if (equal.length > 1) {
      return R.review(`${client.name} has ${equal.length} open invoices of exactly ${amountP / 100} - pick which one this pays`, { rule: 3, kind: 'client', clientId: namedId, client: client.name, candidates: { invoiceIds: equal.map((i) => i.id) }, suggested: split });
    }
    if (!theirs.length && waiting.length) {
      const sum = waiting.reduce((s, i) => s + missingEvidenceP(i, ctx), 0);
      return R.review(`${client.name} is named; ${waiting.map((i) => i.invoiceNumber).slice(0, 6).join(', ')}${waiting.length > 6 ? '…' : ''} show ${sum / 100} received with no payment record, but no invoice (or one combination) is exactly ${amountP / 100} - pick which this line is`, { rule: 3, kind: 'client', clientId: namedId, client: client.name, candidates: { invoiceIds: waiting.map((i) => i.id) } });
    }
    if (!theirs.length && owing.length) {
      return R.review(`${client.name} is named, but every unpaid invoice is for a candidate who joined after this money came - pick which this pays`, { rule: 3, kind: 'client', clientId: namedId, client: client.name, candidates: { invoiceIds: owing.map((i) => i.id) } });
    }
    if (!theirs.length) {
      return R.review(`${client.name} is named but has nothing outstanding - this would be an extra receipt`, { rule: 3, kind: 'client', clientId: namedId, client: client.name });
    }
    const why = split.unallocated > 0 ? `${client.name} named; ${amountP / 100} is more than they owe (${(theirs.reduce((s, i) => s + outstandingP(i), 0)) / 100})` : `${client.name} named; no single invoice balance equals ${amountP / 100} - confirm which invoices this pays`;
    return R.review(why, { rule: 3, kind: 'client', clientId: namedId, client: client.name, candidates: { invoiceIds: theirs.map((i) => i.id) }, suggested: split });
  }

  // RUNG 4 - nothing names a client or an invoice: only a hint, never automatic.
  const exactAmount = ctx.invoices.filter((i) => isOpen(i) && outstandingP(i) === amountP);
  if (exactAmount.length) {
    return R.review(exactAmount.length === 1 ? `Only the amount matches invoice ${exactAmount[0].invoiceNumber} (${exactAmount[0].client ? exactAmount[0].client.name : ''}) - the narration names nobody` : `${exactAmount.length} open invoices have exactly this balance - the narration names nobody`, {
      rule: 4, kind: 'invoice', candidates: { invoiceIds: exactAmount.map((i) => i.id) },
    });
  }
  return R.none('No client, invoice number or reference recognised');
}

// ---- debits ----------------------------------------------------------------------
function decideDebit(txn, ctx) {
  const amountP = toPaise(txn.amount);
  const narrNorm = norm(`${txn.description || ''} ${txn.reference || ''}`);
  const refs = extractRefs(txn.description, txn.reference, txn.externalId);
  const tol = Number.isFinite(ctx.toleranceDays) ? ctx.toleranceDays : 3;
  const free = (ctx.expenses || []).filter((e) => !e.bankTxnId && e.entryKind !== 'hand' && e.approvalStatus !== 'REJECTED');

  // RUNG 1 - the reference is written on the bill itself (bill no / remarks / notes) + exact amount.
  const byRef = refs.length ? free.filter((e) => {
    const t = squash(`${e.billNumber || ''} ${e.remarks || ''} ${e.notes || ''} ${e.description || ''}`);
    return refs.some((r) => t.includes(r));
  }) : [];
  if (byRef.length) {
    const exact = byRef.filter((e) => expenseNetP(e) === amountP);
    if (byRef.length === 1 && exact.length === 1) {
      return R.auto({
        rule: 1, kind: 'expense', action: { type: 'linkBill', billId: exact[0].id }, expenseId: exact[0].id, vendor: exact[0].vendor, category: exact[0].category,
        evidence: [`reference ${refs.find((r) => squash(`${exact[0].billNumber || ''} ${exact[0].remarks || ''} ${exact[0].notes || ''} ${exact[0].description || ''}`).includes(r))} is written on the bill`, `amount ${txn.amount} equals the bill's cash amount exactly`, 'direction: money out'],
      });
    }
    return R.review('The reference is on a bill but the amount does not match exactly (or on several bills)', { rule: 1, kind: 'expense', conflicts: ['reference/amount disagree'], candidates: { billIds: byRef.map((e) => e.id) } });
  }

  // identity: a vendor written in the narration, or a person-confirmed mapping to an expense category
  const vNamed = vendorsNamed(narrNorm, ctx);
  const ruleHits = (ctx.rules || []).filter((r) => (r.kind || 'expense') === 'expense' && norm(r.match).length >= 4 && hasPhrase(narrNorm, norm(r.match)));
  const identity = (e) => {
    const evk = idKey(e.vendor);
    if (evk && vNamed.some((v) => v.key === evk)) return `vendor "${e.vendor}" is written in the narration`;
    if (evk && ruleHits.some((r) => r.vendor && idKey(r.vendor) === evk)) return `a saved mapping links this narration to vendor "${e.vendor}"`;
    if (ruleHits.some((r) => r.category && String(r.category).trim().toLowerCase() === String(e.category || '').trim().toLowerCase())) return `a saved mapping links this narration to category "${e.category}"`;
    return null;
  };
  const sameAmount = free.filter((e) => expenseNetP(e) === amountP);
  const known = sameAmount.map((e) => ({ e, why: identity(e) })).filter((x) => x.why);

  // RUNG 3 - identity + exact amount + date within tolerance.
  const dated = known.map((x) => ({ ...x, apart: daysApart(txn.date, x.e.paymentDate || x.e.expenseDate) }));
  const inWindow = dated.filter((x) => x.apart == null || x.apart <= tol);
  if (inWindow.length === 1) {
    const x = inWindow[0];
    return R.auto({
      rule: 3, kind: 'expense', action: { type: 'linkBill', billId: x.e.id }, expenseId: x.e.id, vendor: x.e.vendor, category: x.e.category,
      evidence: [x.why, `amount ${txn.amount} equals the bill's cash amount exactly`, x.apart == null ? 'the bill has no date to compare' : `bill dated ${x.e.paymentDate || x.e.expenseDate}, statement ${txn.date}: ${x.apart} day(s) apart (tolerance ${tol})`, 'direction: money out'],
    });
  }
  if (inWindow.length > 1) {
    return R.review(`${inWindow.length} bills match this vendor, amount and date window - pick the right one`, { rule: 3, kind: 'expense', candidates: { billIds: inWindow.map((x) => x.e.id) } });
  }
  if (known.length) {
    return R.review(`The vendor and amount match ${known[0].e.expenseCode || 'a bill'}, but its date is ${dated[0].apart} day(s) from the statement (tolerance ${tol})`, { rule: 3, kind: 'expense', candidates: { billIds: known.map((x) => x.e.id) } });
  }

  // RUNG 4 - hints only.
  if (sameAmount.length) {
    return R.review(sameAmount.length === 1 ? `Only the amount matches ${sameAmount[0].expenseCode || 'a bill'} (${sameAmount[0].vendor || sameAmount[0].category}) - the narration does not identify it` : `${sameAmount.length} unlinked bills have exactly this amount - the narration does not identify which`, { rule: 4, kind: 'expense', candidates: { billIds: sameAmount.map((e) => e.id) } });
  }
  if (vNamed.length || ruleHits.length) {
    const who = vNamed[0] ? vNamed[0].name : (ruleHits[0].vendor || ruleHits[0].category);
    return R.review(`Recognised as ${who}, but no unlinked bill of exactly ${amountP / 100} is on file`, { rule: 4, kind: 'expense', suggestedVendor: vNamed[0] ? vNamed[0].name : (ruleHits[0].vendor || null), suggestedCategory: ruleHits[0] ? ruleHits[0].category : null });
  }
  return R.none('No vendor or bill recognised');
}

// A bounced cheque / return / reversal line: only ever a suggestion.
const REVERSAL_WORDS = /\b(CHQ\s*RTN|CHEQUE\s*RETURN|RETURN(ED)?|BOUNCE[D]?|DISHONOU?R|REVERSAL|REVERSED|UNPAID|NACH\s*RTN|REV\b)/i;
function decideReversal(txn, ctx) {
  if (txn.type !== 'Debit' || !REVERSAL_WORDS.test(String(txn.description || ''))) return null;
  const amountP = toPaise(txn.amount);
  const refs = extractRefs(txn.description, txn.reference, txn.externalId);
  const cands = (ctx.credits || []).filter((c) => c.type === 'Credit' && toPaise(c.amount) === amountP && c.id !== txn.id && c.date <= txn.date && (daysApart(c.date, txn.date) <= 90));
  const byRef = refs.length ? cands.filter((c) => extractRefs(c.description, c.reference, c.externalId).some((r) => refs.includes(r))) : [];
  const pick = byRef.length === 1 ? byRef : cands;
  if (!pick.length) return R.review('Reads like a returned / reversed payment, but no earlier credit of the same amount is on file', { rule: 4, kind: 'reversal' });
  return R.review(pick.length === 1 ? `Reads like the return of the credit on ${pick[0].date} (${pick[0].reference || pick[0].description.slice(0, 30)})` : `Reads like a returned payment; ${pick.length} earlier credits have this amount`, {
    rule: byRef.length === 1 ? 1 : 4, kind: 'reversal', candidates: { txnIds: pick.map((c) => c.id) },
  });
}

function decide(txn, ctx) {
  if (txn.type === 'Credit') return decideCredit(txn, ctx);
  return decideReversal(txn, ctx) || decideDebit(txn, ctx);
}

module.exports = {
  norm, idKey, hasPhrase, toPaise, extractRefs, invoicesNamed, clientNamed, vendorsNamed,
  outstandingP, isOpen, expenseNetP, suggestSplit, missingEvidenceP, exactSubset, allocationPolicy, oldestDueFirst, daysApart, decide, decideCredit, decideDebit, decideReversal,
};
