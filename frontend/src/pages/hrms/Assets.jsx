import { Fragment, useEffect, useRef, useState } from 'react';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import { Panel, PanelHead, AssignRow, EmptyMini, QaRow, FeatureTable } from '../../components/proto.jsx';
import Fold from '../../components/Fold.jsx';
import { isHR as hasHrmsAdmin, canManageServices } from '../../permissions';
import PeopleFilterBar, { peopleMatches, peopleOptions, statusOptions, textMatches } from '../../components/PeopleFilterBar.jsx';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { ListEmpty } from '../../components/ui/ListFilters.jsx';
import Combo from '../../components/Combo.jsx';
import { ComposeModal, Field, Row, useSubmit } from '../../components/ComposeForm.jsx';
import AssetReport, { NEW_ASSET_CATEGORIES } from './AssetReport.jsx';
import SimConnections from './SimConnections.jsx'; // vendor modules: the company's SIM numbers
import InsightsPanel from '../../components/charts/InsightsPanel.jsx';
import DataIoBar from '../../components/dataio/DataIoBar.jsx';
import AssetComplaintModal from './AssetComplaintModal.jsx';
import { SendRepairModal, BackRepairModal, RepairHistoryModal, repairEntries } from './AssetRepair.jsx';
import EmployeeStatusTag from '../../components/EmployeeStatusTag.jsx'; // an asset still held by somebody who has left shows Exited / Relieved beside the name
import AssetReplacements from './AssetReplacements.jsx'; // replacement requests from repair vendors / approved tickets (Stage C, 28 Oct 2026)
// Accounts spec S2: the fields Accounts needs + the repair log.
import { AccountsFields, DisposalFields, AssetRepairsModal, accountsDefaults, accountsNote } from './AssetAccountsFields.jsx';
import './Assets.css';

// The inventory's own statuses (backend/src/routes/assetInventory.js) and an
// asset REQUEST's (an EmployeeRecord: raised Open, then Approved / Rejected).
const ASSET_STATUSES = ['Available', 'Assigned', 'In Repair', 'Retired', 'Sold', 'Written off'];
// Out of use: no assign / repair / retire buttons (Sold / Written off: Accounts spec S2).
const OUT_OF_USE = ['Retired', 'Sold', 'Written off'];
// In the status filter only (founder 2026-12-30): somebody holds it and got it from another person (the server works it out: a.transfer).
const TRANSFER_TO = 'Transfer to';
const dayText = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const REQUEST_STATUSES = ['Open', 'Approved', 'Rejected'];
const EMPTY_ASSET_FILTERS = { q: '', code: '', name: '', department: '', role: '', status: '', category: '', from: '', to: '' };
const EMPTY_REQUEST_FILTERS = { q: '', code: '', name: '', department: '', role: '', status: '', from: '', to: '' };
const holderOf = (a) => a.assignedTo || {};
const purchasedOf = (a) => a.purchaseDate || a.createdAt;
const rupees = (n) => (n === null || n === undefined || n === '' ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);
const ASSET_SORTS = [
  ['new', 'Newest first', (a, b) => String(b.createdAt).localeCompare(String(a.createdAt))],
  ['name', 'Name A–Z', (a, b) => String(a.name || '').localeCompare(String(b.name || ''))],
  ['code', 'Asset code', (a, b) => String(a.assetCode || '').localeCompare(String(b.assetCode || ''), undefined, { numeric: true })],
  ['status', 'Status', (a, b) => String(a.status || '').localeCompare(String(b.status || ''))],
];

