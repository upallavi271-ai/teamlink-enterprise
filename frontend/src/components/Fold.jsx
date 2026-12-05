// A FEATURE INSIDE AN EXISTING TAB (founder 2026-12-05: "not as separate tabs - put these features in the existing tabs, only what is
// necessary on screen"). Closed until opened, so the tab looks as it did; nothing is read from the server until it is opened.
// ?section=<id> or the old ?tab=<id> in the address opens it, so old links and bell notices keep working.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import '../pages/hrms/DocRegister.css';

export default function Fold({ id, title, hint, children }) {
  const [params] = useSearchParams();
  const asked = params.get('section') === id || params.get('tab') === id;
  const [open, setOpen] = useState(asked);
  const box = useRef(null);
  useEffect(() => {
    if (!asked) return undefined;
    setOpen(true);
    const t = setTimeout(() => box.current && box.current.scrollIntoView({ behavior: 'smooth', block: 'start' }), 500);
    return () => clearTimeout(t);
  }, [asked]);
  return (
    <section ref={box} data-testid={`fold-${id}`} style={{ marginTop: 18, border: '1px solid var(--line, #e5e7eb)', borderRadius: 10, background: 'var(--card, transparent)' }}>
      <button
        type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        style={{ display: 'flex', gap: 10, alignItems: 'baseline', width: '100%', padding: '12px 16px', background: 'none', border: 0, cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' }}
      >
        <span aria-hidden="true" style={{ width: 12 }}>{open ? '▾' : '▸'}</span>
        <b>{title}</b>
        {hint && <span className="small-muted">{hint}</span>}
      </button>
      {open && <div className="drg" style={{ padding: '0 16px 16px' }}>{children}</div>}
    </section>
  );
}
