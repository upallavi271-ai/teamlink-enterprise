-- CreateTable
CREATE TABLE "SmartPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "receiverName" TEXT NOT NULL,
    "upiId" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "category" TEXT NOT NULL,
    "vendorId" TEXT,
    "vendorName" TEXT,
    "paymentDate" TEXT NOT NULL,
    "billNumber" TEXT,
    "vendorGstin" TEXT,
    "qrRaw" TEXT,
    "payerName" TEXT,
    "payerUserId" TEXT,
    "reimbursable" BOOLEAN NOT NULL DEFAULT false,
    "reimbursedOn" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "bankAccountLabel" TEXT,
    "approvedById" TEXT,
    "approvedByName" TEXT,
    "approvedAt" DATETIME,
    "rejectReason" TEXT,
    "provider" TEXT,
    "providerRef" TEXT,
    "providerStatus" TEXT,
    "providerCheckedAt" DATETIME,
    "sentAt" DATETIME,
    "txnRef" TEXT,
    "txnRefSource" TEXT,
    "verifiedById" TEXT,
    "verifiedByName" TEXT,
    "verifiedAt" DATETIME,
    "verifyMethod" TEXT,
    "verifyNote" TEXT,
    "bankTxnId" TEXT,
    "failReason" TEXT,
    "proofName" TEXT,
    "proofMime" TEXT,
    "proofSize" INTEGER,
    "proofFile" TEXT,
    "proofAt" DATETIME,
    "expenseId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayment_code_key" ON "SmartPayment"("code");

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayment_idempotencyKey_key" ON "SmartPayment"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayment_txnRef_key" ON "SmartPayment"("txnRef");

-- CreateIndex
CREATE INDEX "SmartPayment_status_idx" ON "SmartPayment"("status");

-- CreateIndex
CREATE INDEX "SmartPayment_method_createdAt_idx" ON "SmartPayment"("method", "createdAt");

-- CreateIndex
CREATE INDEX "SmartPayment_paymentDate_idx" ON "SmartPayment"("paymentDate");

