-- BDE letters read "Recruiter in the Business Development Executive Department" (founder 2026-12-12).
-- Only people still with the company. What those records said before is kept first, so it can be put back.
CREATE TABLE "_JoiningDesignationBefore20261212Bde" AS
SELECT "id", "employeeCode", "department", "joiningDesignation" FROM "Employee"
 WHERE (lower(replace(trim(COALESCE("department", '')), ' ', '')) LIKE 'bde%'
        OR lower(replace(trim(COALESCE("department", '')), ' ', '')) IN ('businessdevelopment', 'businessdevelopmentexecutive'))
   AND "joiningDesignation" = 'Business Development Executive'
   AND "employmentStatus" IN ('Active', 'Notice Period', 'Probation', 'On Probation');

UPDATE "Employee" SET "joiningDesignation" = 'Recruiter' WHERE "id" IN (SELECT "id" FROM "_JoiningDesignationBefore20261212Bde");

-- the server makes this trigger again when it starts, with the new name
DROP TRIGGER IF EXISTS "Employee_joining_designation_first_department";
