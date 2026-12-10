import { useState } from 'react';
import './more.css';

// "+20 MORE" THAT OPENS (founder 2026-12-10: "more button click chesthey ravaali"): pressed, everything is listed; pressed again, it folds.

function MoreButton({ open, rest, onToggle }) {
  return (
    <button type="button" className="more-btn" aria-expanded={open} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggle(); }}>
      {open ? 'Show less' : `+${rest} more`}
    </button>
  );
}

// names in one line; opened, one name on each line
export function MoreNames({ names = [], max = 6 }) {
  const [open, setOpen] = useState(false);
  const rest = names.length - max;
  if (rest <= 0) return <>{names.join(', ')}</>;
  const button = <MoreButton open={open} rest={rest} onToggle={() => setOpen(!open)} />;
  if (!open) return <>{names.slice(0, max).join(', ')} {button}</>;
  return <span className="more-all"><ol>{names.map((n) => <li key={n}>{n}</li>)}</ol>{button}</span>;
}

// rows of a list: row(item) draws one; `as` is the element the button sits in
export function MoreRows({ items = [], max = 5, row, as: As = 'div' }) {
  const [open, setOpen] = useState(false);
  const rest = items.length - max;
  return (
    <>
      {(open ? items : items.slice(0, max)).map(row)}
      {rest > 0 && <As className="more-row"><MoreButton open={open} rest={rest} onToggle={() => setOpen(!open)} /></As>}
    </>
  );
}

export default MoreNames;
