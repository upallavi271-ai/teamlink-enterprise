import './phonePreview.css';

// ---------------------------------------------------------------------------
// THE PHONE PREVIEW (founder 2026-12-08, like a WhatsApp template page's Live preview): the message inside a phone, in the look of the
// way it goes - a WhatsApp chat (green header, chat background, bubble with the time and ticks), an SMS thread, or an email.
// Used by ATS -> Schedule Messages -> + Schedule message and by the candidate profile's Messages tab (Compose).
//   channel  WhatsApp | SMS | Email      words    the filled message (empty = the `empty` line in grey)
//   subject  the email subject           time     the time shown on the bubble (e.g. 10:00)
// ---------------------------------------------------------------------------
export default function PhonePreview({ channel = 'WhatsApp', words = '', subject = '', time = '', empty = 'Your message shows here.', to = '', sender = 'TeamLink' }) {
  const ch = String(channel || 'WhatsApp').toLowerCase();
  const initial = String(sender || 'T').trim().charAt(0).toUpperCase() || 'T';
  return (
    <div className={`php-phone ${ch}`} data-testid="php-phone">
      <div className="php-notch" />
      <div className="php-screen">
        {ch === 'email' ? (
          <>
            <div className="php-top mail"><span className="php-back">‹</span><b>Inbox</b></div>
            <div className="php-mail">
              <div className="php-mail-subj">{subject || '(subject)'}</div>
              <div className="php-mail-from"><span className="php-av">{initial}</span><div><b>{sender}</b><small>{[to && `to ${to}`, time].filter(Boolean).join(' · ')}</small></div></div>
              <div className={`php-mail-body${words ? '' : ' php-empty'}`}>{words || empty}</div>
            </div>
          </>
        ) : (
          <>
            <div className={`php-top ${ch}`}>
              <span className="php-back">‹</span><span className="php-av">{initial}</span>
              <div><b>{sender}</b><small>{ch === 'whatsapp' ? 'Business account' : 'Text message'}</small></div>
            </div>
            <div className={`php-chat ${ch}`}>
              <div className="php-day">Today</div>
              <div className="php-msg">
                <span className={`php-text${words ? '' : ' php-empty'}`}>{words || empty}</span>
                {time && <span className="php-time">{`${time}${ch === 'whatsapp' ? ' ✓✓' : ''}`}</span>}
              </div>
            </div>
            <div className="php-input">
              <span>{ch === 'whatsapp' ? 'Message' : 'Text message'}</span>
              <span className="php-send" aria-hidden="true">➤</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
