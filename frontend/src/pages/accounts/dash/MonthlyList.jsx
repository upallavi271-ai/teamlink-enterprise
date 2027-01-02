// Every monthly payment: its day, the amount for the coming month, add and remove (founder 2027-01-02). Server: routes/monthlyPayments.js.
import { useState } from 'react';
import api from '../../../api';

const dmy = (d) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;

export default function MonthlyList({ items, amountBox, send }) {
  const [name, setName] = useState('');
  const [day, setDay] = useState('');
  const add = async (e) => { e.preventDefault(); if (await send(() => api.post('/monthly-payments', { name, day: Number(day) }))) { setName(''); setDay(''); } };
  return (
    <div style={{ marginTop: 6 }} data-testid="monthly-payments">
      {items.map((x) => (
        <div key={x.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '4px 0', borderTop: '1px solid var(--line, #e5e7eb)' }}>
          <span style={{ width: 90 }}>Every {x.day}</span>
          <span style={{ flex: '1 1 160px' }}>{x.name}</span>
          <span>next {x.next ? dmy(x.next.date) : '—'}</span>
          {x.next && amountBox(x.next)}
          <button type="button" className="btn btn-sm" onClick={() => { if (window.confirm(`Remove "${x.name}" from the monthly payments?`)) send(() => api.delete(`/monthly-payments/${x.id}`)); }}>Remove</button>
        </div>
      ))}
      <form onSubmit={add} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="New monthly payment" aria-label="New monthly payment" />
        <input type="number" min="1" max="31" value={day} onChange={(e) => setDay(e.target.value)} placeholder="Day" aria-label="Day of the month" style={{ width: 70 }} />
        <button type="submit" className="btn btn-sm">Add</button>
      </form>
    </div>
  );
}
