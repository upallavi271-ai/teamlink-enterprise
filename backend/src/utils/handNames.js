// WHO A BANK LINE IS FROM / TO, read off its narration (founder 2026-12-16: the Hand loans "Amount received" was far too small - the money-in lines carried
// no name and fell under "Name not recorded"). HDFC and ICICI formats. Returns null for a business, our own name, or a line that names nobody.
const BUSINESS = /\b(LTD|LIMITED|PVT|LLP|OPC|COLLEGE|INSTITUTE|INSTITUTION|INSTITUT|UNIVERSITY|SCHOOL|HOSPITALS?|CLINIC|SOCIETY|TRUST|ACADEMY|TECHNOLOGIES|SOLUTIONS|ENTERPRISES|SERVICES|INDIA|BANK|STORES?|TEXTILES|MEDICARE|HEALTH|ENGINEERING|ENGINEER|SCIENCES|CONSULTANTS?|CORPORATION|COMPANY|EDUCATIONAL|EDUCATL|FOODS|TRADERS|MARKETPLACE|PHONEPE|PAYTM|GOOGLE|AMAZON|SWIGGY|ZOMATO|ZEPTO)\b|TEAMLINK|TEAM LINK/;
const SHAPES = [
  /^UPI-([A-Z][A-Z .]{3,45}?)-/,
  /^IMPS-\d+-([A-Z][A-Z .]{3,45}?)-/,
  /^(?:NEFT|RTGS)\s*(?:DR|CR)-[A-Z]{4}[A-Z0-9]{5,}-([A-Z][A-Z .]{3,45}?)-/,
  /^(?:NEFT|RTGS)-[A-Z0-9]{8,}-([A-Z][A-Z .]{3,45}?)-/, // ICICI
  /^MMT\/IMPS\/\d+\/[^/]*\/([A-Z][A-Z .]{3,45}?)\//, // ICICI
  /^INF\/(?:NEFT|IMPS)\/[^/]+\/[A-Z]{4}0[A-Z0-9]{6}\/(?:[^/]*\/)?\s*([A-Z][A-Z .]{3,45}?)$/, // ICICI, the name last
];

function handName(description) {
  const d = String(description || '').toUpperCase().trim();
  for (const re of SHAPES) {
    const m = re.exec(d);
    if (!m) continue;
    const name = m[1].replace(/\s+/g, ' ').trim();
    // "CHITTURI V" is the bank cutting the name: which of the family it is cannot be told
    if (name.length < 5 || /X{3,}/.test(name) || BUSINESS.test(name) || /^CHITTURI [A-Z]$/.test(name) || name.split(' ').length > 5) return null;
    return name.replace(/\b([A-Z])([A-Z]+)/g, (x, a, b) => a + b.toLowerCase());
  }
  return null;
}

module.exports = { handName };
