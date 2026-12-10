// Office filters (HSN / SAC, State), IGST / CGST+SGST split and client TDS, and the client's state on the invoice list
// (founder 2026-12-10). Runs the real routes on a COPY of the database; nothing in the real one changes.
//   DATABASE_URL=file:/path/to/copy.db node scripts/accounts-filters-test.js
const express = require('express');

if (!/copy|tmp|test/i.test(process.env.DATABASE_URL || '')) { console.log('Point DATABASE_URL at a COPY of the database.'); process.exit(1); }
let fail = 0;
const ok = (name, cond, extra = '') => { if (!cond) fail += 1; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); };
const stub = (rel, exports) => { const f = require.resolve(rel); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
const pass = (_q, _s, next) => next();
stub('../src/middleware/auth', {
  ...require('../src/middleware/auth'),
  requireAuth: (req, _res, next) => { req.user = { id: 'test', name: 'Test', role: 'SUPER_ADMIN', products: { accounts: true }, caps: {} }; next(); },
  requireRole: () => pass,
  requirePerm: () => pass,
  requireProduct: () => pass,
});

(async () => {
  const prisma = require('../src/db');
  const client = await prisma.client.create({ data: { name: 'ZZ Test Karnataka Client', gst: '29ABCDE1234F1Z5' } });
  const home = await prisma.client.create({ data: { name: 'ZZ Test Telangana Client', gst: '36ABCDE1234F1Z5' } });
  const inv = (c, no, tds) => prisma.invoice.create({ data: { clientId: c.id, invoiceNumber: no, invoiceDate: '2031-01-10', joiningDate: '2031-01-05', amount: 1000, gst: 180, tds, gstType: c === client ? 'IGST' : 'CGST_SGST' } });
  await inv(client, 'ZZ-1', 100);
  await inv(home, 'ZZ-2', 20);
  const bill = (hsnSac, sourceState) => prisma.officeExpense.create({ data: { category: 'ZZ Test', expenseDate: '2031-01-11', monthlyAmount: 118, gstAmount: 18, hsnSac, sourceState, paymentMode: 'Cash' } });
  await bill('998314', 'Karnataka');
  await bill(null, null);

  const app = express(); app.use(express.json());
  app.use('/office', require('../src/routes/office'));
  app.use('/invoices', require('../src/routes/invoices'));
  const server = app.listen(0);
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`); return { status: r.status, body: await r.json() }; };

  const range = 'from=2031-01-01&to=2031-01-31&category=ZZ%20Test';
  const all = await get(`/office/ledger?${range}`);
  const f = all.body.facets || (all.body.options || {}).facets || {};
  ok('ledger answers', all.status === 200, all.status);
  ok('HSN list has the code and Not entered', ['998314', 'Not entered'].every((v) => (f.hsn || []).some((o) => o.value === v && o.n === 1)), JSON.stringify(f.hsn));
  ok('State list has Karnataka and Not entered', ['Karnataka', 'Not entered'].every((v) => (f.state || []).some((o) => o.value === v && o.n === 1)), JSON.stringify(f.state));
  const one = await get(`/office/ledger?${range}&hsn=998314&state=Karnataka`);
  ok('HSN + State keep only that bill', (one.body.rows || []).length === 1, (one.body.rows || []).length);

  const ov = await get('/office/overview?period=M:2031-01');
  const o = ((ov.body.recon || {}).outward) || {};
  ok('overview answers', ov.status === 200, ov.status);
  ok('IGST side: Karnataka client, 180', o.byType?.IGST.gst === 180 && o.byType.IGST.clients[0]?.state === 'Karnataka', JSON.stringify(o.byType?.IGST));
  ok('CGST+SGST side: Telangana client, 180', o.byType?.CGST_SGST.gst === 180 && o.byType.CGST_SGST.clients[0]?.name === home.name);
  ok('the two sides equal GST charged', o.charged === 360, o.charged);
  ok('TDS clients cut 120, none paid yet', o.clientTds === 120 && o.clientTdsPaid === 0 && o.clientTdsCount === 2, `${o.clientTds}/${o.clientTdsPaid}`);

  const reg = await get('/invoices/register?period=all');
  const mine = (reg.body.rows || []).find((r) => r.invoiceNumber === 'ZZ-1');
  ok('invoice list carries the client state', mine?.clientState === 'Karnataka', mine?.clientState);

  server.close();
  await prisma.$disconnect();
  console.log(fail ? `${fail} FAILED` : 'ALL PASSED');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
