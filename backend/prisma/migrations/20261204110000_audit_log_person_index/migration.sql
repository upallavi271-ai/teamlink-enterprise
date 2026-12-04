-- WHY TEAMLINK STALLED (2026-12-04): 4.1 million of the 4.26 million AuditLog rows are machine lines with no person (the Job Portal's
-- "applicant already in ATS"). The due-date rules (utils/nextAction.js) ask for the rows a PERSON wrote - about 4,600 - again every time
-- anything changes, and the database had to walk all 4.2 million to find them (15 s on the live server, over and over).
-- This small index holds only the rows with a person, so the same question takes milliseconds.
-- ADDITIVE ONLY: one index; no row is changed. Undo: rollback.sql in this folder.
CREATE INDEX IF NOT EXISTS "AuditLog_person_entity_createdAt_idx" ON "AuditLog"("entity", "createdAt") WHERE "userId" IS NOT NULL;
