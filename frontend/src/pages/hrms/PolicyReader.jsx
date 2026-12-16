// ---------------------------------------------------------------------------
// READ AND SIGN (founder 2026-12-11: "when I press Open the document should open, I scroll to the end, tick I agree, type my full name
// as the signature and submit"). One screen with only the document on it; the declaration sits after the last line, so it is reached by
// reading down. A PDF is drawn page by page in the app; pasted wording is laid out with headings, lists and tables.
// Who may open and sign is decided by the server (/documents/:id/signing, /doc-register/policies/:id/file).
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../api';
import { TeamLinkMark } from '../../components/Logo.jsx';
import './PolicyReader.css';
import noHighlighter from './noHighlighter.js';

const errOf = (e, fallback) => (e.response && e.response.data && e.response.data.error) || fallback;
const IST = 'Asia/Kolkata';
const dayText = (d) => {
  const s = String(d || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: IST });
  return s; // older documents keep the date as it was typed, e.g. "01 Feb 2026"
};
const stampText = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: IST });

// --- pasted wording: ALL CAPITALS line = heading, "- " = bullet, "1." = numbered, "a | b" lines = table, "NOTE:" = note ------------
const BULLET = /^[-•*]\s+/;
const NUMBER = /^(\d{1,2})[.)]\s+/;
const isRow = (l) => l.includes(' | ');
const isHeading = (l) => l.length <= 90 && /[A-Z]/.test(l) && l === l.toUpperCase() && !BULLET.test(l) && !isRow(l);

export function blocksOf(text, title) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.trim());
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    if (!l) continue; // eslint-disable-line no-continue
    if (!out.length && title && l.toLowerCase() === String(title).trim().toLowerCase()) continue; // eslint-disable-line no-continue
    if (isRow(l) && lines[i + 1] && isRow(lines[i + 1])) {
      const rows = [];
      while (i < lines.length && lines[i] && isRow(lines[i])) { rows.push(lines[i].split(' | ')); i += 1; }
      i -= 1;
      out.push({ kind: 'table', rows });
    } else if (BULLET.test(l) || NUMBER.test(l)) {
      const kind = BULLET.test(l) ? 'ul' : 'ol';
      const mark = kind === 'ul' ? BULLET : NUMBER;
      const items = [];
      const start = kind === 'ol' ? Number(l.match(NUMBER)[1]) : 1;
      while (i < lines.length && mark.test(lines[i])) { items.push(lines[i].replace(mark, '')); i += 1; }
      i -= 1;
      out.push({ kind, items, start });
    } else if (/^note\s*:/i.test(l)) out.push({ kind: 'note', text: l.replace(/^note\s*:\s*/i, '') });
    else if (isHeading(l)) out.push({ kind: 'h', text: l });
    else out.push({ kind: 'p', text: l });
  }
  return out;
}

