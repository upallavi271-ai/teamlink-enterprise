import { useEffect, useRef, useState } from 'react';
import { showTell } from '../../utils/tellCandidate.js';

// The recruiter's choice (owner 2026-12-26): ticked, the candidate is messaged about what is saved next; not ticked, they are not.
// It starts unticked. On our own hiring (`own`) it starts ticked for a rejection only (owner 2026-12-29, utils/tellCandidate.js).
export default function TellCandidate({ call = false, own = false }) {
  const [on, setOn] = useState(null); // null = not touched
  const box = useRef({ on: null, own: false });
  box.current.on = on;
  box.current.own = own;
  const ifRejected = own && on === null;
  useEffect(() => showTell(box.current), []);
  return (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0', fontWeight: 600, cursor: 'pointer' }}>
      <input type="checkbox" checked={on === null ? own : on} onChange={(e) => setOn(e.target.checked)} style={{ width: 16, height: 16, margin: 0 }} />
      <span>Send message to candidate{ifRejected ? ' if rejected' : ''}{call && !ifRejected ? <span style={{ display: 'block', fontWeight: 400, fontSize: 12 }}>Selected or rejected: the AI assistant also phones them with the result.</span> : null}</span>
    </label>
  );
}
