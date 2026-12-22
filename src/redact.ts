/**
 * Hides secret-looking values in text on its way into model context. It recognizes common
 * shapes and `secretName = "value"` assignments; it cannot recognize every secret.
 * Line breaks are never added or removed, so line numbers stay true.
 * Quantifiers are bounded so that a long line cannot stall a search.
 */

export const REDACTED = "[redacted]";

const PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]{0,16000}?-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|(?:\r?\n[ \t]*[A-Za-z0-9+/=]{16,200})+)/g;

/** Formats that are recognizably credentials wherever they appear. */
const TOKENS = [
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g,
  /\bgithub_pat_\w{22,255}\b/g,
  /\bglpat-[\w-]{20,100}/g,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,250}/g,
  /\bsk-(?=[A-Za-z_-]{0,200}\d)[\w-]{20,250}/g,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,250}\b/g,
  /\bwhsec_[A-Za-z0-9]{24,100}\b/g,
  /\bAIza[\w-]{35}/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\bSG\.[\w-]{16,100}\.[\w-]{16,100}/g,
  /\beyJ[\w-]{8,4000}\.eyJ[\w-]{4,4000}\.[\w-]{8,1000}/g,
  /(?<=https:\/\/hooks\.slack\.com\/services\/)[A-Za-z0-9/]{20,200}/g,
];

