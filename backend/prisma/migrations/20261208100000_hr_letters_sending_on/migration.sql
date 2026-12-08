-- HR letters: sending is switched on (founder 2026-12-08, "HR letters sending on cheyyi"). Nothing is sent by this: a letter goes
-- only when HR presses Send on an employee's Documents > HR letters. It is mailed from the company's configured From address
-- (Admin > Integrations > Email) as "TeamLink HR", with replies going to the HR person who pressed Send (utils/hrLetters.js).
INSERT INTO "AppSetting" ("key", "value") VALUES ('hr-letters', '{"sendEnabled":true}')
ON CONFLICT ("key") DO UPDATE SET "value" = json_set(CASE WHEN json_valid("value") THEN "value" ELSE '{}' END, '$.sendEnabled', json('true'));
