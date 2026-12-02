-- Employee: a PERMANENT address next to the current one, and the exact proof of which mobile number was verified.
-- Additive only: nothing existing is changed or copied. The old address columns stay the CURRENT address.
ALTER TABLE "Employee" ADD COLUMN "permAddressLine1" TEXT;
ALTER TABLE "Employee" ADD COLUMN "permAddressLine2" TEXT;
ALTER TABLE "Employee" ADD COLUMN "permCity" TEXT;
ALTER TABLE "Employee" ADD COLUMN "permDistrict" TEXT;
ALTER TABLE "Employee" ADD COLUMN "permState" TEXT;
ALTER TABLE "Employee" ADD COLUMN "permCountry" TEXT;
ALTER TABLE "Employee" ADD COLUMN "permPostalCode" TEXT;
ALTER TABLE "Employee" ADD COLUMN "mobileVerifiedHash" TEXT;