// SIM Card / Mobile Phone / Phone Charger: the SIM + phone import (2026-10-05).
// 2026-10-28: Mouse and Laptop Charger added (founder: "add asset lo category lo mouse ane option ledu"); Desktop removed ("desktop category teesey")
// 2027-01-01: Projectors, TV, Servers and CCTV Cameras added; "Other" removed (the server refuses it too).
const ASSET_CATEGORIES = ['Laptop', 'Laptop Charger', 'Monitor', 'Mouse', 'Keyboard', 'Mobile Phone', 'Phone Charger', 'SIM Card', 'Headset', 'ID Card', 'Printer', 'Projectors', 'TV', 'Servers', 'CCTV Cameras'];
// ONE NAME PER CATEGORY (founder 2026-10-28; the server stores the same names, backend/src/utils/assetCategory.js): "Head Set" is
// "Headset", "Mobile" is "Mobile Phone", and spellings that differ only in case / spaces / hyphens are shown once.
const CAT_SAME = { headset: 'Headset', headsets: 'Headset', mobile: 'Mobile Phone', mobiles: 'Mobile Phone', mobilephone: 'Mobile Phone', phonemobile: 'Mobile Phone', printer: 'Printer', printers: 'Printer', projector: 'Projectors', projectors: 'Projectors', tv: 'TV', tvs: 'TV', television: 'TV', televisions: 'TV', server: 'Servers', servers: 'Servers', cctv: 'CCTV Cameras', cctvcamera: 'CCTV Cameras', cctvcameras: 'CCTV Cameras' };
const catKey = (c) => String(c || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function oneCategoryList(list) {
  const seen = new Map();
  list.filter((c) => c && !['other', 'others'].includes(catKey(c))).forEach((c) => { const name = CAT_SAME[catKey(c)] || c; if (!seen.has(catKey(name))) seen.set(catKey(name), name); });
  return [...seen.values()];
}

// The reference compose layout. One asset is ONE thing, so these forms keep
// single-target semantics: add one asset, and allocate (or transfer) it to
// one employee.
function AddAssetModal({ onClose, onSaved, categories = ASSET_CATEGORIES }) {
  const [form, setForm] = useState({ name: '', category: 'Laptop', assetType: '', location: '', purchaseDate: new Date().toISOString().slice(0, 10), purchaseCost: '', warrantyUntil: '', ...accountsDefaults() });
  const { busy, error, setError, run } = useSubmit();
  async function submit() {
    if (!form.name.trim()) { setError('Enter the asset name.'); return; }
    const res = await run(() => api.post('/asset-inventory', { ...form, name: form.name.trim(), warrantyUntil: form.warrantyUntil || null }), 'Could not add the asset');
    if (res) onSaved(`Saved ${form.name.trim()}.${accountsNote(res.data)}`);
  }
  return (
    <ComposeModal title="Add Asset" onClose={onClose} onSubmit={submit} submitLabel="Add Asset" busy={busy} error={error}>
      <Field label="Asset name" required><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Dell Latitude 5440" /></Field>
      <Field label="Category">
        <Combo creatable value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          {categories.map((c) => <option key={c}>{c}</option>)}
        </Combo>
      </Field>
      <Row>
        <Field label="Asset type"><input value={form.assetType} onChange={(e) => setForm({ ...form, assetType: e.target.value })} placeholder="e.g. Latitude 5440" /></Field>
        <Field label="Location"><input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="e.g. Hyderabad office" /></Field>
      </Row>
      <Row>
        <Field label="Purchase date"><input type="date" value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} /></Field>
        <Field label="Purchase cost (₹)"><input inputMode="numeric" value={form.purchaseCost} onChange={(e) => setForm({ ...form, purchaseCost: e.target.value })} placeholder="e.g. 55000" /></Field>
      </Row>
      <Row>
        <Field label="Warranty until"><input type="date" value={form.warrantyUntil} onChange={(e) => setForm({ ...form, warrantyUntil: e.target.value })} /></Field>
      </Row>
      <AccountsFields form={form} setForm={setForm} />
    </ComposeModal>
  );
}

// ASSIGN BY DEPARTMENT, THEN EMPLOYEE (user, 2026-10-05). Step 1 picks the
// department (every active one, with its number of active people); step 2
// lists only that department's active employees, with their employee ID.
// `people` is GET /asset-inventory/people: { departments, employees }.
const NO_DEPT = '__none__';
function AllocateAssetModal({ asset, people, onClose, onSaved }) {
  const transfer = !!asset.assignedToId;
  // Starts on the asset's seat department ("BDE EDU-1" -> BDE) when it has one.
  const [department, setDepartment] = useState(asset.seatDepartment || '');
  const [employeeId, setEmployeeId] = useState('');
  const { busy, error, setError, run } = useSubmit();
  const all = (people && people.employees) || [];
  const depts = (people && people.departments) || [];
  const inDept = department
    ? all.filter((e) => (department === NO_DEPT ? !e.department : e.department === department) && e.id !== asset.assignedToId)
    : [];
  async function submit() {
    if (!department) { setError('First pick the department.'); return; }
    if (!employeeId) { setError('Now pick the employee.'); return; }
    const res = await run(() => api.patch(`/asset-inventory/${asset.id}/assign`, { employeeId }), 'Could not assign the asset');
    if (res) onSaved(`${asset.name} ${transfer ? 'moved' : 'given'} to ${(all.find((e) => e.id === employeeId) || {}).name || 'the employee'}.`);
  }
  return (
    <ComposeModal title={`${transfer ? 'Transfer' : 'Assign'} — ${asset.name}${asset.seatDepartment ? ` (seat ${asset.location})` : ''}`} onClose={onClose} onSubmit={submit} submitLabel={transfer ? 'Transfer' : 'Assign'} busy={busy} error={error}>
      {transfer && <div className="small-muted" style={{ marginBottom: 10 }}>Now with {asset.assignedToName}{asset.assignedTo?.department ? ` (${asset.assignedTo.department})` : ''}.</div>}
      {!people && <div className="small-muted">Loading people…</div>}
      <Field label="1. Department" required>
        <Combo departments value={department} onChange={(e) => { setDepartment(e.target.value); setEmployeeId(''); }}>
          <option value="">Pick the department</option>
          {depts.map((d) => <option key={d.name} value={d.name}>{`${d.name} (${d.count} ${d.count === 1 ? 'person' : 'people'})`}</option>)}
          {people && people.noDepartment > 0 && <option value={NO_DEPT}>{`No department on file (${people.noDepartment})`}</option>}
        </Combo>
      </Field>
      {department && (
        <Field label={`2. ${transfer ? 'Transfer to' : 'Give to'}`} required>
          {inDept.length === 0
            ? <div className="small-muted">Nobody active in this department yet. Pick another department.</div>
            : (
              <Combo value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">Pick the employee</option>
                {inDept.map((e) => <option key={e.id} value={e.id}>{`${e.name}${e.employeeCode ? ` · ${e.employeeCode}` : ''}${e.seats && e.seats.length ? ` · ${e.seats.join(', ')}` : e.designation ? ` · ${e.designation}` : ''}`}</option>)}
              </Combo>
            )}
        </Field>
      )}
    </ComposeModal>
  );
}

