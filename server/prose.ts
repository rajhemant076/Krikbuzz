// Deterministic checks for model-written cricket prose. Models may only refer
// to players, teams and numbers through supplied placeholders. Raw digits are
// refused, number words are checked against the facts for this delivery or
// innings, and unknown proper nouns cannot slip in through capitalisation.

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  nought: 0,
  nil: 0,
  one: 1,
  single: 1,
  two: 2,
  double: 2,
  three: 3,
  triple: 3,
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
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  century: 100,
  thousand: 1000,
};

// Words allowed to open a sentence in normal sentence case. Mid-sentence
// capitals are limited to a short list of emphatic cricket words.
const STARTERS = new Set(
  `a an the this that these those it its it's he she they his her their we our you your i my me
  what what's how however why where who who's which when while as if though although despite and
  but or yet so then now here here's there there's just only even still also again once twice
  first second third next last final another one two three four five six seven eight nine ten
  no not never always very really quite rather too more most less least much many few little big
  huge great good bad better best worse worst brilliant superb excellent fantastic terrific lovely
  cracking smart clever tidy tight accurate fine full short wide straight down up over through past
  into onto off on in at by for from with without after before during against around inside outside
  back forward across along beyond near behind ahead under above between among upon toward towards
  per via plus minus nothing something everything anything someone something let let's
  bat ball batter batsman bowler bowl bowled bowling delivery pitch pitched pitching run runs
  score scores scored scoring wicket wickets out dot single double triple boundary boundaries four
  six maximum maximums extra extras wide no-ball free hit over overs innings chase chasing chased
  target pressure end ends ended finish finishes finished close closes closed open opens opened
  build builds built start starts started try tries tried look looks looked watch wait mind careful
  easy simple clean lucky unlucky poor loose soft hard high low slow fast quick new old young star
  captain opener top middle leg off stumps pads gloves bat willow edge edged edges drive drives
  driven pull pulls pulled cut cuts sweep sweeps swept defend defends defended block blocks blocked
  miss misses missed beat beats beaten play plays played leave leaves left keep keeps kept take
  takes took add adds added hit hits find finds found send sends sent deliver delivers delivered
  strike strikes struck go goes went come comes came get gets got give gives gave make makes made
  put puts see sees saw he's she's that's there's`
    .split(/\s+/)
    .filter(Boolean),
);

const EMPHASIS = new Set(
  `four six out wicket wide no-ball free-hit boundary boundaries bowled run-out caught lbw
  maximum single yes no gone`
    .split(/\s+/)
    .filter(Boolean),
);

function baseWord(lower: string) {
  return lower.replace(/['’]s$/, "").replace(/['’]$/, "");
}

