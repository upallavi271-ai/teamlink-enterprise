// THE BDE TL SEES INVOICES, AND NOTHING ELSE OF ACCOUNTS (founder 2026-12-17: "bde tl ki only invoices kanipinchali, accounts lo adhi only for tl").
// Reading only: the invoice list and register, one invoice and its print view. No create, edit, payment, export, bank or office figures.
// The login is NOT given the Accounts product, so every other Accounts route still refuses it; only routes/invoices.js asks this file.
const ID = '[a-z0-9]{20,36}';
const READS = [/^\/$/, /^\/register$/, /^\/summary$/, /^\/group\/document$/, new RegExp(`^/client-account/${ID}$`, 'i'), new RegExp(`^/${ID}(/(details|document))?$`, 'i')];

function isBdeTlInvoiceViewer(user) {
  if (!user || (user.products || {}).accounts) return false; // a login with Accounts of its own keeps its own rights
  return require('./scope').isBdeTl(user); // eslint-disable-line global-require
}

const mayRead = (method, path) => method === 'GET' && READS.some((re) => re.test(path.length > 1 ? path.replace(/\/$/, '') : path));

// The same login, read as the whole invoice book (utils/scope.js invoiceWhere) - for this one request only.
const asReader = (user) => ({ ...user, accountsRole: 'ACCOUNTANT', productRoles: { ...(user.productRoles || {}), accounts: 'ACCOUNTANT' } });

module.exports = { isBdeTlInvoiceViewer, mayRead, asReader };
