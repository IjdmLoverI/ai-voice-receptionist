const UNITS: Record<string, number> = {
  zero: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50 };

export const ORDINAL_WORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  thirtieth: 30,
};

/** Ordinal word to number, including compounds such as "twenty-first". */
export function ordinalWordValue(word: string): number | undefined {
  const w = word.replace(/-/g, " ").trim();
  if (ORDINAL_WORDS[w] !== undefined) return ORDINAL_WORDS[w];
  const [tens, unit] = w.split(/\s+/);
  if (tens && unit && TENS[tens] !== undefined && ORDINAL_WORDS[unit] !== undefined && ORDINAL_WORDS[unit]! < 10) {
    return TENS[tens]! + ORDINAL_WORDS[unit]!;
  }
  return undefined;
}

export const ORDINAL_WORD_PATTERN =
  "(?:(?:twenty|thirty)[- ])?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth";

/**
 * Lowercases, unifies am/pm spellings, drops punctuation that speech engines add,
 * and turns cardinal number words into digits ("three thirty" -> "3 30").
 * Ordinal words stay as words; the date parser reads them in context.
 */
export function normalizeUtterance(text: string): string {
  let s = ` ${text.toLowerCase()} `;
  s = s.replace(/[‘’]/g, "'");
  s = s.replace(/\b([ap])\s*\.\s*m\s*\.?/g, (_, p: string) => ` ${p}m `);
  s = s.replace(/(\d)\s*([ap])m\b/g, "$1 $2m");
  s = s.replace(/o'?\s*clock/g, " ");
  s = s.replace(/[!?;,"()]/g, " ");
  s = s.replace(/\.(?!\d)/g, " ");
  s = replaceNumberWords(s);
  return s.replace(/\s+/g, " ").trim();
}

function replaceNumberWords(s: string): string {
  const unitAlt = Object.keys(UNITS).filter((w) => w !== "oh").join("|");
  const tensAlt = Object.keys(TENS).join("|");
  // "twenty five" / "twenty-five"
  s = s.replace(new RegExp(`\\b(${tensAlt})[- ](${unitAlt})\\b`, "g"), (m, t: string, u: string) => {
    const unit = UNITS[u]!;
    return unit > 0 && unit < 10 ? String(TENS[t]! + unit) : m;
  });
  // Leave "twenty-first" alone: ordinals are read by the date parser.
  s = s.replace(new RegExp(`\\b(${tensAlt})\\b(?![- ](?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\\b)`, "g"), (_, t: string) =>
    String(TENS[t]),
  );
  // "oh five" after an hour ("three oh five") reads as minutes.
  s = s.replace(new RegExp(`\\b(${unitAlt}) oh (${unitAlt})\\b`, "g"), (m, h: string, u: string) => {
    const unit = UNITS[u]!;
    return unit < 10 ? `${UNITS[h]} 0${unit}` : m;
  });
  s = s.replace(new RegExp(`\\b(${unitAlt})\\b`, "g"), (_, u: string) => String(UNITS[u]));
  return s;
}

/** Spoken digits in a phone number: "five oh three" -> "503". Only used where a number is expected. */
export function spokenDigitsToNumbers(text: string): string {
  return text
    .toLowerCase()
    .replace(/\bdouble (\w+)\b/g, "$1 $1")
    .replace(/\b(zero|oh|o)\b/g, "0")
    .replace(/\bone\b/g, "1")
    .replace(/\btwo\b/g, "2")
    .replace(/\bthree\b/g, "3")
    .replace(/\bfour\b/g, "4")
    .replace(/\bfive\b/g, "5")
    .replace(/\bsix\b/g, "6")
    .replace(/\bseven\b/g, "7")
    .replace(/\beight\b/g, "8")
    .replace(/\bnine\b/g, "9");
}

export function titleCase(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) =>
      w
        .split(/([-'])/)
        .map((part) => (part.length > 0 && /[a-z]/i.test(part) ? part[0]!.toUpperCase() + part.slice(1).toLowerCase() : part))
        .join(""),
    )
    .join(" ");
}
