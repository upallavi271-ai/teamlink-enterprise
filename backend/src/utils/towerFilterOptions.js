// What the Control Tower's filters offer (founder 2026-12-05): only departments, clients and people that requirements actually carry.
const prisma = require('../db');

const byLabel = (a, b) => a.label.localeCompare(b.label);

async function options() {
  const reqs = await prisma.requirement.findMany({ select: { department: true, clientId: true, recruiterId: true, tlId: true } });
  const count = (key) => reqs.reduce((m, r) => (r[key] ? m.set(r[key], (m.get(r[key]) || 0) + 1) : m), new Map());
  const [departments, clients, recruiters, tls] = [count('department'), count('clientId'), count('recruiterId'), count('tlId')];
  const [clientRows, users] = await Promise.all([
    prisma.client.findMany({ where: { id: { in: [...clients.keys()] } }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: [...new Set([...recruiters.keys(), ...tls.keys()])] } }, select: { id: true, name: true } }),
  ]);
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  const people = (m) => [...m].filter(([id]) => nameOf.has(id)).map(([value, n]) => ({ value, label: nameOf.get(value), count: n })).sort(byLabel);
  return {
    departments: [...departments].map(([value, n]) => ({ value, label: value, count: n })).sort(byLabel),
    clients: clientRows.map((c) => ({ value: c.id, label: c.name, count: clients.get(c.id) })).sort(byLabel),
    recruiters: people(recruiters),
    teamLeads: people(tls),
  };
}

module.exports = { options };
