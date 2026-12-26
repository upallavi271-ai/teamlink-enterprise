import { Link } from 'react-router-dom';

// THE CLIENT APP'S PRIVACY POLICY (2026-12-08), public, no login: /privacy/social-posts. Google Play needs a privacy policy for the
// "TeamLink Social Posts" app, both on the store listing and inside the app (client menu "Privacy", nav.js). It says only what the client
// pages really keep and share (portal posts, Ask for a post, brand kit, social connections, enquiries, reports, My plan, phone alerts).
// The wording waits for the company's approval; change UPDATED when the text changes.
const UPDATED = '8 December 2026';
const CONTACT = 'info@tmlink.in';

const S = {
  page: { maxWidth: 720, margin: '0 auto', padding: '24px 18px 48px', color: '#334155', lineHeight: 1.6, fontSize: 15 },
  h1: { fontSize: 24, color: '#0f172a', margin: '8px 0 4px' },
  h2: { fontSize: 17, color: '#0f172a', margin: '22px 0 6px' },
  meta: { color: '#64748b', fontSize: 13 },
  ul: { paddingLeft: 20, margin: '6px 0' },
};

export default function ClientPrivacy() {
  return (
    <main style={S.page}>
      <Link to="/client-home" style={{ color: '#0a74bd', fontSize: 14 }}>‹ Back</Link>
      <h1 style={S.h1}>TeamLink Social Posts: privacy policy</h1>
      <div style={S.meta}>Last updated: {UPDATED}</div>

      <h2 style={S.h2}>Who we are</h2>
      <p>TeamLink Consultants OPC Pvt. Ltd., Hyderabad, Telangana, India (“TeamLink”, “we”). This policy covers the TeamLink Social Posts app and the
        client pages of teamlink.teamlinks.in, where our clients see, approve and ask for their social media posts.</p>

      <h2 style={S.h2}>What we keep</h2>
      <ul style={S.ul}>
        <li><b>Your login:</b> your name and email address. Your password is stored only as a secure hash.</li>
        <li><b>Your company:</b> its name, and the logo and colours you add in the brand kit.</li>
        <li><b>Your posts:</b> the posts we make for you, your approvals, comments and reasons, and the requests you send with “Ask for a post”.</li>
        <li><b>Connected accounts:</b> when you connect Facebook, Instagram or LinkedIn, a key from that service, stored encrypted, so we can post for you.
          We never get your password for those services.</li>
        <li><b>Enquiries:</b> the enquiries that reach you through your forms and pages (the names, phone numbers and messages of the people who wrote to you).</li>
        <li><b>Reports:</b> figures on how your posts did.</li>
        <li><b>Plan and payments:</b> your plan, its dates, the amounts and the GSTIN you give. Payments are made through Razorpay; we never see or keep your
          card or bank details.</li>
        <li><b>Your device:</b> if you turn on alerts, the code your phone gives us to send them; and sign-in times and network addresses, for security.</li>
      </ul>

      <h2 style={S.h2}>Why we use it</h2>
      <p>Only to give you the service you asked for: to make and publish your posts, show them to you for approval, send you alerts and messages about
        them, share your reports, take payments and send GST invoices, keep your account safe, and follow the law.</p>

      <h2 style={S.h2}>Who we share it with</h2>
      <ul style={S.ul}>
        <li>Facebook, Instagram and LinkedIn, when we publish for you.</li>
        <li>Razorpay, for payments.</li>
        <li>Email and WhatsApp services, to send you messages about your posts and plan.</li>
        <li>AI tools that help write captions and make pictures. Some run on our own server; others are outside providers (such as Google). We send
          them your post requests and brand kit, never your password or payment details.</li>
        <li>Our hosting and storage providers.</li>
        <li>Government bodies, when the law requires it.</li>
      </ul>
      <p>We do not sell your data and do not use it for advertising.</p>

      <h2 style={S.h2}>How long we keep it</h2>
      <p>While your login or plan is active. When you ask us to delete it, we delete it, except records the law needs us to keep (such as tax records
        of payments).</p>

      <h2 style={S.h2}>Your rights</h2>
      <p>Under India’s Digital Personal Data Protection Act, 2023 you can ask to see, correct or delete your data, withdraw your consent, name
        someone to act for you, and raise a complaint with us. If we do not resolve it, you may complain to the Data Protection Board of India.</p>

      <h2 style={S.h2} id="delete">Deleting your login and data</h2>
      <p>In the app: open the menu and tap <b>Delete my account</b>. Or write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a> from your login’s email address, or ask your TeamLink contact. We will tell you when it is done.</p>

      <h2 style={S.h2}>Keeping it safe</h2>
      <p>Everything travels over encrypted connections (HTTPS), passwords are hashed, social media keys are encrypted, and only TeamLink staff can open
        your account’s data.</p>

      <h2 style={S.h2}>Children</h2>
      <p>The app is for businesses and is not meant for anyone under 18.</p>

      <h2 style={S.h2}>Changes</h2>
      <p>When this policy changes we update this page and the date at the top.</p>

      <h2 style={S.h2}>Contact</h2>
      <p>TeamLink Consultants OPC Pvt. Ltd., Hyderabad, Telangana, India. Email: <a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
    </main>
  );
}
