// The highlighter marks of a Word file come through its PDF as pure-yellow boxes behind the words. The in-app viewers do not draw
// them (2026-12-11: "remove all this yellow highlight from all documents"). Pictures and every other colour are untouched.
export default function noHighlighter(ctx) {
  const yellow = () => String(ctx.fillStyle).toLowerCase() === '#ffff00';
  const fill = ctx.fill.bind(ctx);
  const fillRect = ctx.fillRect.bind(ctx);
  ctx.fill = (...args) => { if (!yellow()) fill(...args); };
  ctx.fillRect = (...args) => { if (!yellow()) fillRect(...args); };
  return ctx;
}
