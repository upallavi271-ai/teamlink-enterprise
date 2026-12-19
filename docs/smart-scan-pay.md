# Smart Scan & Pay — implementation plan (Accounts)

Where it lives: Accounts → **Smart Scan & Pay** (`/accounts/smart-pay`), API `/api/smart-pay`.
Access: the same rights as Office & Expenses (Super Admin, Admin, Accountant). View = see; edit = scan / record / upload;
approve (Super Admin, Admin, or an Accountant holding Office & Expenses → approve) = approve company payments and verify.

## What was found in the existing Accounts module (reused, not redesigned)
- Expenses = `OfficeExpense` (`routes/office.js`). Created with the Expense ID counter (`createWithCode`), category rules
  (`resolveCategory`), vendor master (`utils/vendorMaster.attachVendor`). "Paid by a person from their own pocket, office sends it
  back" already exists: `paidByPerson` + `personSettledOn` — that IS the employee reimbursement, so Smart Pay uses it.
- Bank = `BankTransaction` (debit lines have `reference`, `description`); statement lines are the evidence a UPI payment really left the bank.
- Audit = `logAudit`. Uploads = `utils/attachments` (PDF / PNG / JPEG / WebP, 5 MB, random names). Exports = `utils/tabularExport` (Excel, CSV, PDF).
- Permissions = the role matrix (`requirePerm('accounts','accounts','Office & Expenses', …)`); no new matrix feature, so no role is changed.

## How it works
1. **Scan** (camera or QR image) → the QR is parsed in the browser (`upi://pay?pa=&pn=&am=&tn=&cu=`), validated (UPI ID shape, amount, INR only), and sent to the server, which validates it again.
2. **Confirm screen** (before any app opens / any payment starts): Receiver name, UPI ID, Amount, Description, Expense category, Payment method, Payment date, Vendor (optional), Paid-by employee (personal UPI).
3. **Personal UPI** — status `Awaiting payment` → the UPI link opens GPay / PhonePe / BHIM; the employee pays outside TeamLink (TeamLink never sees a PIN) → comes back, enters the 12-digit UPI reference (UTR) and uploads the screenshot → `Awaiting verification` → an approver (not the person who recorded it) verifies: either the UTR is found on an imported bank statement debit of the same amount (automatic evidence), or the approver confirms they checked the proof (a note is required). Only then `Verified`: an `OfficeExpense` (Paid, mode UPI, paid by the employee, "to be sent back") is created and shown as **Employee-paid · reimbursable**. "Mark reimbursed" sets the settled date.
4. **Company bank** — only through an authorised provider. `Pending approval` → approver (different person) approves → `Sent to bank` → TeamLink asks the provider for the real status; only a provider "success" with a bank reference makes it `Verified`, creates the expense (Paid, Bank Transfer, company-paid) and stores the reference. A failure from the provider is `Failed` with the provider's reason. **Provider is `off` until configured** — the screen shows what is missing and the API refuses to create company payments (409). No fake gateway exists in the code.
5. **Never successful without verification**: the only code path to `Verified` is the verify endpoint (personal) or a provider status read (company). Failed / rejected / cancelled payments create nothing in Expenses.
6. **Duplicates**: every confirm screen carries a one-time key (idempotency); a second click or a retry returns the same record. The same UTR cannot be used on two payments. Same UPI ID + amount within 10 minutes is refused unless the person confirms "pay again".
7. **Audit**: every step (scan recorded, approved, rejected, sent, verified, failed, proof uploaded, reimbursed, exported) goes through `logAudit`.
8. **History / reports**: filters (dates, method, receiver, status), Excel / CSV / PDF export; sections Pending, Failed, Receipts.

## What is needed before LIVE company-bank payments (cannot be done by code)
1. Choose the provider: a bank's corporate API (ICICI CIB / HDFC / Axis / Kotak "Payments API") **or** a payout gateway (RazorpayX, Cashfree Payouts, PayU, etc.). One must be picked by the founder; the adapter for that provider is then written against `backend/src/utils/smartPayProvider.js`.
2. A **current account with API banking enabled**, signed by the authorised signatory; the provider's KYC / business approval; the company bank's own approval for "payments over API" (some banks need a static IP whitelist — our VPS IP).
3. Credentials from the provider (put on the server as environment variables, never in the repo or screen): `SMART_PAY_PROVIDER` (name), `SMART_PAY_KEY_ID`, `SMART_PAY_KEY_SECRET`, `SMART_PAY_ACCOUNT_LABEL` (e.g. "HDFC ••••1234" — masked text only), `SMART_PAY_WEBHOOK_SECRET` (if the provider pushes status).
4. A **funded payout / virtual account** at the provider, and daily limits agreed with the bank.
5. Internal approval policy: who may approve (today: Super Admin / Admin / Accountant with approve — never the person who created the request); the amount limit above which only Super Admin may approve (not enforced until the founder sets a number).
6. Real UPI collect to a **personal** UPI ID is not a bank-API payment — UPI apps cannot be told by TeamLink whether it succeeded, which is exactly why the verify step exists.

## What cannot be tested here
Real camera on a phone (the scan code is tested with real QR images, not a live lens), opening GPay / PhonePe on Android / iOS, and any live bank or provider call. These need a phone and real credentials.
