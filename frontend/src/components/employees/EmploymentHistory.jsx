import { useEffect, useState } from 'react';
import api from '../../api';

// Employment History (HRMS-DOC-01 section 6): how the person joined and every designation / department change since. View only.
const dmy = (d) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '—');

export default function EmploymentHistory({ employeeId, refreshKey }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    setData(null);
    api.get(`/employees/${employeeId}/employment-history`)
      .then((r) => { if (live) setData(r.data); })
      .catch(() => { if (live) setData(null); }); // a role that may not see the record sees no card
    return () => { live = false; };
  }, [employeeId, refreshKey]);
  if (!data) return null;
  const { joining, current, changes, lastDesignationChange } = data;
  return (
    <div className="card section">
      <h3>Employment History</h3>
      {[
        ['Date of Joining', dmy(joining.date)],
        ['Joining Designation', joining.designation],
        ['Current Designation', current.designation],
        ['Department at Joining', joining.department],
        ['Current Department', current.department],
        ['Last Designation Change', dmy(lastDesignationChange)],
        ['Employment Status', current.status],
      ].map(([k, v]) => <div className="kv" key={k}><span className="k">{k}</span><span>{v || '—'}</span></div>)}
      <div className="tbl-wrap" style={{ marginTop: 10 }}>
        <table>
          <thead>
            <tr><th>Date</th><th>Change</th><th>Previous</th><th>New</th><th>Recorded by</th><th>Letter on file</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>{dmy(joining.date)}</td><td>Joined</td><td>—</td>
              <td>{[joining.designation, joining.department].filter(Boolean).join(', ') || '—'}</td>
              <td>—</td><td>{joining.letter || '—'}</td>
            </tr>
            {changes.map((c, i) => (
              <tr key={`${c.date}-${c.type}-${i}`}>
                <td>{dmy(c.date)}</td><td>{c.type}</td><td>{c.from || '—'}</td><td>{c.to || '—'}</td>
                <td>{c.by || '—'}</td><td>{c.letter || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small-muted">A change is dated the day it was saved in TeamLink.</p>
    </div>
  );
}
