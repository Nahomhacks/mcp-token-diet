export type Language = "ts" | "js" | "python" | "go" | "rust";

export interface Masked {
  /** Source with comments blanked. Used for output. */
  code: string;
  /** Like `code`, with string contents replaced by "x". Used to find structure. */
  mask: string;
}

const REGEX_PREFIX = /[(,=:[!&|?{};+\-*%~^<>]/;
const REGEX_KEYWORDS = /(?:^|[^\w$.])(?:return|typeof|instanceof|case|do|else|in|of|new|delete|void|yield|await)$/;

/** Returns the index just past the string that opens at `i`, or -1 if it is not a string. */
function quotedEnd(src: string, i: number, quote: string, multiline: boolean): number {
  for (let j = i + quote.length; j < src.length; j++) {
    if (src[j] === "\\") j++;
    else if (src.startsWith(quote, j)) return j + quote.length;
    else if (!multiline && src[j] === "\n") return -1;
  }
  return multiline ? src.length : -1;
}

/** Skips a JS template literal, including nested templates inside `${}`. */
function templateEnd(src: string, i: number): number {
  let depth = 0;
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j]!;
    if (c === "\\") j++;
    else if (depth === 0) {
      if (c === "`") return j + 1;
      if (c === "$" && src[j + 1] === "{") {
        depth = 1;
        j++;
      }
    } else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "`") j = templateEnd(src, j) - 1;
    else if (c === '"' || c === "'") {
      const end = quotedEnd(src, j, c, false);
      if (end !== -1) j = end - 1;
    }
  }
  return src.length;
}

function regexEnd(src: string, i: number): number {
  let inClass = false;
  for (let j = i + 1; j < src.length && src[j] !== "\n"; j++) {
    const c = src[j]!;
    if (c === "\\") j++;
    else if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) return j + 1;
  }
  return -1;
}

export function maskSource(src: string, lang: Language): Masked {
  const code = src.split("");
  const mask = src.split("");
  const js = lang === "ts" || lang === "js";

  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (src[k] !== "\n") code[k] = mask[k] = " ";
  };
  // Newlines inside strings are masked too, so they never end a statement.
  const hide = (from: number, to: number) => {
    for (let k = from; k < to; k++) mask[k] = "x";
  };

  let i = 0;
  let last = -1; // index of the last significant character outside comments
  while (i < src.length) {
    const c = src[i]!;
    let end = -1;

    if (lang === "python" ? c === "#" : c === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      end = nl === -1 ? src.length : nl;
      blank(i, end);
      i = end;
      continue;
    }
    if (lang !== "python" && c === "/" && src[i + 1] === "*") {
      const close = src.indexOf("*/", i + 2);
      end = close === -1 ? src.length : close + 2;
      blank(i, end);
      i = end;
      continue;
    }

    if (lang === "python" && (c === '"' || c === "'")) {
      const triple = c.repeat(3);
      const quote = src.startsWith(triple, i) ? triple : c;
      end = quotedEnd(src, i, quote, quote === triple);
      if (end !== -1) hide(i + quote.length, end - quote.length);
    } else if (lang === "rust" && (c === "r" || c === "b") && /^b?r#*"/.test(src.slice(i, i + 40)) && !/\w/.test(src[i - 1] ?? "")) {
      const open = /^b?r(#*)"/.exec(src.slice(i, i + 40))!;
      const close = src.indexOf(`"${open[1]}`, i + open[0].length);
      end = close === -1 ? src.length : close + 1 + open[1]!.length;
      hide(i + open[0].length, close === -1 ? end : close);
    } else if (c === '"') {
      end = quotedEnd(src, i, c, lang === "rust");
      if (end !== -1) hide(i + 1, end - 1);
    } else if (c === "'") {
      if (lang === "rust") {
        // A char literal closes right after one character; otherwise it is a lifetime.
        const literal = /^'(?:\\[^'\n]+|[^\\'\n])'/u.exec(src.slice(i, i + 12));
        if (literal) {
          end = i + literal[0].length;
          hide(i + 1, end - 1);
        }
      } else {
        end = quotedEnd(src, i, c, false);
        if (end !== -1) hide(i + 1, end - 1);
      }
    } else if (c === "`" && js) {
      end = templateEnd(src, i);
      hide(i + 1, end - 1);
    } else if (c === "`" && lang === "go") {
      const close = src.indexOf("`", i + 1);
      end = close === -1 ? src.length : close + 1;
      hide(i + 1, end - 1);
    } else if (c === "/" && js && src[i + 1] !== ">") {
      const prev = last === -1 ? "" : src[last]!;
      const allowed =
        prev === "" ||
        (REGEX_PREFIX.test(prev) && prev !== "<") ||
        REGEX_KEYWORDS.test(src.slice(Math.max(0, last - 12), last + 1));
      if (allowed) {
        end = regexEnd(src, i);
        if (end !== -1) hide(i + 1, end - 1);
      }
    }

    if (end !== -1) {
      last = end - 1;
      i = end;
    } else {
      if (!/\s/.test(c)) last = i;
      i++;
    }
  }
  return { code: code.join(""), mask: mask.join("") };
}