function Wording({ text, title }) {
  const blocks = useMemo(() => blocksOf(text, title), [text, title]);
  return (
    <div className="pr-text">
      {blocks.map((b, i) => {
        if (b.kind === 'h') return <h2 key={i}>{b.text}</h2>;
        if (b.kind === 'ul') return <ul key={i}>{b.items.map((x, j) => <li key={j}>{x}</li>)}</ul>;
        if (b.kind === 'ol') return <ol key={i} start={b.start}>{b.items.map((x, j) => <li key={j}>{x}</li>)}</ol>;
        if (b.kind === 'note') return <div key={i} className="pr-note"><b>Note:</b> {b.text}</div>;
        if (b.kind === 'table') {
          return (
            <div key={i} className="pr-tablewrap">
              <table>
                <thead><tr>{b.rows[0].map((c, j) => <th key={j}>{c}</th>)}</tr></thead>
                <tbody>{b.rows.slice(1).map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
        return <p key={i}>{b.text}</p>;
      })}
    </div>
  );
}

// --- a PDF, every page one under another (pdf.js is fetched only when a PDF is opened) ---------------------------------------------
function PdfPages({ bytes, onDone, onFail }) {
  const host = useRef(null);
  useEffect(() => {
    let cancelled = false;
    let doc = null;
    const el = host.current;
    (async () => {
      try {
        const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
        lib.GlobalWorkerOptions.workerSrc = worker.default;
        doc = await lib.getDocument({ data: new Uint8Array(bytes.slice(0)), isEvalSupported: false }).promise;
        const width = Math.max(280, (el.clientWidth || 800) - 2); // the page's own 1px border on each side
        // LETTERS MUST BE CRISP (founder 2026-12-16: "the letters show a little blurred"): a page drawn pixel for pixel on an ordinary
        // screen comes out soft, so it is drawn at twice the size at least and shown down to the page width. A very long document is drawn
        // a little smaller so a phone does not run out of memory.
        const ratio = Math.min(Math.max(window.devicePixelRatio || 1, doc.numPages > 30 ? 1.5 : 2), 3);
        for (let i = 1; i <= doc.numPages; i += 1) {
          if (cancelled) return;
          const page = await doc.getPage(i); // eslint-disable-line no-await-in-loop
          const vp = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * ratio });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(vp.width);
          canvas.height = Math.floor(vp.height);
          canvas.className = 'pr-page';
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', `Page ${i} of ${doc.numPages}`);
          el.appendChild(canvas);
          await page.render({ canvasContext: noHighlighter(canvas.getContext('2d')), viewport: vp }).promise; // eslint-disable-line no-await-in-loop
        }
        if (!cancelled) onDone();
      } catch (e) {
        if (!cancelled) onFail();
      }
    })();
    return () => {
      cancelled = true;
      if (doc) doc.destroy().catch(() => {});
      if (el) el.innerHTML = '';
    };
  }, [bytes, onDone, onFail]);
  return <div ref={host} className="pr-pages" />;
}

// --- the declaration after the last page ----------------------------------------------------------------------------------------
function Declaration({ info, onSign }) {
  const [agreed, setAgreed] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const preview = info.status === 'preview';
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await onSign({ agreed, signedName: name }); } catch (err) { setError(errOf(err, 'This could not be saved. Please try again.')); setBusy(false); }
  }
  if (info.status === 'signed') {
    return (
      <section className="pr-sign pr-done" aria-label="Your signature">
        <h2>✓ Signed</h2>
        <p>You have read this document and agreed to it.</p>
        <div className="pr-signature">{info.signed.name}</div>
        <div className="pr-signline">{info.signed.name}{info.signed.at ? ` · ${stampText(info.signed.at)}` : ''}{info.signed.version ? ` · Version ${info.signed.version}` : ''}</div>
      </section>
    );
  }
  return (
    <form className="pr-sign" onSubmit={submit}>
      <h2>Acknowledgement and declaration</h2>
      {preview && <div className="pr-banner">Preview of what employees see here. {info.why}</div>}
      {info.status === 'add-signature' && <div className="pr-banner">You acknowledged this on {dayText(info.acknowledgedOn)}. Please add your signature.</div>}
      <h3>Terms and conditions</h3>
      <ol>
        <li>I have read the whole of “{info.title}” (version {info.version}) and I understand it.</li>
        <li>I agree to follow the rules and procedures written in it.</li>
        <li>I understand that the company may change this document, and that a new version may ask me to sign again.</li>
        <li>I understand that typing my full name below is my signature, and that it is recorded with the date and time.</li>
      </ol>
      <label className="pr-agree">
        <input type="checkbox" checked={agreed} disabled={preview} onChange={(e) => { setAgreed(e.target.checked); setError(''); }} />
        <span>I agree to the terms and conditions above.</span>
      </label>
      <div className="pr-fields">
        <label className="pr-name">Full name (your signature)
          <input type="text" value={name} disabled={preview} autoComplete="name" maxLength={120} placeholder="Type your full name" onChange={(e) => { setName(e.target.value); setError(''); }} />
          {!preview && info.myName && <span className="pr-hint">As on your record: {info.myName}</span>}
        </label>
        <div className="pr-date">Date<b>{dayText(new Date().toISOString())}</b></div>
      </div>
      <div className="pr-signature" aria-hidden="true">{name}</div>
      {error && <div className="pr-error" role="alert">{error}</div>}
      <button type="submit" className="btn btn-primary" disabled={preview || busy || !agreed || !name.trim()}>{busy ? 'Saving…' : 'Submit and sign'}</button>
    </form>
  );
}

