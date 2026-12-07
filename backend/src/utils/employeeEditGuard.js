// ---------------------------------------------------------------------------
// THE EDIT FORM NEVER WIPES NEWER DETAILS (2026-12-07, routes/employees.js PUT /:id).
//
// Found on live: HR opened an employee's Edit form, approved the employee's submitted bank details on the same page, then pressed Save.
// The form still held what it showed when it was opened - empty bank boxes - and sent every box, so the approved account number, IFSC,
// PAN and skills were written over with nothing (5 Dec 2026, TL495; 4 Dec, TL557).
//
// The screen now sends `_loaded`: for each box it sends, the value that box showed when the form was opened. With it:
//   * a box sent unchanged from what was loaded is NOT written: the record keeps whatever it holds now;
//   * a box this person changed, that ALSO changed on the record after they opened the form (an approval, another HR person),
//     is a clash: nothing at all is saved and they are told which details, so they can look before they write;
//   * both typing the same new value is not a clash.
// A request without `_loaded` (an older screen still open in a browser) is saved exactly as before.
// "What the record holds now" is read the way THIS person sees it (utils/employeeRedact.js), so a masked or hidden detail never
// looks changed to someone who was shown it masked or hidden.
// ---------------------------------------------------------------------------
const { levelFor, redactRow, isOwn } = require('./employeeRedact');

const DATE_KEYS = new Set(['dateOfBirth', 'dateOfJoining']);

function same(field, a, b) {
  const norm = (v) => {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
    const s = String(v).trim();
    return DATE_KEYS.has(field) && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
  };
  return norm(a) === norm(b);
}

// `data` = the columns about to be written (already limited to the editable ones); `loaded` = req.body._loaded.
// Drops from `data` what was sent unchanged; returns the fields that clash (empty when the save may go ahead).
function staleCheck(data, loaded, existing, user) {
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) return [];
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const now = redactRow(existing, levelFor(user), { own: isOwn(existing, user) });
  const clashes = [];
  Object.keys(data).forEach((k) => {
    if (!has(loaded, k) || !has(existing, k)) return;
    if (same(k, data[k], loaded[k])) { delete data[k]; return; } // not changed in the form: leave the record as it is now
    if (!same(k, now[k], loaded[k]) && !same(k, data[k], now[k])) clashes.push(k);
  });
  return clashes;
}

function clashMessage(fields, labelOf) {
  const names = fields.map(labelOf);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return `${list} changed on this record after you opened the form (for example the employee's submitted details were approved). `
    + 'Nothing was saved. Press Cancel, open Edit again to see the new values, and make your change.';
}

module.exports = { staleCheck, clashMessage, same };
