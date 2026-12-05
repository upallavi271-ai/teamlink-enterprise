import { useState } from 'react';
import api from '../api';
import { Modal } from './proto.jsx';
import Combo from './Combo.jsx';
import StatementCheck, { ImportSummary, ImportButtons } from '../pages/bank/StatementCheck.jsx';
import { importPlan, retryPlan } from '../pages/bank/stmtStatus.js';

// ---------------------------------------------------------------------------
// ACCOUNTS — IMPORT ANY FILE
//
// One dialog behind the Import button on every Accounts screen. Excel (xlsx,
// xls, xlsm, xlsb), OpenDocument, CSV, TSV or plain text — the server reads
// it, finds the header row, says what it thinks the sheet is (bank statement,
// expenses, invoices) and which column is which. Everything it guessed can be
// changed here before a single line is written; each change re-reads the file.
//
//   kind  'bank' | 'expenses' | 'invoices' — the screen's own kind, or '' to
//         let the file decide (the Accounts dashboard)
// ---------------------------------------------------------------------------

const CHECK = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, margin: 0 };
const BOX = { width: 16, height: 16, margin: 0, flex: 'none' };
const ROW = { display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 };
const inr = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const d = (s) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

const SAMPLE_COLUMNS = {
  bank: [['line', 'Row'], ['date', 'Date', d], ['description', 'Narration'], ['reference', 'Ref'], ['type', 'Type'], ['amount', 'Amount', inr], ['balance', 'Balance', inr]],
  expenses: [['line', 'Row'], ['expenseDate', 'Date', d], ['category', 'Category'], ['vendor', 'Paid to'], ['billNumber', 'Bill no'], ['base', 'Before GST', inr], ['gst', 'GST', inr], ['tds', 'TDS', inr], ['paidStatus', 'Status']],
  invoices: [['line', 'Row'], ['invoiceNumber', 'Invoice no'], ['invoiceDate', 'Date', d], ['client', 'Client'], ['candidate', 'Candidate'], ['amount', 'Before GST', inr], ['gst', 'GST', (v) => (v == null ? 'client rate' : inr(v))], ['received', 'Received', inr]],
};

