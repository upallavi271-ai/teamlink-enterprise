-- Undo of migration.sql: removes only the index added there.
DROP INDEX IF EXISTS "AuditLog_person_entity_createdAt_idx";