/** `scheme://user:password@host`: group 2 is the password. */
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]{1,30}:\/\/[^\s/:@'"`]{0,100}:)([^\s/@'"`]{1,200})(?=@([\w.-]{0,200}))/gi;
/** Domains reserved for documentation never take real credentials. */
const DOCUMENTATION_HOST = /(^|\.)example(\.(com|org|net))?$/i;
const BEARER = /(\bBearer\s{1,4})((?=[A-Za-z._~+/=-]{0,200}\d)[\w.~+/=-]{16,4000})/g;
/** `;Password=…` and friends inside a connection string. */
const CONNECTION_PART = /(;\s{0,4}(?:password|pwd|accountkey|sharedaccesskey)=)([^;"'`\s]{1,300})/gi;

const KEYWORD = "(?:password|passwd|passphrase|pwd|secret|token(?!iz)|api[_-]?key|access[_-]?key|private[_-]?key|credential)";

/** name, closing quote of the name, operator, opening quote, value. */
const ASSIGNMENT = new RegExp(
  `(${KEYWORD}[\\w.-]{0,40})(["'\`]?\\]?\\)?)` +
    `(\\s{0,20}(?::\\s{0,4}&?(?:'\\w{1,20} )?[A-Za-z_][\\w<>\\[\\] |.]{0,40}?\\s{0,4})?` +
    `(?::=|=>|===?|!==?|=|:|\\|\\||\\?\\?|\\bor\\b)\\s{0,20}(?:process\\.env\\.\\w{1,60}\\s{0,4}(?:\\|\\||\\?\\?)\\s{0,4})?)` +
    `(["'\`])((?:\\\\.|(?!\\4)[^\\\\\\n]){1,500})\\4`,
  "gi",
);

/** A default passed to a lookup: getenv("API_KEY", "…"), define('DB_PASSWORD', '…'). */
const LOOKUP_DEFAULT = new RegExp(
  `(\\b(?:getenv|env|environ\\.get|config(?:\\.get)?|define|setdefault)\\(\\s{0,8}["'][\\w.-]{0,60}?)(${KEYWORD}[\\w.-]{0,40})` +
    `(["']\\s{0,8},\\s{0,8})(["'])((?:\\\\.|(?!\\4)[^\\\\\\n]){1,500})\\4`,
  "gi",
);

/** Config and shell files often leave values unquoted; source code does not. */
const UNQUOTED = new RegExp(`(${KEYWORD}[\\w.-]{0,40})(\\s{0,8}[:=][ \\t]{0,8})([^\\s"'\`#$({\\[<&*|>][^\\s"'\`#]{0,499})`, "gi");
const CONFIG_FILE = /(\.(ya?ml|ini|cfg|conf|config|properties|toml|env|sh|bash|zsh|ps1|bat|cmd|txt|tf)|(^|[\\/])[^\\/.]+)$/i;

/** Names that describe a secret (its field, header, lifetime, …) rather than hold one. */
const ABOUT_A_SECRET =
  /(regex|pattern|field|name|type|url|uri|path|header|label|length|len|min|max|expiry|expires(_?in)?|ttl|id|prefix|suffix|endpoint|message|error|hint|placeholder|selector|env|var|limit|count|size|file|dir|algorithm|column|param|kind|mode|policy|class|title|text)s?$/i;

function looksSecret(name: string, value: string): boolean {
  if (ABOUT_A_SECRET.test(name)) return false;
  // Only printable ASCII without spaces: prose and translations are not credentials.
  if (value.length < 6 || !/^[!-~]+$/.test(value)) return false;
  // Interpolations, placeholders, URLs and paths.
  if (/\$\{|\{\{|#\{|<[^>]*>|^[$%{]|^(?:[a-z][a-z0-9+.-]{1,30}:\/\/|\.{0,2}\/|~\/)/i.test(value)) return false;
  // Version ranges, regex character classes and function calls.
  if (/^[\^~<>=v]{0,2}\d+(?:\.[\dx*]+)+|\[[^\]]*[a-z0-9]-[a-z0-9]|^[\w.]+\(.*\)$/i.test(value)) return false;
  if (/^(?:x+|\*+|\.+|change[-_]?me.*|your[-_].*|example.*|\[redacted\])$/i.test(value)) return false;
  // Plain words, such as "password", "reset-token" or "?NoLineTerminatorHere".
  if (/^[a-z]+(?:[_.:/-][a-z]+)*$/i.test(value.replace(/^[?:@#[\]._/-]+|[?:[\]._/-]+$/g, ""))) return false;
  // Identifiers that name the thing, such as "OPENAI_API_KEY" or "oauth2_token".
  const identifier = /^[A-Za-z][\w.:-]*$/.test(value) && (value.match(/\d/g)?.length ?? 0) <= 1;
  return !(identifier && new RegExp(KEYWORD, "i").test(value));
}

/** Returns `content` with secret-looking values replaced. `file` decides whether unquoted values count. */
export function redactSecrets(content: string, file: string): string {
  let out = content.replace(PRIVATE_KEY, (block) =>
    /[A-Za-z0-9+/]{32}/.test(block) ? block.replace(/[^\r\n]+/g, REDACTED) : block,
  );
  for (const token of TOKENS) out = out.replace(token, REDACTED);
  out = out.replace(URL_PASSWORD, (all, before: string, password: string, host: string) =>
    /^[$%{<*]|^(?:password|passwd|pass|pwd|secret|x+)$/i.test(password) || DOCUMENTATION_HOST.test(host) ? all : `${before}${REDACTED}`,
  );
  out = out.replace(BEARER, `$1${REDACTED}`);
  out = out.replace(CONNECTION_PART, (all, before: string, value: string) =>
    looksSecret("", value) ? `${before}${REDACTED}` : all,
  );
  out = out.replace(ASSIGNMENT, (all, name: string, close: string, operator: string, quote: string, value: string) => {
    return looksSecret(name, value) ? `${name}${close}${operator}${quote}${REDACTED}${quote}` : all;
  });
  out = out.replace(LOOKUP_DEFAULT, (all, call: string, name: string, comma: string, quote: string, value: string) =>
    looksSecret(name, value) ? `${call}${name}${comma}${quote}${REDACTED}${quote}` : all,
  );
  if (CONFIG_FILE.test(file)) {
    out = out.replace(UNQUOTED, (all, name: string, operator: string, value: string) =>
      looksSecret(name, value) ? `${name}${operator}${REDACTED}` : all,
    );
  }
  return out;
}
