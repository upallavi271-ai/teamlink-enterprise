import { useEffect, useRef, useState } from 'react';
import { showTell } from '../../utils/tellCandidate.js';

// The recruiter's choice (owner 2026-12-26). It ALWAYS starts empty (owner 2027-01-01). Ticked, the candidate is messaged about what
// is saved next; left empty, a save that selects or rejects asks Yes / No in a pop-up (utils/tellCandidate.js). `own` = our own hiring.
export default function TellCandidate({ call = false, own = false }) {
  const [on, setOn] = useState(false);
  const box = useRef({ on: false, own: false });
  box.current.on = on;
  box.current.own = own;
  useEffect(() => showTell(box.current), []);
  return (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0', fontWeight: 600, cursor: 'pointer' }}>
      <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} style={{ width: 16, height: 16, margin: 0 }} />
      <span>Send message to candidate{call && on ? <span style={{ display: 'block', fontWeight: 400, fontSize: 12 }}>Selected or rejected: the AI assistant also phones them with the result.</span> : null}</span>
    </label>
  );
}
