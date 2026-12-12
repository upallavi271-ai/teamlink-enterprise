-- Medical and Manufacturing join as "Recruiter" (founder 2026-12-12). See backend/src/utils/joiningDesignationRule.js.
-- Only people still with the company. What those records said before is kept first, so it can be put back.
CREATE TABLE "_JoiningDesignationBefore20261212" AS
SELECT "id", "employeeCode", "department", "joiningDesignation" FROM "Employee"
 WHERE lower(replace(trim(COALESCE("department", '')), ' ', '')) IN ('medical', 'manufacturing')
   AND "joiningDesignation" = 'HR-Recruiter'
   AND "employmentStatus" IN ('Active', 'Notice Period', 'Probation', 'On Probation');

UPDATE "Employee" SET "joiningDesignation" = 'Recruiter' WHERE "id" IN (SELECT "id" FROM "_JoiningDesignationBefore20261212");

-- the server makes this trigger again when it starts, with the new names
DROP TRIGGER IF EXISTS "Employee_joining_designation_first_department";
