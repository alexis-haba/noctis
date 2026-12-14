// Règles de détection des secrets, isolées pour être testées.
export const RULES = [
  ['Clé privée', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/],
  ['Clé AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['Clé Google', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Jeton GitHub', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['Clé Stripe/Anthropic/OpenAI', /\b(?:sk_live_|sk-ant-|sk-proj-)[A-Za-z0-9_-]{16,}/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  [
    'URL avec mot de passe',
    /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:(?!\$\{|<|\*{3}|\$\()[^\s@'"/]{6,}@/i,
  ],
  [
    'Mot de passe en clair',
    /\b(?:password|passwd|secret|api[_-]?key|token)\b\s*[:=]\s*['"][^'"\s]{8,}['"]/i,
  ],
];

/** Renvoie les libellés des règles déclenchées par une ligne (vide si aucune). */
export function scanLine(line) {
  if (line.includes('noctis-allow-secret')) return [];
  return RULES.filter(([, re]) => re.test(line)).map(([label]) => label);
}
