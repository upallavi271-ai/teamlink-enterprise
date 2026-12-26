import { useEffect, useRef, useState } from 'react';
import { showTell } from '../../utils/tellCandidate.js';

// The recruiter's choice (owner 2026-12-26): ticked, the candidate is messaged about what is saved next; not ticked (the start), they are not.
export default function TellCandidate({ call = false }) {
  const [on, setOn] = useState(false);
  const box = useRef({ on: false });
  box.current.on = on;
  useEffect(() => showTell(box.current), []);
  return (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0', fontWeight: 600, cursor: 'pointer' }}>
      <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} style={{ width: 16, height: 16, margin: 0 }} />
      <span>Send message to candidate{call ? <span style={{ display: 'block', fontWeight: 400, fontSize: 12 }}>Selected or rejected: the AI assistant also phones them with the result.</span> : null}</span>
    </label>
  );
}
