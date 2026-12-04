// "Follow-ups" next to Contact on a candidate row (founder 2026-12-04: "ikkada folowups buton add cheyyu"): opens the candidate's follow-up
// log in a window - the same log as the profile's Follow-ups tab (components/clients/FollowUpLog.jsx; the server decides who reads / writes).
import { useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../Modal.jsx';
import FollowUpLog from '../clients/FollowUpLog.jsx';
import './reach.css';

export default function FollowUpsRowButton({ candidateId, applicationId, name, onClosed }) {
  const [open, setOpen] = useState(false);
  if (!candidateId) return null;
  return (
    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} role="presentation">
      <button type="button" className="btn btn-sm rch-fu-btn" title="See and add follow-ups for this candidate" onClick={() => setOpen(true)}>🗓 Follow-ups</button>
      {open && createPortal(
        <Modal title={`Follow-ups · ${name || 'Candidate'}`} size="xwide" onClose={() => { setOpen(false); if (onClosed) onClosed(); }}>
          <FollowUpLog candidateId={candidateId} applicationId={applicationId} />
        </Modal>,
        document.body,
      )}
    </span>
  );
}
