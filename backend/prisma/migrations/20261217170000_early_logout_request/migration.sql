-- EARLY LOGOUT REQUESTS (founder 2026-12-17) share the LatePermission table, kind 'EarlyOut'.
-- A person can have one live late coming request AND one live early logout request for the same day.
DROP INDEX IF EXISTS "LatePermission_one_per_day";
CREATE UNIQUE INDEX "LatePermission_one_per_day" ON "LatePermission"("employeeId", "date", ("kind" = 'EarlyOut')) WHERE "status" <> 'Cancelled';
