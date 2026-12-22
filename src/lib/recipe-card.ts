/**
 * Reads a recipe card (Markdown with a small front matter) into the shape the
 * private space shows. Used by scripts/build-space.ts only, never in the page.
 */
import type { Block, Inline, Recipe } from './space.ts';

export interface Card {
  slug: string;
  meta: Record<string, string>;
  body: string;
}

export function readCard(slug: string, text: string): Card {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text.replace(/^\uFEFF/, ''));
  if (!match) throw new Error(`${slug}: no front matter`);
  const meta: Record<string, string> = {};
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    const field = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (field?.[1]) meta[field[1]] = (field[2] ?? '').trim();
  }
  return { slug, meta, body: match[2] ?? '' };
}

/** Only cards marked for the family or for everyone. Anything else, or no mark at all, stays out. */
export const isShared = (card: Card) => ['famille', 'public'].includes(card.meta.partage ?? '');

/** `titles` holds the shared cards only: a link to a card that isn't shared becomes plain text. */
function inline(text: string, titles: Map<string, string>): Inline[] {
  const parts: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(/\*\*(.+?)\*\*|\[\[([a-z0-9-]+)\]\]/g)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const title = m[2] && titles.get(m[2]);
    if (m[1]) parts.push({ b: m[1] });
    else if (m[2] && title) parts.push({ to: m[2], label: title });
    else if (m[2]) parts.push(m[2].replace(/-/g, ' '));
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function toBlocks(body: string, titles: Map<string, string>): Block[] {
  const blocks: Block[] = [];
  let skipping = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const text = heading[2] ?? '';
      // The page already shows the title, and the version history is for the cook, not the reader.
      if (heading[1] === '##') skipping = text === 'Historique';
      if (heading[1] !== '#' && !skipping)
        blocks.push({ t: heading[1] === '##' ? 'h2' : 'h3', text });
      continue;
    }
    if (skipping || !line) continue;
    const previous = blocks.at(-1);
    const bullet = /^-\s+(?:\[[ x]\]\s+)?(.*)$/.exec(line);
    const step = /^\d+\.\s+(.*)$/.exec(line);
    if (bullet || step) {
      const t = bullet ? 'ul' : 'ol';
      const item = inline((bullet ?? step)?.[1] ?? '', titles);
      if (previous?.t === t) previous.items.push(item);
      else blocks.push({ t, items: [item] });
    } else if (line.startsWith('|')) {
      const cells = line.split('|').slice(1, -1);
      if (cells.every((c) => /^\s*:?-+:?\s*$/.test(c))) continue;
      const row = cells.map((c) => c.trim());
      if (previous?.t === 'table') previous.rows.push(row);
      else blocks.push({ t: 'table', rows: [row] });
    } else if (line.startsWith('>')) {
      blocks.push({ t: 'quote', text: inline(line.replace(/^>\s*/, ''), titles) });
    } else {
      blocks.push({ t: 'p', text: inline(line, titles) });
    }
  }
  return blocks;
}

export function toRecipe(card: Card, titles: Map<string, string>): Recipe {
  const { meta } = card;
  const title = meta.titre;
  const category = meta.categorie;
  if (!title || !category) throw new Error(`${card.slug}: titre and categorie are required`);
  const optional = {
    author: meta.auteur,
    // Photo names mean nothing to a reader.
    source: meta.source
      ?.replace(/\s*\([^()]*IMG_\d+[^()]*\)/g, '')
      .replace(/\s+;/g, ' ;')
      .trim(),
    serves: meta.portions,
    prep: meta.preparation,
    rest: meta.repos,
    cook: meta.cuisson,
  };
  return {
    slug: card.slug,
    title,
    category,
    status: meta.statut ?? '',
    tags: (meta.tags ?? '')
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
    ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value)),
    blocks: toBlocks(card.body, titles),
  };
}

/** Categories follow a meal; "Plats – poissons" goes with "Plats". Unknown ones come last. */
const MEAL = [
  'Entrées',
  'Plats',
  'Pâtes',
  'Sauces',
  'Desserts',
  'Douceurs',
  'Confitures',
  'Boissons',
];
const place = (category: string) => {
  const index = MEAL.findIndex((start) => category.startsWith(start));
  return index < 0 ? MEAL.length : index;
};

export function toRecipes(cards: Card[]): Recipe[] {
  const shared = cards.filter(isShared);
  const titles = new Map(shared.map((card) => [card.slug, card.meta.titre ?? card.slug]));
  return shared
    .map((card) => toRecipe(card, titles))
    .sort(
      (a, b) =>
        place(a.category) - place(b.category) ||
        a.category.localeCompare(b.category, 'fr') ||
        a.title.localeCompare(b.title, 'fr'),
    );
}
