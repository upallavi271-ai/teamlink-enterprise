// Founder 2026-12-15: bank lines whose OTHER side is TeamLink itself (money from / to our own account), shown as
// "TeamLink Internal Hiring". A client paying us prints our name only as the receiver, so the name must stand where the
// sender / payee is printed.
export const OWN_NAME = 'TeamLink Internal Hiring';
export const OWN_SIDE = /^(?:IMPS-\d+-|UPI-|UPI\/|MMT\/IMPS\/\d+\/(?:[^/]*\/)?|(?:NEFT|RTGS)(?:\s*(?:CR|DR))?[- ]+[A-Z0-9]{8,}-)\s*TEAMLINK ?(?:C|HDFC)/i;