// EDIT AN ASSET (user, 2026-10-05: "Super Admin and HR can edit the assets").
// Shown only when the server says this login may edit (options.canEdit);
// the server checks again and writes every change to the asset's history.
// There is no serial-number / asset-tag column yet, so brand, model and
// serial go in "Asset type" — the search box finds them there.
function EditAssetModal({ asset, categories, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: asset.name || '', category: asset.category || '', assetType: asset.assetType || '', location: asset.location || '',
    purchaseDate: asset.purchaseDate || '', purchaseCost: asset.purchaseCost ?? '', warrantyUntil: asset.warrantyUntil || '', status: asset.status,
    ...accountsDefaults(asset),
  });
  const { busy, error, setError, run } = useSubmit();
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  // Status follows the holder: Assigned only with a holder, Available only without.
  const statusChoices = asset.assignedToId ? ['Assigned', 'In Repair', 'Retired', 'Sold', 'Written off'] : ['Available', 'In Repair', 'Retired', 'Sold', 'Written off'];
  async function submit() {
    if (!form.name.trim()) { setError('Enter the asset name.'); return; }
    if ((form.status === 'Sold' || form.status === 'Written off') && !form.disposalDate) { setError(`Enter the date it was ${form.status === 'Sold' ? 'sold' : 'written off'}.`); return; }
    const res = await run(() => api.patch(`/asset-inventory/${asset.id}`, { ...form, name: form.name.trim() }), 'Could not save the asset');
    if (res) onSaved(`Saved ${form.name.trim()}.${accountsNote(res.data)}`);
  }
  return (
    <ComposeModal title={`Edit — ${asset.assetCode}`} onClose={onClose} onSubmit={submit} submitLabel="Save" busy={busy} error={error}>
      <div className="small-muted" style={{ marginBottom: 10 }}>{asset.assignedToName ? `With ${asset.assignedToName}${asset.assignedTo?.department ? ` (${asset.assignedTo.department})` : ''}. Use Assign / Return to move it.` : 'Not with anyone (in stock).'}</div>
      <Field label="Asset name" required><input value={form.name} onChange={set('name')} placeholder="Lenovo ThinkPad T470" /></Field>
      <Row>
        <Field label="Category">
          <Combo creatable value={form.category} onChange={set('category')}>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </Combo>
        </Field>
        <Field label="Status">
          <Combo value={form.status} onChange={set('status')}>
            {[...new Set([form.status, ...statusChoices])].map((s) => <option key={s}>{s}</option>)}
          </Combo>
        </Field>
      </Row>
      <Row>
        <Field label="Asset type (brand, model, serial)"><input value={form.assetType} onChange={set('assetType')} placeholder="e.g. Lenovo T470 · SN PF0VNAK8" /></Field>
        <Field label="Location"><input value={form.location} onChange={set('location')} placeholder="e.g. Office" /></Field>
      </Row>
      <Row>
        <Field label="Purchase date"><input type="date" value={form.purchaseDate} onChange={set('purchaseDate')} /></Field>
        <Field label="Purchase cost (₹)"><input inputMode="numeric" value={form.purchaseCost} onChange={set('purchaseCost')} placeholder="e.g. 55000" /></Field>
      </Row>
      <Row>
        <Field label="Warranty until"><input type="date" value={form.warrantyUntil} onChange={set('warrantyUntil')} /></Field>
      </Row>
      <DisposalFields form={form} setForm={setForm} status={form.status} />
      <AccountsFields form={form} setForm={setForm} />
    </ComposeModal>
  );
}

