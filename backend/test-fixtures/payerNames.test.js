// A saved "Paid from" name matches its client; money pays only candidates who had joined by then.
//   node backend/test-fixtures/payerNames.test.js
const assert = require('node:assert/strict');
const RM = require('../src/utils/reconMatch');

const client = { id: 'c1', name: 'Sanjivani University' };
const inv = (id, joiningDate, amount) => ({
  id, invoiceNumber: id, clientId: 'c1', client, invoiceDate: '2026-06-01', dueDate: '2026-06-01', joiningDate, amount, gst: 0, tds: 0, receivedAmount: 0, status: 'Pending',
});
const rules = [{ kind: 'client', source: 'payer', match: 'RAMESH KUMAR', category: client.name }];
const ctx = (invoices) => ({ clients: [client], clientAliases: [], rules, invoices, payments: [], expenses: [] });
const txn = { type: 'Credit', amount: 1500, date: '2026-07-24', description: 'NEFT CR-ABCD0000001-RAMESH KUMAR-US-REF1', reference: '' };

let r = RM.decideCredit(txn, ctx([inv('late', '2026-08-27', 1000), inv('early', '2026-04-02', 2000)]));
assert.equal(r.confidence, 'auto'); assert.deepEqual(r.action.parts, [{ invoiceId: 'early', amount: 1500 }]);
r = RM.decideCredit(txn, ctx([inv('late', '2026-08-27', 1500)]));
assert.equal(r.confidence, 'review');
console.log('payerNames: all passed');
process.exit(0);
