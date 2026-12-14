// Journal technique JSON, sans données personnelles ni secrets (invariant 15, menace M10).
// Le masquage est appliqué à TOUT ce qui est écrit, y compris les messages libres et les erreurs.

export type LogSink = (line: string) => void;

const SENSITIVE_KEY =
  /pass|pin|token|secret|code|otp|totp|phone|tel|authorization|cookie|salary|salaire|customer|email/i;
const PATTERNS: [RegExp, string][] = [
  [/\bn(?:at|rt|in)_[\w-]{20,}/g, '[jeton]'], // jetons NOCTIS
  [/\bBearer\s+\S+/gi, 'Bearer [jeton]'],
  [/\$argon2id\$[^\s"]+/g, '[empreinte]'],
  // Numéros de téléphone : +224… ou suite d'au moins 8 chiffres (espaces permis), hors identifiants et adresses.
  [/\+\d[\d ]{6,16}\d/g, '[numéro]'],
  [/(?<![\w.:-])\d(?: ?\d){7,14}(?![\w.:-])/g, '[numéro]'],
  [/(?<![\w.:-])\d{6}(?![\w.:-])/g, '[code]'], // PIN, codes TOTP ou d'accord
];

export function scrubText(s: string): string {
  let out = s;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[…]';
  if (typeof value === 'string') return scrubText(value);
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      out[k] =
        SENSITIVE_KEY.test(k) && k !== 'errorCode' && k !== 'statusCode'
          ? '[masqué]'
          : redact(v, depth + 1);
    return out;
  }
  return value;
}

export class Logger {
  readonly sink: LogSink;
  constructor(sink: LogSink = (l) => process.stdout.write(`${l}\n`)) {
    this.sink = sink;
  }
  write(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}): void {
    this.sink(
      JSON.stringify({
        t: new Date().toISOString(),
        level,
        msg: scrubText(msg),
        ...(redact(fields) as Record<string, unknown>),
      }),
    );
  }
  info(msg: string, fields?: Record<string, unknown>) {
    this.write('info', msg, fields);
  }
  warn(msg: string, fields?: Record<string, unknown>) {
    this.write('warn', msg, fields);
  }
  error(msg: string, fields?: Record<string, unknown>) {
    this.write('error', msg, fields);
  }
}

/** Adaptateur pour le journal interne de NestJS (démarrage, routes) : même masquage. */
export class NestLogBridge {
  readonly logger: Logger;
  constructor(logger: Logger) {
    this.logger = logger;
  }
  log(message: unknown) {
    this.logger.info(String(message));
  }
  error(message: unknown) {
    this.logger.error(String(message));
  }
  warn(message: unknown) {
    this.logger.warn(String(message));
  }
  debug() {}
  verbose() {}
}