function capitalProblem(masked: string): string | undefined {
  let sentenceStart = true;
  let previousEnd = 0;
  for (const match of masked.matchAll(/[A-Za-z][A-Za-z'’\-]*/g)) {
    const index = match.index ?? 0;
    const between = masked.slice(previousEnd, index);
    if (/[.!?]/.test(between)) sentenceStart = true;
    const word = match[0];
    previousEnd = index + word.length;
    if (!/[A-Z]/.test(word)) {
      sentenceStart = false;
      continue;
    }
    const lower = word.toLowerCase();
    const base = baseWord(lower);
    const allCaps = word === word.toUpperCase();
    if (sentenceStart) {
      sentenceStart = false;
      if (STARTERS.has(base) || STARTERS.has(lower)) continue;
      if (allCaps && EMPHASIS.has(base)) continue;
      return `Sentence opener "${word}" is not allowed`;
    }
    if (allCaps && EMPHASIS.has(base)) continue;
    return `Unexpected capitalised name "${word}"`;
  }
  return undefined;
}

export type NumberPhrase = { value: number; end: number };

export function scanWordNumbers(text: string): NumberPhrase[] {
  const found: NumberPhrase[] = [];
  let active = false,
    total = 0,
    current = 0,
    end = 0;
  const flush = () => {
    if (!active) return;
    found.push({ value: total + current, end });
    active = false;
    total = 0;
    current = 0;
  };
  for (const match of text.matchAll(/[A-Za-z]+|[^A-Za-z]+/g)) {
    const token = match[0];
    const index = match.index ?? 0;
    if (/^[A-Za-z]+$/.test(token)) {
      const value = NUMBER_WORDS[token.toLowerCase()];
      if (value === undefined) {
        flush();
        continue;
      }
      active = true;
      end = index + token.length;
      if (value === 1000) {
        total += (current || 1) * 1000;
        current = 0;
      } else if (value === 100) {
        current = (current || 1) * 100;
      } else {
        current += value;
      }
    } else if (!/^[ \-]+$/.test(token)) {
      // Spaces and hyphens join compound numbers; other punctuation ends one.
      flush();
    }
  }
  flush();
  return found;
}

function countKey(noun: string) {
  const word = noun.toLowerCase().replace(/[-\s]+/g, "");
  if (word === "dot" || word === "dots" || word === "dotball" || word === "dotballs")
    return "dots";
  if (word === "boundary" || word === "boundaries") return "boundaries";
  if (word === "four" || word === "fours") return "fours";
  if (word === "six" || word === "sixes") return "sixes";
  if (word === "wicket" || word === "wickets") return "wickets";
  if (word === "extra" || word === "extras") return "extras";
  return undefined;
}

export type ProseCheck = {
  /** Fully defined placeholders. Unknown or undefined names are rejected. */
  values: Record<string, string>;
  /** Numeric facts that number words may refer to. */
  numbers: Iterable<number>;
  /** Optional counts for noun claims like "two fours" or "no extras". */
  counts?: Record<string, number>;
  minLength?: number;
  maxLength?: number;
  /** At least one of these placeholders must appear in the raw line. */
  requiredAny?: string[];
  /** Every one of these placeholders must appear in the raw line. */
  requiredAll?: string[];
};

export type ProseResult =
  | { ok: true; text: string; used: string[] }
  | { ok: false; reason: string };

const bannedClaims = [
  /\b(?:kph|km\/h|mph|m\/s|rpm|metres?|meters?|degrees?|radar|hawk[- ]eye|snicko|hotspot)\b/i,
  /\bspeed(?:s|ometer)?\b/i,
  /\bhttps?:\/\/|www\./i,
];

// Placeholder names are lowercase identifiers. A closing brace followed by a
// letter ("{batter}s") is rejected as malformed rather than silently joined.
const placeholderPattern = /\{[a-z][A-Za-z0-9]*\}/g;

export function validateProse(
  rawInput: string,
  check: ProseCheck,
): ProseResult {
  const raw = rawInput.trim();
  if (!raw) return { ok: false, reason: "Empty prose" };
  if (/[\u0000-\u001f\u007f]/.test(raw))
    return { ok: false, reason: "Control characters" };
  if (raw.length > 1200) return { ok: false, reason: "Raw prose too long" };

  if (/\{[a-z][A-Za-z0-9]*\}[A-Za-z]/.test(raw))
    return { ok: false, reason: "Malformed placeholder suffix" };
  const used = new Set<string>();
  let badPlaceholder = false;
  const masked = raw.replace(/\{[^{}]*\}/g, (token) => {
    const name = token.slice(1, -1);
    if (!Object.hasOwn(check.values, name)) {
      badPlaceholder = true;
      return token;
    }
    used.add(name);
    return "player";
  });
  if (badPlaceholder || /[{}]/.test(masked))
    return { ok: false, reason: "Unknown placeholder" };

  if (check.requiredAny?.length && !check.requiredAny.some((name) => used.has(name)))
    return { ok: false, reason: "Missing a required identity placeholder" };
  for (const required of check.requiredAll ?? [])
    if (!used.has(required))
      return { ok: false, reason: `Missing {${required}} placeholder` };

  if (/\d/.test(masked))
    return { ok: false, reason: "Raw digits are not allowed in prose" };
  if (/[<>[\]|\\`^*_~#]/.test(masked))
    return { ok: false, reason: "Markup is not allowed in prose" };
  for (const pattern of bannedClaims)
    if (pattern.test(masked))
      return { ok: false, reason: "Unsupported measurement or link" };

  const capital = capitalProblem(masked);
  if (capital) return { ok: false, reason: capital };

  const allowedNumbers = new Set(check.numbers);
  const phrases = scanWordNumbers(masked);
  for (const phrase of phrases) {
    if (!allowedNumbers.has(phrase.value))
      return {
        ok: false,
        reason: `Number ${phrase.value} is not present in the facts`,
      };
  }

  if (check.counts) {
    const counts = check.counts;
    const noClaim =
      /\bno\s+(fours?|six(?:es)?|wickets?|extras?|boundar(?:y|ies)|dot\s+balls?|dots?)\b/i.exec(
        masked,
      );
    if (noClaim) {
      const key = countKey(noClaim[1]);
      if (key && Object.hasOwn(counts, key) && counts[key] !== 0)
        return { ok: false, reason: `False "no ${noClaim[1]}" claim` };
    }
    for (const phrase of phrases) {
      const rest = masked.slice(phrase.end);
      const noun =
        /^\s+(fours?|six(?:es)?|wickets?|extras?|dot\s+balls?|dots?|boundar(?:y|ies))\b/i.exec(
          rest,
        );
      if (!noun) continue;
      const key = countKey(noun[1]);
      if (key && Object.hasOwn(counts, key) && counts[key] !== phrase.value)
        return {
          ok: false,
          reason: `Claimed ${phrase.value} ${noun[1]} but facts say ${counts[key]}`,
        };
    }
  }

  let text = raw
    .replace(placeholderPattern, (token) => {
      const name = token.slice(1, -1);
      return Object.hasOwn(check.values, name) ? check.values[name] : token;
    })
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
  text = text.charAt(0).toUpperCase() + text.slice(1);
  text = text.replace(/\.{2,}(?=$|\s)/g, ".");
  if (!/[.!?]["'”’)]?$/.test(text)) text += ".";
  if (/\d/.test(raw) || !text) return { ok: false, reason: "Malformed prose" };
  const min = check.minLength ?? 12;
  const max = check.maxLength ?? 340;
  if (text.length < min || text.length > max)
    return { ok: false, reason: "Prose length out of range" };
  return { ok: true, text, used: [...used] };
}
