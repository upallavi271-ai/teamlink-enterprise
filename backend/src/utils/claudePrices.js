// ---------------------------------------------------------------------------
// WHAT CLAUDE COSTS, for the AI governance screen (Administration > ATS settings > AI governance > AI calls).
// US dollars per million tokens (input, output), from Anthropic's published pricing page, read 2026-12-19 (prompts under 100,000 tokens;
// no batch, no fast mode, no cache - this app uses none of them). It is only an ESTIMATE for the screen: the real balance and the real bill
// are in the Claude Console (Billing / Usage), and Anthropic gives the app no way to read them. A model whose id is not recognised here is
// counted in tokens but costs nothing in the estimate (and the screen says so). Update this list when Anthropic changes its prices.
// ---------------------------------------------------------------------------
const PRICES = [
  // the longer id first: "opus-5-5" must be tried before "opus-5"
  { re: /opus-5-5/i, name: 'Claude Opus 5.5', input: 4, output: 20 },
  { re: /opus-5/i, name: 'Claude Opus 5', input: 5, output: 25 },
  { re: /sonnet-5/i, name: 'Claude Sonnet 5 / 5.5', input: 2, output: 10 },
  { re: /haiku-5/i, name: 'Claude Haiku 5.5', input: 0.1, output: 0.5 },
  { re: /fable-5-2/i, name: 'Claude Fable 5.2', input: 8, output: 40 },
  { re: /fable-5/i, name: 'Claude Fable 5 / 5.1', input: 10, output: 50 },
];

const priceOf = (model) => PRICES.find((p) => p.re.test(String(model || ''))) || null;

// -> US$ for one model's token counts, or null when the model is not in the list
function costUsd(model, inTokens, outTokens) {
  const p = priceOf(model);
  if (!p) return null;
  return ((Number(inTokens) || 0) / 1e6) * p.input + ((Number(outTokens) || 0) / 1e6) * p.output;
}

module.exports = { PRICES, priceOf, costUsd };
