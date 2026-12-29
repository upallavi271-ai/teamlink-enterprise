// ---------------------------------------------------------------------------
// VERIFIED / NOT VERIFIED beside a number (founder 2026-12-29: on the employee profile in Employee Management, the mobile number, the emergency
// contact's number and the Aadhaar must say whether they are verified - for HR and the Super Admin too). Same look as the email tag.
// "Verified" here means what the employee did in My Profile: a one-time code sent to THAT number was typed back. Nothing else is claimed.
// ---------------------------------------------------------------------------
export default function VerifyTag({ ok, testId }) {
  return (
    <span
      className={`status ${ok ? 'approved' : 'priority-high'}`}
      style={{ marginLeft: 8 }}
      data-testid={testId}
      title={ok ? 'A one-time code was sent to this number and the employee typed it back.' : 'The employee has not confirmed this number with a one-time code yet. They do it in My Profile, beside the number.'}
    >
      {ok ? '✓ Verified' : 'Not verified'}
    </span>
  );
}
