-- Optional holidays that are one choice (founder 2026-12-22): a person takes one of each pair. Additive only.
ALTER TABLE "Holiday" ADD COLUMN "choiceGroup" TEXT;
-- The founder's two pairs for 2027: Ramzan or Telangana Formation Day, Bonalu or Bathukamma.
UPDATE "Holiday" SET "choiceGroup" = 'pair-2027-1' WHERE "type" = 'Optional' AND "date" IN ('2027-03-10', '2027-06-02');
UPDATE "Holiday" SET "choiceGroup" = 'pair-2027-2' WHERE "type" = 'Optional' AND "date" IN ('2027-08-02', '2027-10-07');
