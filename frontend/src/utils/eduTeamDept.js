// EDUCATION TEAM A / TEAM B INSIDE THE DEPARTMENT DROPDOWN (founder 2026-12-04: "separate education em avasaram ledhu. departments drop
// down lo pettinappudu, team a team b ahh ani kanpinchali"): the Department list shows "Education · Team A" and "Education · Team B"
// under Education. The page still sends two plain filters - department=Education and eduTeam=A / B - so the server rule is one
// (EDU-1..5 Team A, EDU-6..10 Team B, by the profile's seat).
const csv = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
const isEdu = (v) => /^education$/i.test(String(v || ''));
const TEAMS = ['A', 'B'];

// the department options with the two team lines after Education (only when the rows hold Education work)
// counts: { A: n, B: n } when the page counts the same rows as its other options (else no number is shown)
export function deptOptionsWithTeams(options, { show = true, counts = null } = {}) {
  const out = [];
  (options || []).forEach((o) => {
    out.push(o);
    if (show && isEdu(o.value)) {
      TEAMS.forEach((t) => out.push({
        value: `${o.value}:${t}`, label: `Education · Team ${t} (EDU-${t === 'A' ? '1 to 5' : '6 to 10'})`, ...(counts && counts[t] != null ? { count: counts[t] } : {}),
      }));
    }
  });
  return out;
}

// what the dropdown shows ticked: Education with a team picked reads as that team's line
export function joinDeptValue(department, eduTeam) {
  const list = csv(department);
  const teams = csv(eduTeam).filter((t) => TEAMS.includes(t));
  if (!teams.length) return list.join(',');
  const edu = list.find(isEdu);
  if (!edu) return list.join(',');
  return [...list.filter((d) => !isEdu(d)), ...teams.map((t) => `${edu}:${t}`)].join(',');
}

// the dropdown's new ticks -> { department, eduTeam } (prev = the dropdown value before this change)
export function splitDeptValue(next, prev) {
  const items = csv(next);
  const before = csv(prev);
  let plain = items.filter((x) => !x.includes(':'));
  let teams = items.filter((x) => x.includes(':'));
  if (teams.length && plain.some(isEdu)) {
    // Education ticked as a whole just now -> both teams; a team ticked just now -> that team only
    if (before.some(isEdu)) plain = plain.filter((d) => !isEdu(d));
    else teams = [];
  }
  const letters = [...new Set(teams.map((x) => x.slice(-1)).filter((t) => TEAMS.includes(t)))];
  if (letters.length && !plain.some(isEdu)) plain.push(teams[0].split(':')[0] || 'Education');
  return { department: plain.join(','), eduTeam: letters.length === TEAMS.length ? '' : letters.join(',') };
}
