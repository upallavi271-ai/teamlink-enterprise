// THE MONEY FROM CLIENTS, MONTH BY MONTH - one calculation for the Invoices month box, the "All months" total and the Office / Dashboard cards
// (founder 2026-12-16: "every month shows an amount at the top: add all of those" = the bank statement's client money).
const sumOf = (list, f) => Math.round(list.reduce((s, r) => s + (Number(f(r)) || 0), 0) * 100) / 100;

// ONE month's money from clients (founder 2026-12-16: "every month shows an amount at the top: add all of those"): the payments recorded in the month, the bank
// money on a client's invoice with no receipt, advances - each bank line once. Used by the month box and by the total of all months.
export function monthCalc(rows, advances, month) {
  const byClient = new Map();
  let count = 0;
  rows.forEach((r) => {
    // Only a payment really recorded counts (founder 2026-12-09: "no marked ani teseyu, aa amount kuda teseyu"): an invoice only
    // marked paid, with no payment entry behind it, is neither listed nor added to the client's amount.
    const list = (r.payments || []).filter((p) => Number(p.amount) > 0 && p.date);
    list.filter((p) => String(p.date).slice(0, 7) === month).forEach((p) => {
      const c = byClient.get(r.clientId) || { id: r.clientId, name: r.client, amount: 0, n: 0, lines: [] };
      c.amount += Number(p.amount); c.n += 1; count += 1;
      c.lines.push({ ...p, invoice: r });
      byClient.set(r.clientId, c);
    });
  });
  // Bank money on no invoice yet IS added (founder 2026-12-16: Vcare 22 Oct, 27,216 on the line beyond its 5 invoices, "add avaledu"), but never
  // twice: receipts of the same client on the day of the line that no line is linked to come off it first (Lords 97,200 showed 1,65,660).
  const sameDayUnlinked = (clientId, day) => rows.filter((r) => r.clientId === clientId)
    .reduce((sum, r) => sum + (r.payments || []).filter((p) => !p.bankTxnId && Number(p.amount) > 0 && String(p.date).slice(0, 10) === day)
      .reduce((s2, p) => s2 + Number(p.amount), 0), 0);
  const seenGap = new Set();
  rows.forEach((r) => (r.bankLines || []).forEach((b) => {
    if (seenGap.has(b.txnId) || String(b.date).slice(0, 7) !== month) return;
    seenGap.add(b.txnId);
    const gap = Math.round((Number(b.extra) - sameDayUnlinked(r.clientId, String(b.date).slice(0, 10))) * 100) / 100;
    if (!(gap > 1)) return;
    // counted (the money did come), and listed as not matched: what the client's receipts of that day already carry was taken off above
    const c = byClient.get(r.clientId) || { id: r.clientId, name: r.client, amount: 0, n: 0, lines: [] };
    c.amount += gap; c.gap = (c.gap || 0) + gap;
    c.lines.push({ date: b.date, amount: gap, kind: 'extra' });
    byClient.set(r.clientId, c);
  }));
  // A bank line reconciled to an invoice with no payment entry behind it: the money really came that day, so it counts (founder 2026-12-16:
  // Gudlavalleru 17 Jul 33,300 was missing). Said so on its row; the fix is to post it from the Bank page.
  rows.forEach((r) => (r.bankNoReceipt || []).filter((b) => Number(b.amount) > 0 && String(b.date).slice(0, 7) === month).forEach((b) => {
    const c = byClient.get(r.clientId) || { id: r.clientId, name: r.client, amount: 0, n: 0, lines: [] };
    c.amount += Number(b.amount); c.n += 1; count += 1;
    c.lines.push({ date: b.date, amount: Number(b.amount), invoice: r, noEntry: true });
    byClient.set(r.clientId, c);
  }));
  // The same money twice (founder 2026-12-16, Bhaskar: one bank line of 32,400 showed 64,800): a client's receipts on the day of its
  // bank line(s) cannot add up to more than the line(s). What is over is a hand / imported receipt of that same money that no line is
  // linked to: it is left out, and said so.
  const lineMoney = new Map(); // client|day -> what its bank lines carried (each line once: its linked receipts + what is left on it)
  const seenTxn = new Set();
  rows.forEach((r) => (r.bankLines || []).forEach((b) => {
    if (String(b.date).slice(0, 7) !== month) return;
    const k = `${r.clientId}|${String(b.date).slice(0, 10)}`;
    const got = lineMoney.get(k) || { applied: new Map(), extra: new Map() };
    got.applied.set(b.txnId, (got.applied.get(b.txnId) || 0) + Number(b.applied || 0));
    got.extra.set(b.txnId, Number(b.extra || 0));
    lineMoney.set(k, got);
    seenTxn.add(b.txnId);
  }));
  byClient.forEach((c) => {
    const days = new Map();
    c.lines.forEach((l) => { const d = String(l.date).slice(0, 10); (days.get(d) || days.set(d, []).get(d)).push(l); });
    days.forEach((ls, day) => {
      const lm = lineMoney.get(`${c.id}|${day}`);
      if (!lm) return;
      const bank = [...lm.applied.values()].reduce((x, y) => x + y, 0) + [...lm.extra.values()].reduce((x, y) => x + y, 0);
      let over = Math.round((ls.reduce((x, l) => x + Number(l.amount), 0) - bank) * 100) / 100;
      ls.filter((l) => !l.bankTxnId).sort((x, y) => Number(y.amount) - Number(x.amount)).forEach((l) => {
        if (over > 1 && Number(l.amount) <= over + 1) {
          over -= Number(l.amount);
          c.lines.splice(c.lines.indexOf(l), 1);
          c.amount -= Number(l.amount); c.n -= 1; count -= 1;
          c.twice = (c.twice || 0) + Number(l.amount);
        }
      });
    });
  });
  // Money on a bank line beyond the receipts linked to it is NOT counted here (founder 2026-12-16: Lords 97,200 showed 1,65,660,
  // Bhaskar 32,400 showed 64,800): only payments really recorded on invoices, and advances, are listed and added up.
  advances.filter((a) => String(a.date).slice(0, 7) === month && Number(a.amount) > 0).forEach((a) => {
    const id = a.clientId || a.client;
    const c = byClient.get(id) || { id, name: a.client, amount: 0, n: 0, lines: [] };
    c.amount += Number(a.amount); c.n += 1; count += 1;
    c.lines.push({ date: a.date, amount: Number(a.amount), kind: 'advance' });
    c.advance = (c.advance || 0) + Number(a.amount);
    byClient.set(id, c);
  });
  const clients = [...byClient.values()].sort((a, b) => b.amount - a.amount);
  const total = sumOf(clients, (c) => c.amount);
  return { clients, total, count };
}

