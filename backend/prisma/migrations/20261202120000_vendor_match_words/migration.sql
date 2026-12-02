-- Words / phrases that tie an expense to this vendor automatically (e.g. "laptop repair"). Optional.
ALTER TABLE "OfficeVendor" ADD COLUMN "matchWords" TEXT;
