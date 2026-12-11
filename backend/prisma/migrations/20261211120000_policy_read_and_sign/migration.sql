-- Read and sign (founder 2026-12-11): the full name typed as the signature when a document is accepted.
ALTER TABLE "Acknowledgment" ADD COLUMN "signedName" TEXT;
ALTER TABLE "Acknowledgment" ADD COLUMN "signedAt" DATETIME;
ALTER TABLE "PolicyAckVersion" ADD COLUMN "signedName" TEXT;

-- Founder 2026-12-11: documents show "Developer Team" as the uploader, not "Vasu (Admin)".
UPDATE "PolicyDocument" SET "uploadedBy" = 'Developer Team' WHERE "uploadedBy" = 'Vasu (Admin)';