export default function PolicyReader({ policyId, title, onClose, onSigned }) {
  const [info, setInfo] = useState(null);
  const [wording, setWording] = useState(null); // { text, hasFile, fileName }
  const [file, setFile] = useState(null); // { kind: 'pdf' | 'image' | 'other', bytes?, url? }
  const [drawn, setDrawn] = useState(false);
  const [pdfFailed, setPdfFailed] = useState(false);
  const [error, setError] = useState('');
  const done = useCallback(() => setDrawn(true), []);
  const failed = useCallback(() => setPdfFailed(true), []);

  const loadInfo = useCallback(() => api.get(`/documents/${policyId}/signing`).then((r) => setInfo(r.data)), [policyId]);

  useEffect(() => {
    let live = true;
    let url = '';
    loadInfo().catch((e) => live && setError(errOf(e, 'This document could not be opened.')));
    api.get(`/doc-register/policies/${policyId}/file`, { params: { meta: 1 } })
      .then(async (r) => {
        if (!live) return;
        const w = r.data;
        if (w.hasFile) {
          const ext = String(w.fileName || '').split('.').pop().toLowerCase();
          if (ext === 'pdf' || ['png', 'jpg', 'jpeg'].includes(ext)) {
            const got = await api.get(`/doc-register/policies/${policyId}/file`, { responseType: 'arraybuffer' });
            if (!live) return;
            if (ext === 'pdf') setFile({ kind: 'pdf', bytes: got.data });
            else { url = URL.createObjectURL(new Blob([got.data])); setFile({ kind: 'image', url }); }
          } else setFile({ kind: 'other' });
        }
        setWording(w);
      })
      .catch((e) => {
        if (!live) return;
        if (e.response && e.response.status === 404) setWording({ text: '', hasFile: false });
        else setError(errOf(e, 'This document could not be opened.'));
      });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [policyId, loadInfo]);

  // the page behind does not scroll while the document is open; Esc closes it
  useEffect(() => {
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => { document.body.style.overflow = was; window.removeEventListener('keydown', key); };
  }, [onClose]);

  async function download() {
    try {
      const res = await api.get(`/doc-register/policies/${policyId}/file`, { responseType: 'blob' });
      const href = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = href; a.download = String(wording.fileName || 'document').replace(/[\\/:*?"<>|]+/g, ''); document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 60000);
    } catch (e) { setError('The file could not be downloaded.'); }
  }

  async function sign(body) {
    if (info.status === 'sign-again') await api.post(`/doc-register/policies/${policyId}/reack`, body);
    else await api.post(`/documents/${policyId}/acknowledge`, body);
    await loadInfo();
    if (onSigned) onSigned();
  }

  const heading = (info && info.title) || title || 'Document';
  const ready = info && wording;
  const asFile = ready && file && (file.kind === 'image' || (file.kind === 'pdf' && !pdfFailed));
  const asText = ready && !asFile && !!wording.text;
  const nothing = ready && !asFile && !asText && !wording.hasFile;
  const downloadOnly = ready && !asFile && !asText && wording.hasFile;
  // the declaration appears only once there is something on the screen to have read
  const showSign = ready && !nothing && (!(file && file.kind === 'pdf' && !pdfFailed) || drawn);

  return createPortal(
    <div className="pr-overlay" role="dialog" aria-modal="true" aria-label={heading}>
      <div className="pr-bar">
        <b>{heading}</b>
        {wording && wording.hasFile && <button type="button" className="btn btn-sm" onClick={download}>Download</button>}
        <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>
      </div>
      <div className="pr-scroll">
        <article className={`pr-paper${asFile ? ' pr-paper-file' : ''}`}>
          {error && <div className="pr-error" role="alert">{error}</div>}
          {!ready && !error && <div className="pr-muted">Opening…</div>}
          {ready && (
            <header className={`pr-head${asFile ? ' pr-head-slim' : ''}`}>
              {!asFile && <TeamLinkMark width={190} />}
              <h1>{heading}</h1>
              <div className="pr-meta">
                {[info.category, `Version ${info.version}`, info.uploadedBy && `Issued by ${info.uploadedBy}`, dayText(info.effectiveOn || info.uploadedDate)].filter(Boolean).join(' · ')}
              </div>
            </header>
          )}
          {ready && info.status === 'sign-again' && <div className="pr-banner">There is a new version for you to sign.{info.change ? ` What changed: ${info.change}` : ''}</div>}
          {asFile && file.kind === 'pdf' && (
            <>
              <PdfPages bytes={file.bytes} onDone={done} onFail={failed} />
              {!drawn && <div className="pr-muted">Loading the pages…</div>}
            </>
          )}
          {asFile && file.kind === 'image' && <img className="pr-page" src={file.url} alt={heading} />}
          {asText && <Wording text={wording.text} title={heading} />}
          {nothing && <div className="pr-banner">The wording of this document has not been added yet{info.status === 'none' ? '' : ', so it cannot be signed'}. Please ask HR.</div>}
          {downloadOnly && <div className="pr-banner">This document cannot be shown here. Press Download above{info.status === 'none' ? ' to read it.' : ', read it, then sign below.'}</div>}
          {showSign && info.status !== 'none' && <Declaration key={info.status} info={info} onSign={sign} />}
        </article>
      </div>
    </div>,
    document.body,
  );
}
