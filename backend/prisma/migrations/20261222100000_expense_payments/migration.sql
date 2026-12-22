-- Payment date tracking (founder 2026-12-22): the transaction reference of a payment, and the part payments of a bill. Additive only.
ALTER TABLE "OfficeExpense" ADD COLUMN "paymentReference" TEXT;
CREATE TABLE "ExpensePayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expenseId" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "paidOn" TEXT NOT NULL,
    "mode" TEXT,
    "reference" TEXT,
    "byId" TEXT,
    "byName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ExpensePayment_expenseId_idx" ON "ExpensePayment"("expenseId");
