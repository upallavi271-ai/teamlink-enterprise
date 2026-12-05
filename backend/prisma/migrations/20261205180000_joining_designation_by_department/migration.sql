-- Joining Designation by department (founder 2026-12-05): R&D = Prompt Engineer, everyone else = HR-Recruiter, IT left as it is.
-- Administration and records with no department are also left as they are. See backend/src/utils/joiningDesignationRule.js.
-- What every record said before is kept first, so it can be put back.
CREATE TABLE "_JoiningDesignationBefore20261205" AS SELECT "id", "employeeCode", "department", "joiningDesignation" FROM "Employee";

UPDATE "Employee" SET "joiningDesignation" = 'Prompt Engineer'
 WHERE lower(replace(trim(COALESCE("department", '')), ' ', '')) IN ('r&d', 'research&development', 'researchanddevelopment');

UPDATE "Employee" SET "joiningDesignation" = 'HR-Recruiter'
 WHERE lower(replace(trim(COALESCE("department", '')), ' ', ''))
   NOT IN ('', 'it', 'informationtechnology', 'administration', 'r&d', 'research&development', 'researchanddevelopment');
