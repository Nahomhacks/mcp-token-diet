export type Language = "ts" | "js" | "python" | "go" | "rust";

export interface Masked {
  /** Source with comments blanked. Used for output. */
  code: string;
  /** Like `code`, with string contents replaced by "x". Used to find structure. */
  mask: string;
  /** The first literal or comment that never closes; what follows it cannot be trusted. */
  problem?: string;
}

/** Returns the index just past the string that opens at `i`, or -1 if it never closes. */
function quotedEnd(src: string, i: number, quote: string, multiline: boolean): number {
  for (let j = i + quote.length; j < src.length; j++) {
    if (src[j] === "\\") j++;
    else if (src.startsWith(quote, j)) return j + quote.length;
    else if (!multiline && src[j] === "\n") return -1;
  }
  return -1;
}

/** Index just past the block comment at `i`, or -1. Rust comments nest; Go's do not. */
function blockCommentEnd(src: string, i: number, nested: boolean): number {
  let depth = 1;
  for (let j = i + 2; j < src.length; j++) {
    if (src[j] === "*" && src[j + 1] === "/") {
      j++;
      if (--depth === 0) return j + 1;
    } else if (nested && src[j] === "/" && src[j + 1] === "*") {
      j++;
      depth++;
    }
  }
  return -1;
}

export function maskSource(src: string, lang: "python" | "go" | "rust"): Masked {
  const code = src.split("");
  const mask = src.split("");
  let problem: string | undefined;

  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (src[k] !== "\n") code[k] = mask[k] = " ";
  };
  // Newlines inside strings are masked too, so they never end a statement.
  const hide = (from: number, to: number) => {
    for (let k = from; k < to; k++) mask[k] = "x";
  };
  const unterminated = (what: string, at: number) => {
    problem ??= `unterminated ${what} at line ${src.slice(0, at).split("\n").length}`;
  };

  let i = 0;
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
      end = blockCommentEnd(src, i, lang === "rust");
      if (end === -1) {
        unterminated("comment", i);
        end = src.length;
      }
      blank(i, end);
      i = end;
      continue;
    }

    /** Masks a literal whose contents start after `open` characters and end `close` before its end. */
    const literal = (until: number, open: number, close: number, what = "string") => {
      if (until === -1) {
        unterminated(what, i);
        return;
      }
      end = until;
      hide(i + open, end - close);
    };
    const raw = lang === "rust" && (c === "r" || c === "b" || c === "c") && !/\w/.test(src[i - 1] ?? "")
      ? /^[bc]?r(#*)"/.exec(src.slice(i, i + 40))
      : null;

    if (lang === "python" && (c === '"' || c === "'")) {
      const triple = c.repeat(3);
      const quote = src.startsWith(triple, i) ? triple : c;
      literal(quotedEnd(src, i, quote, quote === triple), quote.length, quote.length);
    } else if (raw) {
      const close = src.indexOf(`"${raw[1]}`, i + raw[0].length);
      literal(close === -1 ? -1 : close + 1 + raw[1]!.length, raw[0].length, 1 + raw[1]!.length);
    } else if (c === '"') {
      literal(quotedEnd(src, i, c, lang === "rust"), 1, 1);
    } else if (c === "'") {
      if (lang === "rust") {
        // A char literal closes right after one character; otherwise it is a lifetime.
        const char = /^'(?:\\.[^'\n]*|[^\\'\n])'/u.exec(src.slice(i, i + 12));
        if (char) literal(i + char[0].length, 1, 1);
      } else {
        literal(quotedEnd(src, i, c, false), 1, 1, "rune");
      }
    } else if (c === "`" && lang === "go") {
      const close = src.indexOf("`", i + 1);
      literal(close === -1 ? -1 : close + 1, 1, 1, "raw string");
    }

    i = end === -1 ? i + 1 : end;
  }
  return { code: code.join(""), mask: mask.join(""), problem };
}
