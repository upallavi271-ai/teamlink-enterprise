-- ATTENDANCE REGULARIZATION POLICY (founder 2026-12-18): which request of the pay month this one is (1st, 2nd, 3rd ...).
-- It decides who must approve (1st-2nd the TL, 3rd TL and HR, 4th and later also the Super Admin), and it is written once,
-- when the request is made, so a request already waiting keeps its chain. Older requests have no number.
ALTER TABLE "AttendanceRegularization" ADD COLUMN "monthNo" INTEGER;