export default function AccountsImport({
  kind: fixedKind = '', bankAccountId = '', onClose, onDone, onReview,
}) {
  const [file, setFile] = useState(null);
  const [pasted, setPasted] = useState('');
  const [kind, setKind] = useState(fixedKind);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const [account, setAccount] = useState(bankAccountId);
  const [dedup, setDedup] = useState(true);
  const [autoPost, setAutoPost] = useState(true);
  // Statements Matching: the server-side check of a bank statement ({ batchId, accountId, counts }), see pages/bank/StatementCheck.jsx
  const [stmt, setStmt] = useState(null);
  const [listKey, setListKey] = useState(0);
  const [createClients, setCreateClients] = useState(false);
  // 2026-10-29: the bank the file itself says it is (ICICI / HDFC columns) against the chosen account; a mismatch needs a yes
  const [bankCheck, setBankCheck] = useState(null);
  const [otherBankOk, setOtherBankOk] = useState(false);

  function form(f, choice) {
    const fd = new FormData();
    if (choice.kind) fd.append('kind', choice.kind);
    if (choice.sheet) fd.append('sheet', choice.sheet);
    if (choice.mapping) fd.append('mapping', JSON.stringify(choice.mapping));
    if (account && (choice.kind || kind) === 'bank') fd.append('bankAccountId', account);
    fd.append('file', f);
    return fd;
  }

  async function read(f, choice = {}) {
    if (!f) return;
    setErr(''); setBusy(true);
    try {
      const res = await api.post('/accounts-import/preview', form(f, { kind, ...choice }));
      const wrong = res.data.summary?.bankCheck?.ok === false ? res.data.summary.bankCheck.message : null; // shown once, in the red box by the account
      setPreview(wrong ? { ...res.data, problems: (res.data.problems || []).filter((p) => p !== wrong) } : res.data);
      setKind(res.data.kind);
      setBankCheck(res.data.kind === 'bank' ? (res.data.summary.bankCheck || null) : null); setOtherBankOk(false);
      if (res.data.kind === 'bank' && res.data.summary.stmt) {
        setStmt(res.data.summary.stmt);
        setListKey((k) => k + 1);
        if (!account) setAccount(res.data.summary.stmt.accountId);
        // EVERY LINE THE PERSON UPLOADS IS IMPORTED (founder 2026-11-16: "nenu import chesina prathi okati import avvali"): the file is saved the moment it is read.
        // Only the lines the account does not hold yet are saved (the server's own duplicate key), so reading the same file twice never doubles anything.
        // A statement that looks like another bank's (the red box) still waits for the person's yes.
        const bc = res.data.summary.bankCheck;
        const ns = res.data.summary.stmt;
        if (res.data.permitted && !(bc && bc.ok === false) && Number(ns.counts && ns.counts.notImported) > 0) {
          await runStatement('new', { batchId: ns.batchId, account: ns.accountId });
        }
      } else {
        setStmt(null);
        if (res.data.kind === 'bank' && !account && res.data.summary.bankAccounts?.length) setAccount(res.data.summary.bankAccounts[0].id);
      }
    } catch (e) {
      setPreview(null);
      setErr(e.response?.data?.error || 'That file could not be read.');
    } finally { setBusy(false); }
  }

  function choose(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    setResult(null);
    read(f, { kind: fixedKind, sheet: '', mapping: null });
  }

  function usePasted() {
    if (!pasted.trim()) return;
    // Pasted rows are tab-separated when copied out of Excel, comma-separated
    // from a CSV — the server reads either.
    const f = new File([pasted], /\t/.test(pasted) ? 'pasted rows.tsv' : 'pasted rows.csv', { type: 'text/plain' });
    setFile(f);
    read(f, { kind: fixedKind, sheet: '', mapping: null });
  }

  const currentMapping = () => Object.fromEntries((preview?.mapping || []).map((m) => [m.field, m.columns]));
  const remap = (field, value) => {
    const next = currentMapping();
    next[field] = value === '' ? [] : value.split(',').map(Number);
    read(file, { sheet: preview.sheet, mapping: next });
  };

  // The account was changed: the same file is checked again against THAT account's lines (the server keeps the file's rows).
  async function changeAccount(id) {
    setAccount(id);
    if (!stmt) return;
    setErr(''); setBusy(true);
    try {
      const res = await api.post(`/accounts-import/bank-batch/${stmt.batchId}/check`, { bankAccountId: id });
      setStmt({ ...stmt, accountId: id, counts: res.data.counts });
      setBankCheck(res.data.bankCheck || null); setOtherBankOk(false);
      setPreview((pv) => pv && ({ ...pv, problems: (pv.problems || []).filter((p) => !/ statement, but it is being imported into /.test(p)) })); // the red box above says it now
      setListKey((k) => k + 1);
    } catch (e) {
      setErr(e.response?.data?.error || 'The file could not be checked against that account.');
    } finally { setBusy(false); }
  }

  // Import New Transactions / Retry failed: the server saves from its own copy of the rows (only Not Imported rows and the rows you chose).
  async function runStatement(mode, over = {}) {
    setErr(''); setBusy(true);
    try {
      const res = await api.post(`/accounts-import/bank-batch/${over.batchId || stmt.batchId}/${mode === 'retry' ? 'retry' : 'import'}`, { bankAccountId: over.account || account || stmt.accountId, autoPost, confirmOtherBank: otherBankOk });
      setResult(res.data);
      setStmt((cur) => (cur ? { ...cur, counts: res.data.stmt } : cur));
      setListKey((k) => k + 1);
      if (onDone) onDone(res.data);
    } catch (e) {
      setErr(e.response?.data?.error || 'The import did not finish. Lines already saved are never saved twice - you can press the button again.');
    } finally { setBusy(false); }
  }

  async function commit() {
    if (preview?.kind === 'bank' && stmt) { runStatement('new'); return; }
    setErr(''); setBusy(true);
    try {
      const fd = form(file, { kind: preview.kind, sheet: preview.sheet, mapping: currentMapping() });
      fd.append('dedup', dedup ? 'true' : 'false');
      if (preview.kind === 'bank') {
        if (account) fd.append('bankAccountId', account);
        fd.append('autoPost', autoPost ? 'true' : 'false');
        if (otherBankOk) fd.append('confirmOtherBank', 'true');
      }
      if (preview.kind === 'invoices') fd.append('createClients', createClients ? 'true' : 'false');
      const res = await api.post('/accounts-import/commit', fd);
      setResult(res.data);
      if (onDone) onDone(res.data);
    } catch (e) {
      setErr(e.response?.data?.error || 'The import failed — nothing was written.');
    } finally { setBusy(false); }
  }

  if (result) {
    const counts = stmt?.counts || result.stmt;
    const rp = retryPlan(counts);
    return (
      <Modal
        wide
        title="Import finished"
        onClose={onClose}
        footer={(
          <>
            {result.kind === 'bank' && rp.canRetry && <button className="btn" disabled={busy} onClick={() => runStatement('retry')} title="Try again only the rows that failed">{busy ? 'Working…' : rp.label}</button>}
            <button className="btn btn-primary" onClick={onClose}>Done</button>
          </>
        )}
      >
        {err && <div className="notice amber" style={{ marginBottom: 10 }}><span>{err}</span></div>}
        {result.kind === 'bank' && counts ? (
          <>
            <div className="notice">
              <span>
                <b>{counts.newlyImported}</b> new statement line(s) imported from <b>{file?.name}</b>.
                {counts.alreadyImported > 0 && <> {counts.alreadyImported} were already imported — skipped, nothing changed.</>}
                {counts.failed > 0 && <> <b>{counts.failed} failed</b> — the reason is shown against each one below.</>}
              </span>
            </div>
            <ImportSummary counts={counts} />
            <StatementCheck batchId={stmt?.batchId || result.uploadBatchId} counts={counts} onCounts={(c) => setStmt((cur) => (cur ? { ...cur, counts: c } : cur))} refreshKey={listKey} canDecide={false} initialFilter={counts.failed > 0 ? 'Failed' : (counts.newlyImported > 0 ? 'Imported' : '')} />
          </>
        ) : (
          <div className="notice">
            <span>
              <b>{result.imported}</b> {result.kind === 'bank' ? 'statement line(s)' : result.kind === 'expenses' ? 'expense(s)' : 'invoice(s)'} imported from <b>{file?.name}</b>.
              {result.duplicates > 0 && <> {result.duplicates} already on file — skipped, nothing overwritten.</>}
            </span>
          </div>
        )}
        {result.kind === 'bank' && result.summary && (
          <div className="notice" role="status" style={{ marginTop: 10 }}>
            <span>
              <b>Matching of the new lines:</b> matched {result.summary.matched} · not matched yet {result.summary.unmatched}
              {result.summary.needsReview > 0 && <> · <b>Needs your review {result.summary.needsReview}</b></>}
            </span>
            {result.summary.needsReview > 0 && onReview && (
              <button type="button" className="btn btn-primary btn-sm" style={{ marginLeft: 10 }} onClick={() => { onReview(); }}>Review now →</button>
            )}
          </div>
        )}
        {result.fileAlreadyImported && (
          <div className="notice amber" style={{ marginTop: 10 }}><span>This exact file was already imported on {d(result.fileAlreadyImported.on)}.</span></div>
        )}
        {result.balanceCheck && result.balanceCheck.checked && (
          <div className={`notice ${result.balanceCheck.ok ? '' : 'red'}`} style={{ marginTop: 10 }}>
            <span>
              {result.balanceCheck.ok
                ? <>Statement balances tie: opening {inr(result.balanceCheck.opening?.value)} + credits {inr(result.balanceCheck.credits)} − debits {inr(result.balanceCheck.debits)} = closing {inr(result.balanceCheck.closing?.value)}.</>
                : <>Statement balances do <b>not</b> tie{result.balanceCheck.diff != null ? ` (out by ${inr(Math.abs(result.balanceCheck.diff))})` : ''}{result.balanceCheck.breaks?.length ? ` — ${result.balanceCheck.breaks.length} place(s) where a line seems to be missing, first on ${d(result.balanceCheck.breaks[0].date)}` : ''}. Amounts were not changed.</>}
            </span>
          </div>
        )}
        {result.balanceCheck && !result.balanceCheck.checked && result.balanceCheck.limitation && (
          <div className="small-muted" style={{ marginTop: 8 }}>{result.balanceCheck.limitation}</div>
        )}
        {(result.failedRows?.length > 0 && !(result.kind === 'bank' && counts)) && (
          <details open style={{ marginTop: 10 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{result.failedRows.length} row(s) were NOT imported — here is why</summary>
            <ul className="small-muted" style={{ margin: '6px 0 0 18px', lineHeight: 1.6 }}>
              {result.failedRows.slice(0, 50).map((f, i) => <li key={i}>Row {f.line}: {f.reason}</li>)}
            </ul>
          </details>
        )}
        {result.kind === 'bank' && result.autoMatched != null && result.imported > 0 && !result.summary && (
          <div className="notice" role="status" style={{ marginTop: 10, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ flex: 1 }}>
              <b>{result.imported} line(s) imported · {result.autoMatched} matched and proof attached · {result.needsReview} need your review</b>
            </span>
            {result.needsReview > 0 && onReview && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => { onReview(); }}>Review now →</button>
            )}
          </div>
        )}
        <ul className="small-muted" style={{ margin: '10px 0 0 18px', lineHeight: 1.7 }}>
          {result.value != null && <li>Value {inr(result.value)}.</li>}
          {result.openingSetTo != null && <li>Opening balance worked out from the statement: {inr(result.openingSetTo)}.</li>}
          {result.kind === 'bank' && result.imported > 0 && <li><b>{(result.summary && result.summary.matched) || 0} matched automatically, {result.suggested || 0} need your OK, {Math.max(0, ((result.summary && result.summary.unmatched) || 0) - (result.suggested || 0))} not recognised</b>{result.autoReconcileOn === false ? ' (Auto-reconcile is OFF, so nothing was matched by itself)' : ''} - see Bank &amp; Reconciliation, Auto-Reconcile.</li>}
          {result.autoPosted > 0 && <li>{result.autoPosted} credit(s) posted against client invoices — each can be undone on the Bank screen.</li>}
          {result.kind === 'bank' && result.loansLinked > 0 && <li>{result.loansLinked} hand-loan line(s) filed against the person, with the line as proof.</li>}
          {result.kind === 'bank' && result.billsFiled > 0 && <li>{result.billsFiled} office bill(s) filed or settled, with the line as proof.</li>}
          {result.kind === 'bank' && result.chargesFiled > 0 && <li>{result.chargesFiled} bank charge(s) filed under What the bank takes.</li>}
          {result.clientsCreated > 0 && <li>{result.clientsCreated} new client(s) added — fill in their GST and terms on the Clients screen.</li>}
          {result.paymentsRecorded > 0 && <li>{result.paymentsRecorded} receipt(s) recorded from the sheet.</li>}
          {result.noClient > 0 && <li>{result.noClient} line(s) not imported — no client on file with that name.</li>}
          {result.skippedLines > 0 && <li>{result.skippedLines} row(s) in the sheet were blank, totals or headings, and were passed over.</li>}
        </ul>
      </Modal>
    );
  }

  const s = preview?.summary || {};
  const cols = preview ? SAMPLE_COLUMNS[preview.kind] : [];
  const importable = preview && preview.permitted && s.rows > 0;
  const checking = preview?.kind === 'bank' && !!stmt;
  const plan = importPlan(stmt?.counts);
  const wrongBank = !!(bankCheck && !bankCheck.ok && !otherBankOk); // wait for "Use ICICI" or the yes

  return (
    <Modal
      wide
      title={fixedKind ? `Import ${fixedKind === 'bank' ? 'bank statement' : fixedKind}` : 'Import into Accounts'}
      onClose={onClose}
      footer={(
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          {checking ? (
            <ImportButtons counts={stmt.counts} busy={busy || !preview.permitted || wrongBank} onImport={commit} showImport />
          ) : (
            <button className="btn btn-primary" disabled={busy || !importable} onClick={commit}>
              {busy ? 'Working…' : importable ? `Import ${s.rows} line${s.rows === 1 ? '' : 's'}` : 'Import'}
            </button>
          )}
        </>
      )}
    >
      <div className="field">
        <label>File</label>
        <input type="file" onChange={choose} />
        {fixedKind === 'expenses' && <div style={{ marginTop: 6 }}><a className="link-btn" href="/downloads/office-expenses-import-sheet.xlsx" download>⬇ Download the import sheet</a> — fill it and choose it here.</div>}
        <div className="small-muted" style={{ marginTop: 4 }}>
          Any spreadsheet: Excel <b>.xlsx .xls .xlsm .xlsb</b>, OpenDocument <b>.ods</b>, <b>.csv</b>, <b>.tsv</b> or <b>.txt</b> —
          straight from net banking, Tally, Zoho or your own register. Nothing is written until you press Import.
        </div>
      </div>
      {!preview && (
        <details style={{ marginBottom: 10 }}>
          <summary className="small-muted" style={{ cursor: 'pointer' }}>…or paste the rows instead</summary>
          <textarea
            rows={6}
            style={{ width: '100%', fontFamily: 'monospace', fontSize: 11.5, marginTop: 6 }}
            placeholder={'Copy the rows (with the heading row) out of Excel or a statement and paste them here'}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
          <button className="btn btn-sm" disabled={!pasted.trim() || busy} onClick={usePasted}>Read pasted rows</button>
        </details>
      )}

      {busy && !preview && <div className="small-muted">Reading the file…</div>}
      {err && <div className="notice amber" style={{ marginBottom: 10 }}><span>{err}</span></div>}

      {preview && (
        <>
          <div style={ROW}>
            <label className="field"><span>This file is</span>
              <Combo value={preview.kind} disabled={busy} onChange={(e) => { setKind(e.target.value); read(file, { kind: e.target.value, sheet: preview.sheet, mapping: null }); }}>
                {preview.kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
              </Combo>
            </label>
            {preview.sheets.length > 1 && (
              <label className="field"><span>Sheet</span>
                <Combo value={preview.sheet} disabled={busy} onChange={(e) => read(file, { sheet: e.target.value, mapping: null })}>
                  {preview.sheets.map((n) => <option key={n}>{n}</option>)}
                </Combo>
              </label>
            )}
            <div className="small-muted" style={{ alignSelf: 'end', paddingBottom: 8 }}>
              Headings found on row {preview.headerRow} of <b>{preview.sheet}</b>
            </div>
          </div>

          {!preview.permitted && (
            <div className="notice red" style={{ marginBottom: 8 }}>
              <span>Your login can view but not add {preview.kindLabel.toLowerCase()} — ask an Accounts admin to import this file.</span>
            </div>
          )}

          {checking && (
            <>
              <StatementCheck batchId={stmt.batchId} counts={stmt.counts} onCounts={(c) => setStmt((cur) => (cur ? { ...cur, counts: c } : cur))} refreshKey={listKey} canDecide={preview.permitted} />
              <div className={`notice${plan.canImport ? '' : ' amber'}`} style={{ marginBottom: 8, alignItems: 'center', flexWrap: 'wrap' }}><span style={{ flex: '1 1 260px' }}>{plan.note} Nothing is saved until you press <b>Import New Transactions</b>.</span>{preview.permitted && <ImportButtons counts={stmt.counts} busy={busy || wrongBank} onImport={commit} showImport />}</div>
            </>
          )}
          <div className="notice" style={{ marginBottom: 8 }}>
            <span>
              <b>{s.rows} line(s) ready</b>
              {preview.kind === 'bank' && <> — {s.credits} credit(s) {inr(s.creditValue)} · {s.debits} debit(s) {inr(s.debitValue)} · {d(s.from)} to {d(s.to)}</>}
              {preview.kind === 'expenses' && <> — {inr(s.value)} including {inr(s.gst)} GST</>}
              {preview.kind === 'invoices' && <> — {inr(s.value)} before GST{s.received ? ` · ${inr(s.received)} received` : ''}</>}
              {s.skipped > 0 && <span className="small-muted"> · {s.skipped} blank / total / heading row(s) passed over</span>}
            </span>
          </div>

          {preview.kind === 'bank' && s.balanceCheck && s.balanceCheck.checked && (
            <div className={`notice ${s.balanceCheck.ok ? '' : 'red'}`} style={{ marginBottom: 8 }}>
              <span>
                {s.balanceCheck.ok
                  ? <>Balances tie: opening {inr(s.balanceCheck.opening?.value)} + credits − debits = closing {inr(s.balanceCheck.closing?.value)}.</>
                  : <>Balances do <b>not</b> tie{s.balanceCheck.diff != null ? ` — out by ${inr(Math.abs(s.balanceCheck.diff))}` : ''}. A line may be missing from this file. Nothing will be changed to force a match.</>}
              </span>
            </div>
          )}
          {preview.kind === 'bank' && s.balanceCheck && !s.balanceCheck.checked && s.balanceCheck.limitation && (
            <div className="small-muted" style={{ marginBottom: 8 }}>{s.balanceCheck.limitation}</div>
          )}
          {preview.kind === 'bank' && !checking && (s.failed > 0 || s.duplicates > 0) && (
            <div className="notice amber" style={{ marginBottom: 8 }}>
              <span>
                {s.newLines} new line(s) · {s.duplicates} already on file (skipped) · {s.failed} row(s) cannot be read
                {s.needsReview > 0 ? ` · ${s.needsReview} will be marked Needs Review` : ''}
              </span>
              {s.failedRows?.length > 0 && (
                <details style={{ marginTop: 6 }}>
                  <summary style={{ cursor: 'pointer' }}>Show the rows that cannot be read</summary>
                  <ul style={{ margin: '4px 0 0 16px' }}>{s.failedRows.slice(0, 30).map((f, i) => <li key={i}>Row {f.line}: {f.reason}</li>)}</ul>
                </details>
              )}
            </div>
          )}
          {preview.problems.length > 0 && (
            <div className="notice amber" style={{ marginBottom: 8 }}>
              <ul style={{ margin: '0 0 0 16px' }}>{preview.problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
          )}

          <div style={ROW}>
            {preview.kind === 'bank' && (
              <>
                {s.bankAccounts?.length > 0 && (
                  <label className="field"><span>Into bank account</span>
                    <Combo value={account} disabled={busy} onChange={(e) => changeAccount(e.target.value)}>
                      {s.bankAccounts.map((a) => (
                        <option key={a.id} value={a.id}>{a.bank}{a.accNo ? ` · ****${String(a.accNo).slice(-4)}` : ''}{a.name ? ` · ${a.name}` : ''}</option>
                      ))}
                    </Combo>
                  </label>
                )}
                {bankCheck && !bankCheck.ok && (
                  <div className="notice red" style={{ flexBasis: '100%', display: 'block' }} role="alert">
                    <b>Wrong bank account?</b> {bankCheck.message}
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6, alignItems: 'center' }}>
                      {bankCheck.suggest && <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => changeAccount(bankCheck.suggest.id)}>Use {bankCheck.suggest.label}</button>}
                      <label style={CHECK}><input type="checkbox" style={BOX} checked={otherBankOk} onChange={(e) => setOtherBankOk(e.target.checked)} /> No, it really belongs to {bankCheck.chosen}</label>
                    </div>
                  </div>
                )}
                <label style={CHECK}><input type="checkbox" style={BOX} checked={autoPost} onChange={(e) => setAutoPost(e.target.checked)} /> Post credits that name a client straight to their invoices</label>
              </>
            )}
            {!checking && <label style={CHECK}><input type="checkbox" style={BOX} checked={dedup} onChange={(e) => setDedup(e.target.checked)} /> Skip lines already on file</label>}
            {preview.kind === 'invoices' && preview.clients?.unknown?.length > 0 && (
              <label style={CHECK}>
                <input type="checkbox" style={BOX} checked={createClients} onChange={(e) => setCreateClients(e.target.checked)} />
                {' '}Add the {preview.clients.unknown.length} client(s) not on file (otherwise their lines are left out)
              </label>
            )}
          </div>

          <details open={s.rows === 0} style={{ marginBottom: 10 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Which column is which</summary>
            <div className="grid-2" style={{ marginTop: 8 }}>
              {preview.mapping.map((m) => {
                const value = m.columns.join(',');
                return (
                  <label className="field" key={m.field}><span>{m.label}</span>
                    <Combo value={value} disabled={busy} onChange={(e) => remap(m.field, e.target.value)}>
                      <option value="">— not in this file —</option>
                      {m.columns.length > 1 && <option value={value}>{m.columnNames.join(' + ')}</option>}
                      {preview.columns.map((c, i) => <option key={i} value={String(i)}>{c}</option>)}
                    </Combo>
                  </label>
                );
              })}
            </div>
          </details>

          {preview.sample.length > 0 && (
            <div className="tbl-wrap">
              <table>
                <thead><tr>{cols.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
                <tbody>
                  {preview.sample.map((r) => (
                    <tr key={r.line}>{cols.map(([k, , f]) => <td key={k}>{f ? f(r[k]) : (r[k] ?? '—')}</td>)}</tr>
                  ))}
                </tbody>
              </table>
              {s.rows > preview.sample.length && <div className="small-muted" style={{ padding: 6 }}>First {preview.sample.length} of {s.rows} shown.</div>}
            </div>
          )}
          {preview.skippedSample.length > 0 && (
            <div className="small-muted" style={{ marginTop: 6 }}>
              Passed over: {preview.skippedSample.map((k) => `row ${k.line} (${k.reason})`).join(', ')}{s.skipped > preview.skippedSample.length ? '…' : ''}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
