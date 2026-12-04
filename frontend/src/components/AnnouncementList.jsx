// OPEN IT RIGHT THERE (founder 2026-12-04: "announcements akkade open cheselaga undali"): the announcement rows on the dashboards.
// A click on a title opens the whole message under that row; a second click (or Close) shuts it. Nothing is marked or changed.
import { Fragment, useState } from 'react';
import api from '../api';
import { AssignRow } from './proto.jsx';
import NoticeMedia from './NoticeMedia.jsx';
import { JoinMeeting } from './MeetingLink.jsx'; // also brings the .mtg-* styles

const SMALL = { fontSize: 11.5 };

export default function AnnouncementList({ items, showCategory = false }) {
  const [openId, setOpenId] = useState(null);
  // the list the Announcements page reads: it carries a notice's picture / video and meeting link. Read once, on the first open.
  const [full, setFull] = useState(null);

  function toggle(id) {
    setOpenId((cur) => (cur === id ? null : id));
    if (!full) {
      api.get('/announcements')
        .then((res) => setFull(new Map((res.data || []).map((a) => [a.id, a]))))
        .catch(() => setFull(new Map())); // the row's own words are still shown
    }
  }

  return items.map((a) => {
    const open = openId === a.id;
    const n = { ...a, ...((full && full.get(a.id)) || {}) };
    return (
      <Fragment key={a.id}>
        <AssignRow>
          <span style={{ minWidth: 0 }}>
            <button type="button" className="mtg-open-title" style={{ fontWeight: open ? 700 : 400 }} aria-expanded={open} onClick={() => toggle(a.id)} title={open ? 'Close' : 'Open this announcement'}>
              <span aria-hidden="true" className="cell-muted" style={{ marginRight: 6 }}>{open ? '▾' : '▸'}</span>{a.title}
            </button>
            {showCategory && <span className="cell-muted" style={SMALL}> — {a.category || 'General'}</span>}
          </span>
          <span className="cell-muted" style={{ ...SMALL, whiteSpace: 'nowrap' }}>{a.date}</span>
        </AssignRow>
        {open && (
          <div className="mtg-detail" role="region" aria-label={a.title} style={{ margin: '10px 18px' }}>
            <div className="mtg-d-top">
              <div className="mtg-d-meta">{[n.category || 'General', n.target, n.date, n.postedBy && `by ${n.postedBy}`].filter(Boolean).join(' · ')}</div>
              <button type="button" className="btn btn-sm" onClick={() => setOpenId(null)}>Close</button>
            </div>
            <div className="mtg-d-body">{n.body}</div>
            {n.media && <NoticeMedia key={n.id} a={n} />}
            {n.meetingLink && <JoinMeeting href={n.meetingLink} when={n.meetingWhen} />}
          </div>
        )}
      </Fragment>
    );
  });
}
