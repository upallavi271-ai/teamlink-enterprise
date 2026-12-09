import { Panel, BarList, fmtNum } from '../../atskit/AtsKit.jsx';

// THE COMPLETE ATS PICTURE (founder 2026-12-09, utils/atsHome.js pictureWidget): one card per part - candidates, experience,
// requirements & positions, clients, rejections by reason / by who decided, qualification, specialization, designation, locations.
// Every number and bar opens its list; each card can be hidden or moved with Customise like the other cards.
export function PictureCounts({ g, onDrill }) {
  return (
    <div className="av4-pic-counts">
      {g.cards.map((x) => (
        <button
          key={x.key}
          type="button"
          className={`av4-pic-n${x.tone ? ` is-${x.tone}` : ''}${x.value ? '' : ' is-zero'}`}
          onClick={x.value && x.drill ? () => onDrill(x.drill) : undefined}
          disabled={!x.value || !x.drill}
          title={x.value ? 'Open the list' : ''}
        >
          <b>{fmtNum(x.value)}</b>
          <span>{x.label}</span>
        </button>
      ))}
    </div>
  );
}

export function PictureGroup({ g, onDrill }) {
  const action = g.more && g.more.drill ? { label: g.more.label, onClick: () => onDrill(g.more.drill) } : undefined;
  return (
    <Panel title={g.title} sub={g.sub} action={action} className="av4-pic">
      {g.cards
        ? <PictureCounts g={g} onDrill={onDrill} />
        : <BarList rows={(g.bars || []).map((r) => ({ ...r, onClick: r.drill ? () => onDrill(r.drill) : undefined }))} showShare={g.showShare !== false} empty="Nothing recorded" />}
    </Panel>
  );
}
