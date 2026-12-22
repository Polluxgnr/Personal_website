/** Reads French quantities and durations in recipe text, to scale the first and time the second. */

const FRACTIONS: Record<string, number> = {
  '½': 1 / 2,
  '¼': 1 / 4,
  '¾': 3 / 4,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅛': 1 / 8,
};
const NUMBER = String.raw`\d+(?:[.,]\d+)?(?:\s?[½¼¾⅓⅔⅛])?|[½¼¾⅓⅔⅛]`;

function parse(text: string): number {
  const fraction = FRACTIONS[text.slice(-1)];
  const whole = fraction === undefined ? text : text.slice(0, -1);
  return (whole.trim() ? Number(whole.trim().replace(',', '.')) : 0) + (fraction ?? 0);
}

function format(value: number): string {
  if (value >= 20) return String(Math.round(value));
  const whole = Math.floor(value);
  const rest = value - whole;
  if (rest < 0.04) return String(whole);
  if (rest > 0.96) return String(whole + 1);
  for (const [sign, amount] of Object.entries(FRACTIONS)) {
    if (sign === '⅛' && whole) continue;
    if (Math.abs(rest - amount) < 0.04) return `${whole || ''}${sign}`;
  }
  const digits = value < 1 ? 100 : 10;
  return String(Math.round(value * digits) / digits).replace('.', ',');
}

/** Units that never take an s, and words that end the group agreeing with the number. */
const INVARIABLE = /^(g|kg|mg|l|cl|ml|dl|cm|cs|cc|gros|frais|épais|noix|jus|anis|ananas)$/i;
const STOP = /^(de|du|des|d|s|à|au|aux|en|pour|ou|et|avec|sans|selon|bien|très|non|par|sur|pur)$/i;

/** "gros oignon" to "gros oignons", "citrons verts" to "citron vert". */
function agree(words: string, plural: boolean): string {
  let done = false;
  return words.replace(/\p{L}+/gu, (word) => {
    if (done || STOP.test(word)) {
      done = true;
      // "2 gousses d'ail hachées" becomes "1 gousse d'ail hachée".
      return plural ? word : word.replace(/(?<=ée)s$/, '');
    }
    if (INVARIABLE.test(word)) return word;
    if (plural) return /[sxz]$/.test(word) ? word : word + (/(eau|eu)$/.test(word) ? 'x' : 's');
    return word.replace(/(?<=eau|eu)x$|(?<=[^s])s$/, '');
  });
}

const QUANTITY = new RegExp(
  String.raw`(?<![\p{L}\d°.,/]|° ?|th\. |p\. |type |× )` + // not "T55", "n° 2", "th. 4", "type 00", "2 × 400 g"
    String.raw`(?!(?<=\bde )\d[\d,.-]*\s?k?g\b)` + // nor "1 rôti de 600 g": the rôti is already counted
    String.raw`(${NUMBER})(\s?(?:-|à|ou)\s?)?(?:(?<=[-àu]\s?)(${NUMBER}))?` +
    String.raw`(?![\d,.]*\s?(?:°|%|\/\d|mm|h\b|min\b|mois|jours|semaines|cm(?!\s+de?\b)))(?![^,()]*par personne)` +
    String.raw`((?:[\s'’]\p{L}+)*)(?:\s([½¼¾]))?`,
  'gu',
);

export function scaleText(text: string, factor: number): string {
  if (factor === 1) return text;
  const scaled = text.replace(
    QUANTITY,
    (_, low: string, link = '', high = '', words = '', extra = '') => {
      // "1 paquet ½" is one and a half.
      const from = parse(high || low) + (extra ? parse(extra) : 0);
      let to = from * factor;
      let start = parse(low) * factor;
      let rest: string = words;
      const large = /^\s(g|cl)(?!\p{L})/u.exec(words)?.[1];
      if (large && to >= (large === 'g' ? 1000 : 100)) {
        const size = large === 'g' ? 1000 : 100;
        to /= size;
        start /= size;
        rest = words.replace(large, large === 'g' ? 'kg' : 'l');
      }
      const amount = high ? format(start) + link + format(to) : format(to) + link;
      return amount + (from >= 2 !== from * factor >= 2 ? agree(rest, from * factor >= 2) : rest);
    },
  );
  // "jus d'1 citron" becomes "jus de 2 citrons".
  return scaled.replace(/\bd'(?=[2-9]|1\d)/g, 'de ');
}

/** Splits a step into text and durations of 1 minute to 3 hours; a range gives its shorter end. */
export function durations(text: string): (string | { text: string; seconds: number })[] {
  const parts: (string | { text: string; seconds: number })[] = [];
  let last = 0;
  const found = text.matchAll(
    /(?<![\p{L}\d,.])(\d+)(?:\s?(?:-|à|\/)\s?\d+)?\s(h|min)(?!\p{L})(?:\s(\d{1,2})(?!\d|,\d|\s?(?:°|g|cl|l)))?/gu,
  );
  for (const m of found) {
    const unit = m[2] === 'h' ? 3600 : 60;
    const seconds = Number(m[1]) * unit + (Number(m[3] ?? 0) * unit) / 60;
    if (seconds < 60 || seconds > 3 * 3600) continue;
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push({ text: m[0], seconds });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** 4,500 seconds as "1:15:00", 90 as "1:30". */
export function clock(seconds: number): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(seconds % 60)}` : `${m}:${two(seconds % 60)}`;
}