// ONE SCREEN (founder 2026-12-14: "not so many asset tabs - as few as possible, everything on one screen"). The eleven
// "Key Features" screens are gone: each asset's row carries Assign / Transfer and Details (return, repair, edit, retire,
// barcode, purchase and warranty, history); waiting requests sit above the list; SIM & connections opens in place under
// it. The asset report has its own tab (founder, the same day: "assets report another tab i want").
export default function Assets() {
  const { user } = useAuth();
  // isHR here DRAWS WRITE CONTROLS, so it asks the write permission and not
  // only the read one. A Manager and an Assistant Manager are view-only (§3,
  // §4) and still hold Employee Management/view, so isHR() alone would have
  // gone on offering them every button on this screen. Both halves, because
  // the screen is an administration screen AND these are writes.
  const hrView = hasHrmsAdmin(user);
  const isHR = hrView && canManageServices(user);
  const [assets, setAssets] = useState([]);
  const [requests, setRequests] = useState([]);
  // asset COMPLAINTS ("Report a problem"): ticket id -> { ticketRef, kind, repair }
  const [complaints, setComplaints] = useState(new Map());
  const [reporting, setReporting] = useState(false);
  const [myAssetCount, setMyAssetCount] = useState(0);
  // GET /asset-inventory/people — departments + active employees for Assign.
  const [people, setPeople] = useState(null);
  // GET /asset-inventory/options — every active department, and canEdit.
  const [opts, setOpts] = useState(null);
  const [af, setAf] = useState(EMPTY_ASSET_FILTERS);
  const [rf, setRf] = useState(EMPTY_REQUEST_FILTERS);
  const [openId, setOpenId] = useState(null); // the asset whose Details are open under its row
  const [part, setPart] = useState('assets'); // the two tabs: 'assets' | 'report'
  const [sort, setSort] = useState('new');
  const [adding, setAdding] = useState(false);
  const [allocating, setAllocating] = useState(null);
  const [editing, setEditing] = useState(null);
  // "Saved …" after Assign / Edit (simple-UX rule: always say what happened).
  const [flash, setFlash] = useState('');
  const canEdit = !!(opts && opts.canEdit);
  // Repair with the vendor's slip (AssetRepair.jsx): which modal is open,
  // for which asset id, and the "Saved …" line shown after an action.
  const [repair, setRepair] = useState(null); // { mode: 'send' | 'back' | 'history', id }
  const [repairFlash, setRepairFlash] = useState('');
  // A CARD OPENS ITS RECORDS: which number card is open, what the server said behind each card, and a counter that re-reads the cards after a change.
  const [card, setCard] = useState(null);
  const [cardData, setCardData] = useState(null);
  const [stamp, setStamp] = useState(0);
  const [catPick, setCatPick] = useState(null); // a "By Category" row on the Asset report tab
  const [reportCat, setReportCat] = useState('');
  const listTop = useRef(null);

  function load() {
    setStamp((n) => n + 1);
    api.get('/asset-inventory').then((res) => setAssets(res.data)).catch(() => setAssets([]));
    api.get('/assets').then((res) => setRequests(res.data)).catch(() => setRequests([]));
    api.get('/asset-complaints').then((res) => setComplaints(new Map(res.data.rows.map((c) => [c.id, c])))).catch(() => setComplaints(new Map()));
    api.get('/asset-complaints/my-assets').then((res) => setMyAssetCount(res.data.rows.length)).catch(() => setMyAssetCount(0));
    api.get('/asset-inventory/options').then((res) => setOpts(res.data)).catch(() => setOpts(null));
    if (isHR) api.get('/asset-inventory/people').then((res) => setPeople(res.data)).catch(() => setPeople({ departments: [], employees: [] }));
  }
  useEffect(load, [isHR]);

  function addAsset() { setAdding(true); }
  function assign(asset) { setFlash(''); setAllocating(asset); }
  function edit(asset) { setFlash(''); setEditing(asset); }
  const done = (close) => (message) => { close(null); if (message) setFlash(message); load(); };
  const assetModals = (
    <>
      {adding && <AddAssetModal categories={oneCategoryList([...ASSET_CATEGORIES, ...assets.map((a) => a.category)])} onClose={() => setAdding(false)} onSaved={(m) => { setAdding(false); setFlash(m || 'Asset added.'); load(); }} />}
      {allocating && <AllocateAssetModal asset={allocating} people={people} onClose={() => setAllocating(null)} onSaved={done(setAllocating)} />}
      {editing && <EditAssetModal asset={editing} categories={oneCategoryList([...ASSET_CATEGORIES, ...assets.map((a) => a.category)])} onClose={() => setEditing(null)} onSaved={done(setEditing)} />}
      {flash && <div className="asrep-flash" role="status">{flash}</div>}
    </>
  );
  async function markReturned(asset) { await api.patch(`/asset-inventory/${asset.id}/return`); load(); }
  // A repair action answers with the saved asset; put it in the list at once
  // so the open repair history shows the new entry.
  function repairSaved(updated, message) {
    if (updated && updated.id) setAssets((list) => list.map((x) => (x.id === updated.id ? updated : x)));
    if (message) { setRepair(null); setRepairFlash(message); }
  }
  async function retire(asset) { await api.patch(`/asset-inventory/${asset.id}/retire`); load(); }
  // A complaint (Report a problem) is decided through its own door so the answer can say what happened to the repair; a plain asset request as before.
  async function decideRequest(r, status) {
    setFlash('');
    try {
      if (complaints.has(r.id)) {
        const res = await api.post(`/asset-complaints/${r.id}/decision`, { decision: status });
        const f = res.data.follow || {};
        if (status === 'Approved' && f.kind === 'Repair') setFlash(f.repairNo ? `Approved. Repair ${f.repairNo} was made${f.vendor ? ` and sent to ${f.vendor}` : '. No repair vendor is set up for this kind of asset yet, so Admin has to link one'}.` : 'Approved.');
        else setFlash(status === 'Approved' ? 'Approved. Nothing goes to a repair vendor for this kind of complaint.' : 'Saved.');
      } else {
        await api.patch(`/assets/${r.id}/status`, { status });
      }
    } catch (e) { setFlash(e?.response?.data?.error || 'Could not save the decision.'); }
    load();
  }

  // THE INVENTORY FILTERS — asset code/name, the HOLDER's ID, name,
  // department and role (an unassigned asset has no holder, so it drops out
  // once any of those is set), the asset's own status and category, and the
  // purchase date. Shared by every inventory screen below.
  // Department = the holder's, or for an asset in stock the department of its
  // seat (location "BDE EDU-1", "HR", "R&D-3") — the server's departmentArm.
  // The server decides it once (assetInventory.js deptOfSeat: the seat code's
  // FIRST word — "BDE MED" is BDE) and sends it as a.department.
  const inDept = (a, d) => !d || a.department === d;
  // With a card open the list starts from exactly the assets that card counted.
  const cardTile = card && cardData ? (cardData.tiles || []).find((t) => t.key === card) : null;
  const cardIds = cardTile && cardData.tileIds ? new Set(cardData.tileIds[card] || []) : null;
  const pool = cardIds ? assets.filter((a) => cardIds.has(a.id)) : assets;
  const statusOf = (a) => (af.status === TRANSFER_TO && a.transfer ? TRANSFER_TO : a.status);
  const shownAssets = pool.filter((a) => textMatches(`${a.assetCode} ${a.name} ${a.category || ''} ${a.assetType || ''} ${a.location || ''} ${a.assignedToName || ''}`, af.q)
    && peopleMatches(a, { ...af, department: '' }, holderOf, statusOf, purchasedOf) && inDept(a, af.department)
    && (!af.category || (a.category || '') === af.category))
    .sort((ASSET_SORTS.find(([k]) => k === sort) || ASSET_SORTS[0])[2]);
  const assigned = shownAssets.filter((a) => a.assignedToId);
  const assetOpts = peopleOptions(assets.filter((a) => a.assignedTo), holderOf);
  // DEPARTMENT FILTER = every active department (server list, scoped by role),
  // each with how many assets its people hold among the rows matching the
  // OTHER filters — so it cascades. 0 shows "(0)" and stays pickable (user ask).
  const otherThanDept = pool.filter((a) => textMatches(`${a.assetCode} ${a.name} ${a.category || ''} ${a.assetType || ''} ${a.location || ''} ${a.assignedToName || ''}`, af.q)
    && peopleMatches(a, { ...af, department: '' }, holderOf, statusOf, purchasedOf)
    && (!af.category || (a.category || '') === af.category));
  const deptNames = [...new Set([...((opts && opts.departments) || []), ...assetOpts.departments])].sort((x, y) => x.localeCompare(y));
  const deptHeld = {};
  otherThanDept.forEach((a) => {
    const d = a.department;
    if (d) deptHeld[d] = (deptHeld[d] || 0) + 1;
  });
  const deptOptions = deptNames.map((d) => ({ value: d, label: `${d} (${deptHeld[d] || 0})` }));
  // Category counts the same way (rows matching every filter but category).
  const catHeld = {};
  pool.filter((a) => textMatches(`${a.assetCode} ${a.name} ${a.category || ''} ${a.assetType || ''} ${a.location || ''} ${a.assignedToName || ''}`, af.q)
    && peopleMatches(a, { ...af, department: '' }, holderOf, statusOf, purchasedOf) && inDept(a, af.department))
    .forEach((a) => { const c = a.category || 'No category'; catHeld[c] = (catHeld[c] || 0) + 1; });
  const assetCategories = oneCategoryList([...ASSET_CATEGORIES, ...assets.map((a) => a.category)]);
  const assetBar = (statuses = [...ASSET_STATUSES, TRANSFER_TO], rows = shownAssets) => (
    <PeopleFilterBar
      filters={af} setFilters={setAf} search="Asset code, name, type or location" people={hrView}
      departments={hrView ? deptOptions : undefined} roles={hrView ? assetOpts.roles : undefined}
      statuses={statuses} shown={rows.length} total={pool.length}
      dates="Purchased on" labels={{ category: 'Category' }}
    >
      <Combo value={af.category} title="Category" onChange={(e) => setAf((f) => ({ ...f, category: e.target.value }))}>
        <option value="">All categories</option>
        {assetCategories.map((c) => [c, catHeld[c] || 0]).filter(([c, n]) => n > 0 || c === af.category || NEW_ASSET_CATEGORIES.includes(c))
          .map(([c, n]) => <option key={c} value={c}>{`${c} (${n})`}</option>)}
      </Combo>
      <label className="lf-sort">
        Sort
        <Combo value={sort} onChange={(e) => setSort(e.target.value)}>
          {ASSET_SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Combo>
      </label>
    </PeopleFilterBar>
  );
  const afLike = { activeCount: Object.values(af).filter(Boolean).length, clear: () => setAf(EMPTY_ASSET_FILTERS) };
  const emptyAssets = (none) => <ListEmpty lf={afLike} noun="assets" title={cardIds && !pool.length ? 'No assets under this card.' : none} />;

  // Click a card: the list below shows its records, with no other filter narrowing them. Click it again, or "Show all assets", to go back.
  function openCard(key) {
    setAf(EMPTY_ASSET_FILTERS);
    setOpenId(null);
    if (card === key) { setCard(null); return; }
    setCard(key);
    setTimeout(() => { if (listTop.current) listTop.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 0);
  }

  // Asset REQUESTS are per employee, with the request's own status.
  const shownRequests = requests.filter((r) => textMatches(`${r.title} ${r.detail || ''} ${r.employee?.name || ''}`, rf.q) && peopleMatches(r, rf));
  const requestOpts = peopleOptions(requests);
  const rfLike = { activeCount: Object.values(rf).filter(Boolean).length, clear: () => setRf(EMPTY_REQUEST_FILTERS) };

  // ALL ASSETS ON ONE PAGE (user, 2026-10-05: "all assets are not clearly
  // visible"). 250 a page, so the whole register shows at once; the pager only
  // appears past 250.
  const page = usePaged(shownAssets, 250);
  const pager = <Pager page={page} noun="assets" />;

  // ---- Asset requests and "Report a problem" complaints ------------------
  const isWaiting = (r) => ['Pending', 'Open'].includes(r.status);
  const waiting = requests.filter(isWaiting);
  const requestRows = (list) => list.map((r) => (
    <tr key={r.id}>
      <td>{r.employee?.name || '—'}</td>
      <td>
        {r.title}
        {r.detail ? <div className="small-muted">{r.detail}</div> : null}
        {complaints.get(r.id) && <div className="small-muted"><b>{complaints.get(r.id).ticketRef}</b> · {complaints.get(r.id).kind}{complaints.get(r.id).repair ? ` · repair ${complaints.get(r.id).repair.repairNo} ${complaints.get(r.id).repair.vendor ? `with ${complaints.get(r.id).repair.vendor}` : '(no repair vendor linked yet)'}` : ''}</div>}
      </td>
      <td><span className={`status ${r.status === 'Approved' ? 'active' : r.status === 'Rejected' ? 'rejected' : 'pending'}`}>{r.status}</span></td>
      <td>{isHR && isWaiting(r) ? (
        <>
          <button className="btn btn-sm btn-primary" onClick={() => decideRequest(r, 'Approved')}>Approve</button>{' '}
          <button className="btn btn-sm btn-danger" onClick={() => decideRequest(r, 'Rejected')}>Reject</button>
        </>
      ) : '—'}</td>
    </tr>
  ));

  // ---- One asset's Details, under its row ----------------------------------
  const startRepair = (mode, id) => { setRepairFlash(''); setRepair({ mode, id }); };
  const openRepair = repair && assets.find((x) => x.id === repair.id);
  const details = (a) => {
    const reps = repairEntries(a);
    const now = a.status === 'In Repair' && reps.find((h) => h.kind === 'repair' && h.step === 'sent');
    const history = a.history || [];
    return (
      <div style={{ padding: '4px 0 8px' }}>
        <div className="small-muted" style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 8 }}>
          <span>Barcode <b style={{ fontFamily: 'monospace' }}>{`TL-${String(a.assetCode).replace(/\D/g, '').slice(-6).padStart(6, '0')}`}</b></span>
          <span>Purchased <b>{a.purchaseDate || '—'}</b></span>
          <span>Cost <b>{rupees(a.purchaseCost)}</b></span>
          <span>Warranty until <b>{a.warrantyUntil || 'Not recorded'}</b></span>
          <span>{now ? `In repair with ${now.vendor}${now.expectedBack ? `, back by ${now.expectedBack}` : ''}` : reps.length ? `${reps.filter((h) => h.step !== 'back' && h.text !== 'Repair completed').length} repair(s)` : 'No repairs yet'}</span>
        </div>
        <div className="asrep-row-actions" style={{ justifyContent: 'flex-start', marginBottom: 8 }}>
          {isHR && a.assignedToId && <button className="btn btn-sm" onClick={() => markReturned(a)}>Mark Returned</button>}
          {isHR && a.status === 'In Repair' && <button className="btn btn-sm btn-primary" onClick={() => startRepair('back', a.id)}>Back from repair</button>}
          {isHR && !['In Repair', ...OUT_OF_USE].includes(a.status) && <button className="btn btn-sm" onClick={() => startRepair('send', a.id)}>Send for repair</button>}
          <button className="btn btn-sm" onClick={() => startRepair('history', a.id)}>Repair history</button>
          <button className="btn btn-sm" onClick={() => startRepair('log', a.id)}>Repairs &amp; costs</button>
          {canEdit && <button className="btn btn-sm" onClick={() => edit(a)}>Edit</button>}
          {isHR && !OUT_OF_USE.includes(a.status) && <button className="btn btn-sm btn-danger" onClick={() => retire(a)}>Retire</button>}
        </div>
        <div style={{ fontSize: 12 }}>
          <b>History</b>
          {history.length === 0 ? <div className="small-muted">Nothing recorded yet.</div> : (
            <div style={{ maxHeight: 160, overflowY: 'auto' }}>
              {history.map((h, i) => (
                <div key={h.id || i} className="small-muted">{h.at ? `${h.at} · ` : ''}{h.text || h.issue || '—'}{h.by ? ` · ${h.by}` : ''}</div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const byCat = {};
  assets.forEach((a) => { const c = a.category || 'No category'; byCat[c] = (byCat[c] || 0) + 1; });
  const openCategory = (c) => setCatPick({ category: reportCat === c ? '' : c });

  return (
    <div>
      <div className="tabs" role="tablist" aria-label="Assets">
        {[['assets', 'Assets'], ['report', 'Asset report']].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={part === k} className={`tab-btn${part === k ? ' active' : ''}`} onClick={() => { setPart(k); setCatPick(null); }}>{label}</button>
        ))}
      </div>

      {part === 'report' && (
        <>
          <Panel style={{ marginBottom: 14 }}>
            <PanelHead title="By Category" />
            {Object.keys(byCat).length === 0
              ? <EmptyMini>No assets yet.</EmptyMini>
              : Object.keys(byCat).map((c) => (
                <button key={c} type="button" className="assign-row asset-cat-row" aria-pressed={reportCat === c} title={`Show the ${c} assets in the report below`} onClick={() => openCategory(c)}><span>{c}</span><b>{byCat[c]}</b></button>
              ))}
          </Panel>
          {/* hrms-24 §6 — the filterable, exportable asset report. */}
          <AssetReport pick={catPick} onCategory={setReportCat} />
        </>
      )}

      {part === 'assets' && (
        <>
      {/* hrms-24 §1 / §9 — the date and department filter and the number cards:
          now, and what was assigned and returned inside the range, in this
          login's scope. No charts under them (founder 2026-12-14). */}
      <div className="asset-cards">
        <InsightsPanel module="assets" storageKey="tl_range_assets" exportModule={null} only={[]} onData={setCardData} onTile={openCard} openTile={card} refreshKey={stamp} />
      </div>

      <QaRow style={{ margin: '14px 0' }}>
        {isHR && <button className="btn btn-primary btn-sm" onClick={addAsset}>+ Add Asset</button>}
        {myAssetCount > 0 && <button className="btn btn-sm" onClick={() => { setFlash(''); setReporting(true); }}>Report a problem</button>}
        {reporting && <AssetComplaintModal onClose={() => setReporting(false)} onSaved={(m) => { setReporting(false); setFlash(m); load(); }} />}
        {/* The asset register: export all (company stock + holders in scope)
            / the assets one employee holds, and import with the compulsory
            sample (src/io/assets.js). Rights come from the server. */}
        <DataIoBar ioKey="assets" onImported={load} />
        {/* The asset REPAIR HISTORY (src/io/assetRepairs.js): one row per repair,
            matched to the asset by code / serial number, no duplicates on re-run. */}
        <DataIoBar ioKey="asset-repairs" importLabel="Import repair history" exportLabel="Export repair history" showEmployeePicker={false} onImported={load} />
        {assetModals}
      </QaRow>

      {repairFlash && <div className="asrep-flash" role="status">{repairFlash}</div>}
      {openRepair && repair.mode === 'send' && <SendRepairModal asset={openRepair} onClose={() => setRepair(null)} onSaved={repairSaved} />}
      {openRepair && repair.mode === 'back' && <BackRepairModal asset={openRepair} onClose={() => setRepair(null)} onSaved={repairSaved} />}
      {openRepair && repair.mode === 'log' && <AssetRepairsModal asset={openRepair} canEdit={isHR} onClose={() => { setRepair(null); load(); }} />}
      {openRepair && repair.mode === 'history' && <RepairHistoryModal asset={openRepair} canEdit={isHR} onClose={() => setRepair(null)} onChanged={(u) => repairSaved(u)} />}

      {/* Waiting for a decision: shown only when there is something. */}
      <AssetReplacements canEdit={isHR} onChanged={load} />
      {waiting.length > 0 && (
        <Panel style={{ marginBottom: 14 }}>
          <PanelHead title={`Asset requests waiting (${waiting.length})`} />
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Employee</th><th>Asset</th><th>Status</th><th /></tr></thead>
              <tbody>{requestRows(waiting)}</tbody>
            </table>
          </div>
        </Panel>
      )}

      <div ref={listTop} className="asset-jump" />
      {cardIds && (
        <div className="asset-card-open" role="status">
          <span>Showing the card <b>{cardTile.label}</b>{(card === 'assignedIn' || card === 'returnedIn') && cardData.period ? ` (${cardData.period.label})` : ''}: {pool.length} {pool.length === 1 ? 'asset' : 'assets'}</span>
          <button type="button" className="btn btn-sm" onClick={() => { setCard(null); setAf(EMPTY_ASSET_FILTERS); }}>Show all assets</button>
        </div>
      )}
      {assetBar()}

      <div style={{ marginTop: 10, fontWeight: 700 }}>
        {shownAssets.length !== pool.length ? `${shownAssets.length} of ${pool.length}` : cardIds ? pool.length : `All ${assets.length}`} assets
      </div>
      <FeatureTable
        heads={['Code', 'Asset', af.status === TRANSFER_TO ? 'Transferred to' : 'With', 'Seat / Department', 'Status', 'Warranty until', '']}
        empty={emptyAssets('No assets on file.')}
        rows={page.slice.map((a) => (
          <Fragment key={a.id}>
            <tr>
              <td><b>{a.assetCode}</b></td>
              <td>{a.name}<div className="small-muted">{[a.category, a.assetType].filter(Boolean).join(' · ') || '—'}</div></td>
              <td className="cell-muted">{a.assignedToName ? <>{a.assignedToName}<EmployeeStatusTag employee={a.assignedTo} />{a.assignedTo?.employeeCode ? <div className="small-muted">{a.assignedTo.employeeCode}</div> : null}{af.status === TRANSFER_TO && a.transfer ? <div className="small-muted">from <b>{a.transfer.from}</b>{a.transfer.fromCode ? ` (${a.transfer.fromCode})` : ''}{a.transfer.on ? ` · ${dayText(a.transfer.on)}` : ''}</div> : null}</> : 'In stock'}</td>
              <td className="cell-muted">{a.seatDepartment ? <><b>{a.location}</b><br /></> : null}{a.department || (a.seatDepartment ? '' : '—')}{a.assignedTo && a.seatDepartment && a.seatDepartment !== a.assignedTo.department ? <div className="small-muted">seat is {a.seatDepartment}</div> : null}</td>
              <td><span className={`status ${a.status === 'Available' ? 'active' : OUT_OF_USE.includes(a.status) ? 'rejected' : 'pending'}`}>{a.status}</span>{a.keptForSeat ? <div className="small-muted" title="It goes to the next person put in this seat">Kept for seat {a.keptForSeat}</div> : null}{card === 'assignedIn' && a.assignedAt ? <div className="small-muted">Assigned {dayText(a.assignedAt)}</div> : null}{card === 'returnedIn' && a.returnedAt ? <div className="small-muted">Returned {dayText(a.returnedAt)}</div> : null}</td>
              <td className="cell-muted">{a.warrantyUntil || '—'}</td>
              <td>
                <div className="asrep-row-actions">
                  {isHR && !OUT_OF_USE.includes(a.status) && <button className="btn btn-sm" onClick={() => assign(a)}>{a.assignedToId ? 'Transfer' : 'Assign'}</button>}
                  <button className="btn btn-sm" aria-expanded={openId === a.id} onClick={() => setOpenId(openId === a.id ? null : a.id)}>{openId === a.id ? 'Close' : 'Details'}</button>
                </div>
              </td>
            </tr>
            {openId === a.id && <tr><td colSpan={7}>{details(a)}</td></tr>}
          </Fragment>
        ))}
      />
      {shownAssets.length > 0 && pager}

      <Fold id="requests" title="All asset requests" hint={`${requests.length} in total, ${waiting.length} waiting`}>
        <PeopleFilterBar
          filters={rf} setFilters={setRf} search="Asset requested" people={hrView}
          departments={hrView ? requestOpts.departments : undefined} roles={hrView ? requestOpts.roles : undefined}
          statuses={statusOptions(requests, REQUEST_STATUSES)} shown={shownRequests.length} total={requests.length}
          dates="Requested on"
        />
        <FeatureTable
          heads={['Employee', 'Asset', 'Status', '']}
          empty={<ListEmpty lf={rfLike} noun="asset requests" />}
          rows={requestRows(shownRequests)}
        />
      </Fold>

      <Fold id="sim" title="SIM & connections (vendor)" hint="The company's numbers and the requests to the telecom vendor">
        <SimConnections canEdit={isHR || canEdit} />
      </Fold>
        </>
      )}
    </div>
  );
}
