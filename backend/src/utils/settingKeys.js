// ---------------------------------------------------------------------------
// "SETTINGS WHOSE KEY STARTS WITH ..." WITHOUT READING THE WHOLE TABLE (2026-12-04).
// AppSetting holds half a million rows (581 MB, mostly old message records). Prisma's `key: { startsWith }` becomes a LIKE, and
// SQLite answers a LIKE by reading EVERY row: 300 ms each time when the file is in memory, tens of seconds when it is not. Three
// of these run in front of every request (utils/reqDepartments.js, reqTeamLeads.js), so after an update, while the disk was busy,
// nobody's screen was answered for about a minute.
// The same rows are "key >= prefix and key < the next prefix", which jumps straight there by the table's key index (17 ms).
// db.js applies this to every read / change of AppSetting, so no caller has to remember it.
//   byKeyRange(where) -> the where with every `key.startsWith` turned into that range
// Left as it is: anything under NOT (its meaning with two conditions differs), an empty prefix, and a key filter that already has
// its own bounds. Unlike LIKE the range minds capital letters; every prefix here is written by the program itself.
// ---------------------------------------------------------------------------
const after = (p) => p.slice(0, -1) + String.fromCharCode(p.charCodeAt(p.length - 1) + 1); // "reqTls." -> "reqTls/"

function byKeyRange(where) {
  if (Array.isArray(where)) return where.map(byKeyRange);
  if (!where || typeof where !== 'object') return where;
  const out = {};
  for (const [field, value] of Object.entries(where)) {
    if (field === 'AND' || field === 'OR') out[field] = byKeyRange(value);
    else if (field === 'key' && value && typeof value === 'object' && typeof value.startsWith === 'string' && value.startsWith
      && value.gt === undefined && value.gte === undefined && value.lt === undefined && value.lte === undefined) {
      const { startsWith, ...rest } = value;
      out.key = { ...rest, gte: startsWith, lt: after(startsWith) };
    } else out[field] = value;
  }
  return out;
}

function prismaHook() {
  return async (params, next) => {
    if (params.model === 'AppSetting' && params.args && params.args.where) {
      params.args = { ...params.args, where: byKeyRange(params.args.where) }; // a copy: callers reuse their where objects
    }
    return next(params);
  };
}

module.exports = { byKeyRange, prismaHook };
