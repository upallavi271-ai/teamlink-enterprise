-- A BDE joins as "Business Development Executive" (founder 2026-12-05). BDE = the department, the designation or the login's
-- role says so. Only the default of the earlier migration ("HR-Recruiter"), "BDE" or an empty value is changed: anything HR
-- typed stays. The values before are kept in _JoiningDesignationBefore20261205BDE.
CREATE TABLE "_JoiningDesignationBefore20261205BDE" AS SELECT "id", "employeeCode", "department", "joiningDesignation" FROM "Employee";

UPDATE "Employee" SET "joiningDesignation" = 'Business Development Executive'
 WHERE lower(replace(trim(COALESCE("joiningDesignation", '')), ' ', '')) IN ('', 'hr-recruiter', 'bde')
   AND (lower(replace(trim(COALESCE("department", '')), ' ', '')) LIKE 'bde%'
     OR lower(replace(trim(COALESCE("department", '')), ' ', '')) IN ('businessdevelopment', 'businessdevelopmentexecutive')
     OR lower(replace(trim(COALESCE("designation", '')), ' ', '')) LIKE 'bde%'
     OR lower(replace(trim(COALESCE("designation", '')), ' ', '')) = 'businessdevelopmentexecutive'
     OR lower(replace(trim(COALESCE("joiningDesignation", '')), ' ', '')) = 'bde'
     OR EXISTS (SELECT 1 FROM "User" u WHERE u."id" = "Employee"."userId" AND (u."role" = 'BDE' OR u."atsRole" = 'BDE')));

-- made again when the server starts, with the BDE line (utils/joiningDesignationRule.js)
DROP TRIGGER IF EXISTS "Employee_joining_designation_first_department";
