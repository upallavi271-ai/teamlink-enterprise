# WhatsApp Flow "TeamLink Candidate Registration"

A candidate fills a WhatsApp Flow, and their details land in the existing ATS Candidates list. There is no new screen, table or menu. Built 7 Dec 2026.

## How it works

1. Meta posts the finished Flow to `/api/webhooks/whatsapp` as an `interactive` / `nfm_reply` message. The signature (X-Hub-Signature-256) is checked first, as for every WhatsApp call.
2. The chat shows "[Registration form submitted]". The Education chat bot does not answer it.
3. `backend/src/omniwa/candidateFlow.js` saves the answers through the same step as the WhatsApp details form (`omniwa/candidateForm.js saveForWhatsApp`). It uses the candidate of **that WhatsApp number**: the chat's candidate, else the one with that phone, else a new one with source **"WhatsApp Flow"**. It never matches by a typed email or mobile.
4. Every answer is also written in a candidate note, including those with no column: relocate, documents, referrer phone, anything else.
5. The resume is fetched from Meta at once (its link lives 5 minutes). It is checked (PDF / Word, 10 MB, sha256) and saved as the original resume. It is tried 3 times. If it still fails, the note says to ask for it in the chat.
6. Optional: a "Thank you, your details are saved" message from the same number.

The field mapping is in `backend/src/omniwa/candidateFlowFields.js`.

## The Flow (Meta side)

`docs/whatsapp-flow-candidate-registration.json` is the Flow JSON: 6 screens, version 6.0, no data endpoint.

1. Open WhatsApp Manager for the WhatsApp account that owns the sending number. A Flow belongs to one account and can only be sent from that account's numbers.
2. Go to Flows > Create Flow. Name it "TeamLink Candidate Registration", category Sign up, "Without endpoint".
3. Paste the JSON. The builder checks it. If it flags a limit (for example a label length), shorten that text. Do **not** rename a field `name`, and keep the `form` value `tl_candidate_reg_v1`.
4. Test it in the builder's Preview, then send it as a draft to your own phone.
5. Publish it when the test is good.

Sending it outside the 24-hour window needs a Meta-approved template with a FLOW button. Inside the window TeamLink can send it as an interactive message: `utils/whatsappCloud.js sendFlow()`.

## The founder's own Flow (8 Dec 2026)

The founder built their own Flow, "TeamLink Candidate Registration" (Meta Flow 1689283552788383, one screen `CANDIDATE_REGISTRATION`), and attached it to the template `edu7_data_2_nov_26` as a "View flow" button. It asks the same questions as the 5 Dec WhatsApp details form.

- TeamLink recognises it in two ways: by the Flow id carried in Green Start's `flow_token` (`gsft_<flowId>_<hex>`), or by its own questions when it is sent straight from Meta. Other Flows shaped the same way can be added with `--flows=`.
- Its choices arrive as codes (`BTECH`, `MONTHLY`, `30_DAYS`) and are turned back into the words the Flow shows. A code TeamLink does not know is written out in words.
- The answers are saved through the 5 Dec form's own `toCandidate` / `summary` (`omniwa/candidateFormFields.js`):
  - The WhatsApp number becomes the phone; a different typed contact number becomes the other number.
  - The two friends go into the note as references.
- It has no consent tick, so consent stays "Not recorded" and the note says so.
- Sending it from Green Start needs the Green Start fix in which Sync takes Meta's buttons. Without it, Green Start sends the template without the Flow part and Meta refuses it (#131009).

## The switch (nothing is saved until it is set)

Run on the server, from `backend/`:

```
node scripts/waflow-registration-switch.js                    # show
node scripts/waflow-registration-switch.js --numbers=<Meta phone_number_id>[,<id>]   # save answers from these numbers
node scripts/waflow-registration-switch.js --numbers=         # off again
node scripts/waflow-registration-switch.js --confirm=on|off   # the thank-you message (real people: founder's yes)
node scripts/waflow-registration-switch.js --update=replace|fill  # person already on file: newest answers win (default) | only empty fields
```

## Tests

```
cd backend
TEST_SOURCE_DB=<a sandbox database> node scripts/waflow-registration-test.js
```

The test uses a copy of the database, a fake Meta and made-up secrets. Nothing real is contacted.

## Still to decide

- Who should see Flow candidates. Today it is Admin / Super Admin, plus the staff member whose signed `flow_token` sent the Flow.
- Whether to add "WhatsApp" as its own source. Today "WhatsApp Flow" is shown under Social media.
- Salary: kept as typed ("40000 per month").
- Where staff press "send the registration form". `sendFlow()` exists; no button has been added yet.
