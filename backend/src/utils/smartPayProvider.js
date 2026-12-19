// ---------------------------------------------------------------------------
// SMART SCAN & PAY — the COMPANY BANK provider setting.
//
//   SMART_PAY_PROVIDER = off          (default: company-bank payments are DISABLED)
//   SMART_PAY_PROVIDER = <name>       an authorised bank / payout provider; its adapter is
//                                     backend/src/utils/smartPayProviders/<name>.js
//
// There is NO fake gateway in this code base. With the setting `off`, or with a name that has no adapter
// file, or with a credential missing, the module reports `enabled: false` and exactly what is missing, and
// the API refuses to create / send a company payment. The screen shows the same list.
//
// An adapter exports:
//   requiredEnv: ['SMART_PAY_KEY_ID', ...]                       the env vars it needs (checked here)
//   createPayout({ ref, amount, upiId, name, note, idempotencyKey, env })
//        -> { providerRef, status: 'PENDING' | 'SUCCESS' | 'FAILED', bankRef?, reason? }
//   getStatus({ providerRef, env })
//        -> { status: 'PENDING' | 'SUCCESS' | 'FAILED', bankRef?, reason? }
// `SUCCESS` MUST come from the provider's / bank's own answer, never from us.
//
// Credentials are read from the server environment only; they are never stored in the database, sent to the
// browser, or written to the audit log. The account is shown as SMART_PAY_ACCOUNT_LABEL (a masked label such
// as "HDFC ••••1234") — a full account number is never needed or shown.
// ---------------------------------------------------------------------------

const BASE_ENV = ['SMART_PAY_KEY_ID', 'SMART_PAY_KEY_SECRET', 'SMART_PAY_ACCOUNT_LABEL'];

function adapterOf(name) {
  if (!/^[a-z0-9_-]{2,40}$/.test(name)) return null; // never build a path from anything else
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    return require(`./smartPayProviders/${name}`);
  } catch (err) {
    if (err && err.code === 'MODULE_NOT_FOUND' && String(err.message).includes(`smartPayProviders/${name}`)) return null;
    throw err;
  }
}

// -> { name, enabled, missing: [..], accountLabel, adapter }  (adapter is not sent to the browser)
function status(env = process.env, load = adapterOf) {
  const name = String(env.SMART_PAY_PROVIDER || 'off').trim().toLowerCase() || 'off';
  if (name === 'off') {
    return { name, enabled: false, missing: ['SMART_PAY_PROVIDER (set to the provider name)', ...BASE_ENV], accountLabel: null, adapter: null };
  }
  const adapter = load(name);
  const missing = [];
  if (!adapter) missing.push(`provider adapter for "${name}" (backend/src/utils/smartPayProviders/${name}.js)`);
  for (const k of new Set([...BASE_ENV, ...((adapter && adapter.requiredEnv) || [])])) {
    if (!String(env[k] || '').trim()) missing.push(k);
  }
  return {
    name, enabled: missing.length === 0, missing, accountLabel: String(env.SMART_PAY_ACCOUNT_LABEL || '').trim() || null, adapter: missing.length ? null : adapter,
  };
}

// What the browser may see: never the adapter, never a credential value.
function publicStatus(env = process.env, load = adapterOf) {
  const s = status(env, load);
  return { provider: s.name, enabled: s.enabled, missing: s.missing, accountLabel: s.enabled ? s.accountLabel : null };
}

module.exports = { status, publicStatus, BASE_ENV };
