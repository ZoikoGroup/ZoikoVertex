/**
 * Pre-processing data-classification gate (spec §08 "Prohibited", §15 DLP).
 *
 * Runs before any text reaches a model, including the self-hosted service.
 * Prohibited classes are refused with no fallback. Detection is pattern-based
 * (high-precision patterns only) — it reduces risk but is not a complete DLP
 * product; a platform DLP service remains a production dependency.
 */
export type DlpOutcome =
  | { allowed: true; findings: string[] }
  | { allowed: false; reason: 'SECRET_OR_CREDENTIAL' | 'PAYMENT_CARD'; findings: string[] };

const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ['PRIVATE_KEY', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['AWS_ACCESS_KEY', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GITHUB_TOKEN', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['SLACK_TOKEN', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['STRIPE_SECRET', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/],
  ['OPENAI_STYLE_KEY', /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/],
  ['GOOGLE_API_KEY', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['PLATFORM_API_KEY', /\bzv_live_[A-Za-z0-9]{16,}\b/],
  ['PASSWORD_ASSIGNMENT', /\b(?:password|passwd|pwd|secret|api[_-]?key)\s*[:=]\s*\S{6,}/i],
];

function luhn(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export function classifyForTranslation(text: string): DlpOutcome {
  const findings: string[] = [];
  for (const [name, re] of SECRET_PATTERNS) if (re.test(text)) findings.push(name);
  if (findings.length) return { allowed: false, reason: 'SECRET_OR_CREDENTIAL', findings };

  for (const m of text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    const digits = m[0].replace(/[ -]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) {
      return { allowed: false, reason: 'PAYMENT_CARD', findings: ['PAYMENT_CARD_NUMBER'] };
    }
  }
  if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(text)) findings.push('EMAIL_ADDRESS');
  if (/(?:\+\d{1,3}[ -]?)?\(?\d{3}\)?[ -]?\d{3}[ -]?\d{4}\b/.test(text)) findings.push('PHONE_NUMBER');
  return { allowed: true, findings };
}
