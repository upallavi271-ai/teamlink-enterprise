// Contract and manpower vendors: a section inside Administration > HR audit checks (HR gap area 10). HR's own register.
import { useState } from 'react';
import api from '../../api';
import { useData, Wait, Tabs, getFile } from './Complaints.jsx';
import { Register, FieldsForm, Table, Kpis, Heading, fmt, rs } from './RegisterKit.jsx';
import './DocRegister.css';

export default function ContractWorkforce({ canWrite }) {
  const [view, setView] = useState('issues');
  const { data, error, load } = useData('/contract-workforce/overview');
  if (!data) return <div className="drg"><Wait error={error} /></div>;
  const who = data.contractors.map((c) => [c.id, c.name]);
  const contractorFields = [
    { key: 'name', label: 'Contractor name' }, { key: 'services', label: 'What they supply' }, { key: 'contactName', label: 'Contact person' }, { key: 'contactPhone', label: 'Phone' },
    { key: 'licenceNo', label: 'Labour licence number' }, { key: 'licenceExpires', label: 'Licence valid till', type: 'date' }, { key: 'pfCode', label: 'PF code' }, { key: 'esiCode', label: 'ESIC code' }, { key: 'gstin', label: 'GSTIN' },
    { key: 'insuranceExpires', label: 'Insurance valid till', type: 'date' }, { key: 'agreementStart', label: 'Agreement from', type: 'date' }, { key: 'agreementEnd', label: 'Agreement till', type: 'date' },
    { key: 'billingBasis', label: 'Billing basis', type: 'select', options: ['Per person per day', 'Per person per month', 'Fixed fee', 'Other'] }, { key: 'active', label: 'Active', type: 'checkbox' }, { key: 'note', label: 'Note', type: 'long' },
  ];
  const workerFields = [
    { key: 'contractorId', label: 'Contractor', type: 'select', options: who }, { key: 'name', label: 'Worker name' }, { key: 'role', label: 'Work they do' }, { key: 'core', label: 'This is core work of the company', type: 'checkbox' },
    { key: 'startOn', label: 'Started on', type: 'date' }, { key: 'endOn', label: 'Ended on', type: 'date' }, { key: 'dayRate', label: 'Billing rate per day (Rs)', type: 'number' }, { key: 'uan', label: 'UAN' }, { key: 'esiNo', label: 'ESIC number' },
    { key: 'inductionOn', label: 'Induction done on', type: 'date' }, { key: 'policiesAcceptedOn', label: 'Company policies accepted on', type: 'date' }, { key: 'reviewedOn', label: 'Contract-labour review on', type: 'date' },
  ];
  const monthFields = [
    { key: 'contractorId', label: 'Contractor', type: 'select', options: who }, { key: 'month', label: 'Month', type: 'month' }, { key: 'personDays', label: 'Person-days worked', type: 'number' }, { key: 'attendanceRef', label: 'Attendance sheet or proof' },
    { key: 'pfChallanNo', label: 'PF challan number' }, { key: 'pfPaidOn', label: 'PF paid on', type: 'date' }, { key: 'esiChallanNo', label: 'ESIC challan number' }, { key: 'esiPaidOn', label: 'ESIC paid on', type: 'date' },
    { key: 'invoiceNo', label: 'Invoice number' }, { key: 'invoiceAmount', label: 'Invoice amount (Rs)', type: 'number' }, { key: 'note', label: 'Note', type: 'long' },
  ];
  const reviewFields = [
    { key: 'contractorId', label: 'Contractor', type: 'select', options: who }, { key: 'onDate', label: 'Reviewed on', type: 'date' },
    { key: 'quality', label: 'Quality of people (1-5)', type: 'number' }, { key: 'timeliness', label: 'On time (1-5)', type: 'number' }, { key: 'compliance', label: 'Compliance papers (1-5)', type: 'number' }, { key: 'note', label: 'Note', type: 'long' },
  ];
  const base = '/contract-workforce';
  const reg = { canWrite, onChanged: load };
  const download = (what) => getFile(`${base}/export`, { what, format: 'xlsx' }, `Contract ${what}.xlsx`);
  return (
    <div className="drg">
      <Kpis items={[[data.counts.contractors, 'Active contractors'], [data.counts.workers, 'Workers supplied now'], [data.counts.issues, 'Things to fix', data.counts.issues > 0], [data.counts.ownContractStaff, 'Contract staff on TeamLink’s own roll']]} />
      <Tabs label="Contract worker views" value={view} onChange={setView} tabs={[['issues', 'To fix', data.issues.length], ['contractors', 'Contractors'], ['workers', 'Workers'], ['months', 'Months & challans'], ['reviews', 'Ratings'], ['agencies', 'Recruitment agencies'], ['bills', 'Same-amount bills', data.sameBills.length], ['company', 'Company registration']]} />
      {['issues', 'contractors', 'workers', 'months'].includes(view) && <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm" onClick={() => download(view)}>Download Excel</button></div>}
      {view === 'issues' && <Table empty="Nothing to fix. Start by adding the contractors." head={['Kind', 'Who', 'What is wrong']} rows={data.issues.map((i, n) => <tr key={n}><td>{i.kind}</td><td>{i.who}</td><td>{i.words}</td></tr>)} />}
      {view === 'contractors' && <Register {...reg} url={`${base}/contractors`} fields={contractorFields} rows={data.contractors} addWords="Add a contractor" head={['Contractor', 'Licence', 'Agreement till', 'Active']} cells={(c) => [<><b>{c.name}</b><div className="small-muted">{c.services}</div></>, <>{c.licenceNo || '—'}<div className="small-muted">till {fmt(c.licenceExpires)}</div></>, fmt(c.agreementEnd), c.active ? 'Yes' : 'No']} />}
      {view === 'workers' && <Register {...reg} url={`${base}/workers`} fields={workerFields} rows={data.workers} addWords="Add a worker" head={['Worker', 'Contractor', 'Since', 'Days', 'Core']} cells={(w) => [<><b>{w.name}</b><div className="small-muted">{w.role}</div></>, w.contractor, fmt(w.startOn), w.days, w.core ? 'Yes' : 'No']} />}
      {view === 'months' && <Register {...reg} url={`${base}/months`} fields={monthFields} rows={data.months} addWords="Add a month" head={['Month', 'Contractor', 'Person-days', 'PF / ESIC challan', 'Invoice', 'Against days worked']} cells={(m) => [m.month, m.contractor, m.personDays, `${m.pfChallanNo || '—'} / ${m.esiChallanNo || '—'}`, rs(m.invoiceAmount), m.differsPct === null ? '—' : <span className={Math.abs(m.differsPct) > 5 ? 'drg-late' : ''}>{m.differsPct > 0 ? '+' : ''}{m.differsPct}%</span>]} />}
      {view === 'reviews' && (<>
        <Table empty="No contractor yet." head={['Contractor', 'Workers', 'Quality', 'On time', 'Papers', 'Reviews', 'Last review', 'Open issues']} rows={data.scorecard.map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.workers}</td><td>{s.quality ?? '—'}</td><td>{s.timeliness ?? '—'}</td><td>{s.compliance ?? '—'}</td><td>{s.reviews}</td><td>{fmt(s.lastReview)}</td><td>{s.openIssues}</td></tr>)} />
        <Heading>Reviews</Heading>
        <Register {...reg} url={`${base}/reviews`} fields={reviewFields} rows={data.reviews} addWords="Add a review" head={['Date', 'Contractor', 'Scores', 'Note']} cells={(r) => [fmt(r.onDate), r.contractor, `${r.quality} / ${r.timeliness} / ${r.compliance}`, r.note || '—']} />
      </>)}
      {view === 'agencies' && <Table empty="No recruitment partner on record." head={['Agency', 'Status', 'Submitted', 'Selected', 'Joined', 'Duplicates', 'Agreement till']} rows={data.agencies.map((a) => <tr key={a.name}><td>{a.name}</td><td>{a.status}</td><td>{a.submitted}</td><td>{a.selected}</td><td>{a.joined}</td><td>{a.duplicates}{a.duplicatePct ? ` (${a.duplicatePct}%)` : ''}</td><td>{fmt(a.agreementTo)}</td></tr>)} />}
      {view === 'bills' && (<><div className="small-muted drg-note">The same amount on the same bill date from different vendors. Check before paying both.</div><Table empty="None found." head={['Bill date', 'Amount', 'Bills']} rows={data.sameBills.map((b, i) => <tr key={i}><td>{fmt(b.date)}</td><td>{rs(b.amount)}</td><td>{b.bills.join(' · ')}</td></tr>)} /></>)}
      {view === 'company' && (canWrite ? <FieldsForm title="Principal employer registration (CLRA)" initial={data.settings} onSubmit={(v) => api.put(`${base}/settings`, v)} onDone={load} fields={[{ key: 'principalRegNo', label: 'Registration number' }, { key: 'principalRegOn', label: 'Registered on', type: 'date' }, { key: 'soonDays', label: 'Warn this many days before something ends', type: 'number' }]} /> : <div className="small-muted">Registration: {data.settings.principalRegNo || 'not recorded'}</div>)}
    </div>
  );
}
