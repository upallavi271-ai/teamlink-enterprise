// THE CLIENT APP'S LOADING LOOK (2026-12-08): grey cards in the shape of the page while it opens, as phone apps do, instead of a line of text.
// The words are still read out to a screen reader. Used by the "Social posts" client pages: Home, My posts, Enquiries, Reports, My plan, My social accounts.
export default function ClientLoading({ label = 'Loading', home = false }) {
  return (
    <div className={`cpx${home ? ' cpx-home' : ''}`} role="status" aria-live="polite">
      <span className="cpx-sr">{label}</span>
      <div className="cpx-skel" aria-hidden="true">
        <span className="sk sk-h" />
        <span className="sk sk-line" />
        {home ? <span className="sk-row">{[0, 1, 2, 3, 4].map((i) => <span key={i} className="sk sk-tile" />)}</span> : null}
        <span className="sk sk-card" />
        <span className="sk sk-card" />
      </div>
    </div>
  );
}