// Every month from `from` to `to` (YYYY-MM-DD): each month's own total, and their sum.
export function monthsReceived(rows, advances, from, to) {
  const out = [];
  let y = Number(String(from).slice(0, 4)); let m = Number(String(from).slice(5, 7));
  const endKey = String(to).slice(0, 7);
  while (y && m && `${y}-${String(m).padStart(2, '0')}` <= endKey && out.length < 120) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const calc = monthCalc(rows, advances, key);
    out.push({ month: key, received: calc.total, clients: calc.clients.map((c) => ({ name: c.name, amount: Math.round(c.amount * 100) / 100 })).filter((c) => c.amount > 0.005) });
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return { rows: out, total: Math.round(out.reduce((x, r) => x + r.received, 0) * 100) / 100 };
}

// Any dates, to the day (founder 2026-12-16: "change the calendar on Invoices and these amounts change too"): monthCalc month by month on only what falls
// between `from` and `to`, the clients added up across the months.
export function inDates(rows, advances, from, to) {
  const inside = (d) => { const s = String(d || '').slice(0, 10); return !!s && s >= from && s <= to; };
  const cut = rows.map((r) => ({ ...r, payments: (r.payments || []).filter((p) => inside(p.date)), bankLines: (r.bankLines || []).filter((b) => inside(b.date)), bankNoReceipt: (r.bankNoReceipt || []).filter((b) => inside(b.date)) }));
  return { rows: cut, advances: advances.filter((a) => inside(a.date)) };
}

export function rangeCalc(rows, advances, from, to) {
  const { rows: cut, advances: adv } = inDates(rows, advances, from, to);
  const byClient = new Map();
  let count = 0;
  monthsReceived(cut, adv, from, to).rows.forEach(({ month }) => {
    const calc = monthCalc(cut, adv, month);
    count += calc.count;
    calc.clients.forEach((c) => {
      const have = byClient.get(c.id);
      if (!have) { byClient.set(c.id, { ...c, lines: [...c.lines] }); return; }
      have.amount += c.amount; have.n += c.n; have.lines.push(...c.lines);
      ['advance', 'gap', 'twice'].forEach((k) => { if (c[k]) have[k] = (have[k] || 0) + c[k]; });
    });
  });
  const clients = [...byClient.values()].sort((a, b) => b.amount - a.amount);
  return { clients, total: sumOf(clients, (c) => c.amount), count };
}
