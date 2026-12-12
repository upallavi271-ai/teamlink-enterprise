// Long replies go out as points, not paragraphs (founder 2026-12-12: "paragraphs lagaa kakunda bullet points lagaa, candidate kii ardham avuthundhi").
// Only the shape changes: every word stays. Questions, numbered job lists, links, short lines and short replies are left as they are.
const MAX = 700; // guard.js cuts a longer message; points are not worth losing the question at the end
const ITEM = /^\s*(\d{1,2}[.)]|[•\-*])\s|^\s*https?:\/\//;
// a sentence ends at . ! ? ; before a new one - not after Dr. / Mr. / Rs. / an initial
const SPLIT = /(?<=[.!?;])(?<!\b(?:Dr|Mr|Mrs|Ms|Sr|St|No|Rs|e\.g|i\.e)\.)(?<![\s(][A-Z]\.)\s+(?=["']?[A-Z0-9ఀ-౿])|(?<=;)\s+/;

function points(text) {
  const src = String(text || '');
  if (src.length <= 160) return src;
  const out = [];
  let changed = false;
  for (const line of src.split('\n')) {
    const parts = ITEM.test(line) ? [line] : line.split(SPLIT).map((p) => p.trim()).filter(Boolean);
    const asks = (p) => p.includes('?'); // also "Another role? (Guest Faculty, IT, Other)"
    const said = parts.filter((p) => !asks(p));
    if (parts.length < 2 && line.length <= 110) { out.push(line); continue; }
    if (ITEM.test(line) || !said.length) { out.push(line); continue; }
    parts.forEach((p, i) => {
      // "Thank you, noted." stays as a plain opening line; a question stands on its own
      if (asks(p) || (i === 0 && p.length <= 40)) out.push(p);
      else { out.push(`• ${p.charAt(0).toUpperCase()}${p.slice(1).replace(/;$/, '')}`); changed = true; }
    });
  }
  const result = out.join('\n');
  return changed && result.length <= MAX ? result : src;
}

// never "To be honest" / "Nijam cheppalante" (founder 2026-12-12), whoever wrote the reply
const FILLER = /\b(to be (very |completely )?(honest|frank)( with you)?|honestly( speaking)?|nijam (ga )?cheppalante)\b[,:]?[ \t]*/gi;
// nor "we cannot guarantee ...": the clause goes
const NO_GUARANTEE = /(,\s*so\s+)?\b(we|i)\s+(cannot|can ?not|can'?t|do not|don'?t)\s+guarantee\b[^.!?;\n]*[.!;]?[ \t]*|[^.!?;\n]*\bguarantee\s+ivvalem\w*[^.!?;\n]*[.!;]?[ \t]*/gi;
const plain = (text) => String(text || '').replace(NO_GUARANTEE, (m, so) => (so ? '' : '')).replace(FILLER, '').replace(/^[ \t]*[.!]+[ \t]*/gm, '').replace(/(^|[.!?•]\s+|\n)([a-z])(?![a-z]*:\/\/)/g, (m, a, c) => a + c.toUpperCase());

module.exports = { points, plain };
