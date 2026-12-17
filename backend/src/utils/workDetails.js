// ---------------------------------------------------------------------------
// WHAT A LIST SAYS ABOUT A PERSON (2026-12-17).
// The attendance and leave lists load the whole Employee record for their own scope checks, and it also went out to the screen:
// bank account, PAN, date of birth, phone and address, to anyone who could see the row (a Team Lead saw the team's). Only these
// work fields leave the server with a list row. Add a field here when a screen needs it - never a private one.
// ---------------------------------------------------------------------------
const WORK_FIELDS = ['id', 'userId', 'employeeCode', 'name', 'department', 'team', 'stl', 'tl', 'designation', 'location', 'branch', 'shift', 'dateOfJoining', 'employmentStatus', 'employeeType', 'reportingManagerId'];

const workDetails = (employee) => (employee ? Object.fromEntries(WORK_FIELDS.filter((k) => employee[k] !== undefined).map((k) => [k, employee[k]])) : employee);
// For a row that carries `employee`; a row without one is returned as it is.
const withWorkDetails = (row) => (row && row.employee ? { ...row, employee: workDetails(row.employee) } : row);

module.exports = { WORK_FIELDS, workDetails, withWorkDetails };
