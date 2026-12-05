-- The trainee / probation period is 3 months for everybody (founder 2026-12-05). The code default is 3 now; these two
-- statements change the numbers that were SAVED from a screen, which would otherwise still win over the default.
UPDATE "AppSetting" SET "value" = json_set("value", '$.months', 3, '$.leadMonths', 3)
 WHERE "key" = 'probation.settings' AND json_valid("value");

UPDATE "AppSetting" SET "value" = json_set("value", '$.template.traineeMonths', 3, '$.template.traineeMonthsLead', 3)
 WHERE "key" = 'offer-letter-mail' AND CASE WHEN json_valid("value") THEN json_type("value", '$.template') END = 'object';
