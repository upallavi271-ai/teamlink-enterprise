import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../api';
import Combo from '../Combo.jsx';
import { errorOf, when } from './aiCallingShared.js';

// Administration > Integrations > AI Calling : how much Claude is used (founder 2026-12-26).
//
// "How much does Claude use for AI calling and for the Omni-Channel agent, who used how much, which recruiter used it most, and is it too much: tell me and I will
// raise the limit a little above what it uses." Read-only. The numbers come from the AI call log (the tokens Claude itself reported for each answer); nothing here
// calls Anthropic. The limits themselves are set on the Claude card (Administration > Integrations > AI Assistant (Anthropic Claude) > Configure).
const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const usd = (v, unpriced) => (unpriced && !v ? 'no price' : `US$${Number(v || 0).toFixed(2)}${unpriced ? ' +' : ''}`);
const sec = (ms) => (ms == null ? '-' : `${(ms / 1000).toFixed(1)} s`);
const WRAP = { overflowX: 'auto' }; // the tables are wide: they scroll inside the box instead of running past it
const SHORT = { calling: 'AI calls', omni: 'Omni bot', ask: 'Assistant (Ask)', do: 'Agent (Do)', other: 'Other' };

function monthOptions() {
  const out = [];
  const now = new Date();
  for (let i = 0; i < 6; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push({ value: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`, label: `${d.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })}${i === 0 ? ' (this month)' : ''}` });
  }
  return out;
}

function Where({ f }) {
  const didNot = f.key === 'calling' ? f.failed : f.backup;
  return (
    <tr>
      <td><b>{f.label}</b>{f.key === 'calling' && f.phoneCalls > 0 && <div className="small-muted">{`${fmt(f.phoneCalls)} phone call${f.phoneCalls === 1 ? '' : 's'}`}</div>}{f.models.length > 0 && <div className="small-muted">{f.models.join(', ')}</div>}</td>
      <td>{fmt(f.calls)}</td>
      <td>{fmt(f.inTokens)}</td>
      <td>{fmt(f.outTokens)}</td>
      <td><b>{fmt(f.tokens)}</b></td>
      <td>{usd(f.estUsd, f.unpriced)}</td>
      <td>{f.p50Ms == null ? '-' : `${sec(f.p50Ms)} / ${sec(f.p90Ms)}`}</td>
      <td>{didNot ? <span className="red-text">{fmt(didNot)}</span> : '0'}{f.key === 'calling' && f.tooSlow > 0 && <div className="small-muted">{`${fmt(f.tooSlow)} too slow`}</div>}{f.key !== 'calling' && didNot > 0 && <div className="small-muted">backup AI answered</div>}</td>
      <td>{f.tokens ? fmt(f.projectedTokens) : '-'}</td>
      <td>{f.suggestedLimit ? <b>{fmt(f.suggestedLimit)}</b> : '-'}</td>
    </tr>
  );
}

export default function AiClaudeUse() {
  const [month, setMonth] = useState('');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const months = useMemo(monthOptions, []);

  const load = useCallback((m) => {
    setBusy(true); setErr('');
    api.get('/ai-calling/admin/claude-usage', { params: m ? { month: m } : {} })
      .then((r) => setData(r.data))
      .catch((e) => setErr(errorOf(e, 'Could not load the Claude usage.')))
      .finally(() => setBusy(false));
  }, []);
  useEffect(() => { load(month); }, [load, month]);

  const st = data && data.status;
  const callFeature = data && data.features.find((f) => f.key === 'calling');
  let brain = null;
  if (data) {
    if (data.brainOff) brain = { cls: 'pending', text: 'The AI brain of phone calls is switched off on this server (AI_CALL_BRAIN=off). Calls use the fixed script.' };
    else if (st && st.ready) brain = { cls: 'active', text: `AI phone calls think with Claude (${st.model || 'claude-haiku-5-5'}). Where Claude cannot answer, the call goes on with the fixed script${data.openaiBackup ? ' and OpenAI answers instead' : ''}.` };
    else brain = { cls: 'pending', text: `Claude is not answering AI calls${st && st.why ? `: ${st.why}` : ''}. ${data.openaiBackup ? 'OpenAI (the saved key) answers instead.' : 'Calls use the fixed script.'}` };
  }

  return (
    <div className="panel panel-pad" data-testid="ai-claude-use">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 style={{ fontSize: 14, margin: 0 }}>Claude use: AI calls, Omni-Channel bot, Assistant and Agent</h3>
        {brain && <span className={`status ${brain.cls}`}>{brain.cls === 'active' ? 'Claude on calls' : 'Claude not on calls'}</span>}
        <span style={{ marginLeft: 'auto', minWidth: 210 }}>
          <Combo value={month || months[0].value} onChange={(e) => setMonth(e.target.value === months[0].value ? '' : e.target.value)}>
            {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Combo>
        </span>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => load(month)}>{busy ? 'Loading…' : 'Refresh'}</button>
      </div>
      <div className="small-muted" style={{ margin: '4px 0 10px' }}>
        Counted from the tokens Claude itself reported for each answer (input + output). The cost in US$ is an estimate from Anthropic&apos;s published prices; the exact credit balance is only in the Claude Console.
        The limits are set in Administration &gt; Integrations &gt; AI Assistant (Anthropic Claude) &gt; Configure (0 = no limit).
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
      {!data && !err && <div className="small-muted">Loading…</div>}
      {data && (
        <>
          {brain && <div className={`notice${brain.cls === 'active' ? '' : ' amber'}`} style={{ marginBottom: 10, display: 'block' }}>{brain.text}
            {callFeature && callFeature.lastFailure && callFeature.failed > 0 && <div className="small-muted">{`Last time the call brain gave no answer (${when(callFeature.lastFailure.at)}): ${callFeature.lastFailure.why}`}</div>}
          </div>}

          <h4 style={{ margin: '10px 0 4px', fontSize: 13 }}>{`${data.period.label}: ${fmt(data.total.tokens)} tokens · ${usd(data.total.estUsd, data.total.unpriced)}`}</h4>
          {data.projectionNote && <div className="small-muted" style={{ marginBottom: 4 }}>{data.projectionNote}</div>}

          {data.limits && (
            <div className="table-wrap" style={{ ...WRAP, marginBottom: 10 }}>
              <table className="table">
                <thead><tr><th>Monthly token limit</th><th>Set now</th><th>Used so far</th><th>Used</th><th>Expected by month end</th><th>{`Limit to set (expected + ${data.headroomPercent}%)`}</th></tr></thead>
                <tbody>
                  {[['All Claude use', data.limits.total, data.total], ['Omni-Channel bot', data.limits.omni, data.features.find((f) => f.key === 'omni')], ['AI phone calls', data.limits.calling, callFeature]].map(([label, l, f]) => (
                    <tr key={label}>
                      <td><b>{label}</b></td>
                      <td>{l.limit ? fmt(l.limit) : 'no limit'}</td>
                      <td>{fmt(l.used)}</td>
                      <td>{l.pct == null ? '-' : <span className={l.pct >= 100 ? 'red-text' : ''}>{`${l.pct}%`}</span>}</td>
                      <td>{f && f.tokens ? fmt(f.projectedTokens) : '-'}</td>
                      <td>{f && f.suggestedLimit ? <b>{fmt(f.suggestedLimit)}</b> : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h4 style={{ margin: '10px 0 4px', fontSize: 13 }}>Where Claude is used</h4>
          <div className="table-wrap" style={WRAP}>
            <table className="table">
              <thead><tr><th>Where</th><th>Answers</th><th>In</th><th>Out</th><th>Total tokens</th><th>Cost (est.)</th><th>Speed (typical / slowest 10%)</th><th>Claude did not answer</th><th>Month end (expected)</th><th>Limit to set</th></tr></thead>
              <tbody>{data.features.filter((f) => f.key !== 'other' || f.calls > 0).map((f) => <Where key={f.key} f={f} />)}</tbody>
            </table>
          </div>

          <h4 style={{ margin: '12px 0 4px', fontSize: 13 }}>Who used Claude (most tokens first)</h4>
          {data.people.length === 0 ? <div className="small-muted">Nothing has been logged in this month yet.</div> : (
            <div className="table-wrap" style={WRAP}>
              <table className="table">
                <thead><tr><th>Person</th><th>Role</th><th>AI calls</th><th>Omni bot chats</th><th>Assistant</th><th>Agent</th><th>Total tokens</th><th>Share</th><th>Estimated cost</th><th>Last used</th></tr></thead>
                <tbody>
                  {data.people.map((p) => {
                    const cell = (k) => (p.features[k] ? `${fmt(p.features[k].tokens)} (${fmt(p.features[k].calls)})` : '-');
                    return (
                      <tr key={p.userId || p.userName}>
                        <td><b>{p.userName}</b></td>
                        <td className="small-muted">{p.role || '-'}</td>
                        <td>{p.features.calling ? `${fmt(p.features.calling.tokens)} (${fmt(p.phoneCalls)} call${p.phoneCalls === 1 ? '' : 's'})` : '-'}</td>
                        <td>{cell('omni')}</td>
                        <td>{cell('ask')}</td>
                        <td>{cell('do')}</td>
                        <td><b>{fmt(p.tokens)}</b></td>
                        <td>{`${p.sharePct}%`}</td>
                        <td>{usd(p.estUsd, p.unpriced)}</td>
                        <td className="small-muted">{p.lastAt ? when(p.lastAt) : '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="small-muted" style={{ marginTop: 4 }}>
            In brackets: Claude answers. AI calls are under the person who started the call (calls started by the system alone show as &quot;Automatic call&quot;). The Omni-Channel bot talks to candidates, so its chats are shown under the recruiter who owns the chat
            or whose campaign started it; chats from people who wrote in on their own are under &quot;Omni-Channel bot&quot;.
          </div>

          <h4 style={{ margin: '12px 0 4px', fontSize: 13 }}>Day by day</h4>
          {data.days.length === 0 ? <div className="small-muted">No days yet.</div> : (
            <div className="table-wrap" style={WRAP}>
              <table className="table">
                <thead><tr><th>Day</th>{['calling', 'omni', 'ask', 'do'].map((k) => <th key={k}>{`${SHORT[k]} tokens`}</th>)}<th>Total tokens</th><th>Estimated cost</th></tr></thead>
                <tbody>
                  {data.days.slice(0, 31).map((d) => (
                    <tr key={d.day}>
                      <td>{d.day}</td>
                      {['calling', 'omni', 'ask', 'do'].map((k) => <td key={k}>{d.byFeature[k] ? fmt(d.byFeature[k]) : '-'}</td>)}
                      <td><b>{fmt(d.tokens)}</b></td>
                      <td>{usd(d.estUsd, d.unpriced)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="small-muted" style={{ marginTop: 6 }}>
            An AI call answer that was cut off because it was too slow is logged without tokens (Anthropic does not report them), so those few are not counted. Months run from the 1st at 00:00 UTC, the same as the limits. Days are Indian days.
          </div>
        </>
      )}
    </div>
  );
}
