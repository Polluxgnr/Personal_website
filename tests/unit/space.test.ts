import { describe, expect, it } from 'vitest';
import { isShared, readCard, toBlocks, toRecipes } from '../../src/lib/recipe-card.ts';
import {
  matches,
  normalizeCode,
  open,
  seal,
  searchText,
  unlock,
  type Destination,
} from '../../src/lib/space.ts';
import { words } from '../../scripts/words.ts';

const salt = '00112233445566778899aabbccddeeff';
const link: Destination = { kind: 'link', url: 'https://example.com/album' };
// The real cost is checked by the browser tests; here a few rounds are enough.
const fast = (code: string, s = salt) => unlock(code, s, 10);

// Invented recipes: no real card may appear in this public repository.
const card = (slug: string, share: string, body = '', extra = '') =>
  readCard(
    slug,
    `---\ntitre: Plat ${slug}\ncategorie: Plats\ntags: [test, sel]\n${share}${extra}\n---\n${body}`,
  );

describe('codes', () => {
  it('ignore case, accents and separators', () => {
    expect(normalizeCode('  Forêt, CŒUR  moulin ')).toBe('foret-coeur-moulin');
    expect(normalizeCode('foret-coeur-moulin')).toBe('foret-coeur-moulin');
  });

  it('are drawn from 256 different words that survive normalisation', () => {
    expect(new Set(words).size).toBe(256);
    expect(words.filter((word) => normalizeCode(word) !== word)).toEqual([]);
  });
});

describe('sealing', () => {
  it('opens with the same code, however it is typed', async () => {
    const sealed = await seal(link, (await fast('cerise-moulin')).key);
    const again = await fast('Cerise Moulin');
    expect(await open(sealed, again.key)).toEqual(link);
    expect(again.id).toMatch(/^[0-9a-f]{32}$/);
  });

  it('refuses another code and points it to another file', async () => {
    const right = await fast('cerise-moulin');
    const wrong = await fast('cerise-moulins');
    expect(wrong.id).not.toBe(right.id);
    await expect(open(await seal(link, right.key), wrong.key)).rejects.toThrow();
  });

  it('refuses a file that was changed', async () => {
    const { key } = await fast('cerise-moulin');
    const sealed = await seal(link, key);
    sealed[sealed.length - 1]! ^= 1;
    await expect(open(sealed, key)).rejects.toThrow();
  });

  it('gives a different file each time and leaks no text', async () => {
    const { key } = await fast('cerise-moulin');
    const [a, b] = [await seal(link, key), await seal(link, key)];
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    expect(Buffer.from(a).toString('latin1')).not.toContain('example');
  });
});

describe('recipe cards', () => {
  it('shares only what is marked for the family or for everyone', () => {
    expect(isShared(card('a', 'partage: famille'))).toBe(true);
    expect(isShared(card('b', 'partage: public'))).toBe(true);
    expect(isShared(card('c', 'partage: privé'))).toBe(false);
    expect(isShared(card('d', 'version: 1.0'))).toBe(false);
  });

  it('keeps private cards out, even as the target of a link', () => {
    const recipes = toRecipes([
      card('a', 'partage: famille', '- voir [[b]] et [[plat-secret]]'),
      card('b', 'partage: famille'),
      card('plat-secret', 'partage: privé', 'rien'),
    ]);
    expect(recipes.map((r) => r.slug)).toEqual(['a', 'b']);
    expect(recipes[0]?.blocks).toEqual([
      {
        t: 'ul',
        items: [['voir ', { to: 'b', label: 'Plat b' }, ' et ', 'plat secret']],
      },
    ]);
  });

  it('takes every card only when told to, and says which come from a book', () => {
    const cards = [
      card('a', 'partage: famille'),
      card('b', 'partage: privé', '', '\norigine: livre'),
    ];
    expect(toRecipes(cards)).toHaveLength(1);
    expect(toRecipes(cards, true).map((r) => r.book)).toEqual([undefined, true]);
  });

  it('puts one ingredient per line and keeps the parts of a dish together', () => {
    const body = [
      '## Ingrédients',
      '- 2 œufs, 1 citron (bio, non traité), sel, poivre',
      '- pâte : 200 g de farine, 1 œuf, eau',
      '## Étapes',
      '- Mélanger : 2 œufs, 1 citron',
    ].join('\n');
    expect(toBlocks(body, new Map())).toEqual([
      { t: 'h2', text: 'Ingrédients' },
      { t: 'ul', items: [['2 œufs'], ['1 citron (bio, non traité), sel, poivre']] },
      { t: 'group', label: 'Pâte', items: [['200 g de farine'], ['1 œuf'], ['eau']] },
      { t: 'h2', text: 'Étapes' },
      { t: 'ul', items: [['Mélanger : 2 œufs, 1 citron']] },
    ]);
  });

  it('keeps the versions of a dish together, under the name they share', () => {
    const cards = [
      card('b', 'partage: famille'),
      card('z', 'partage: famille', '', '\ngroupe: Abricots\nvariante: Rôtis'),
      card('c', 'partage: famille', '', '\ngroupe: Abricots'),
    ];
    const recipes = toRecipes(cards);
    expect(recipes.map((r) => [r.slug, r.group, r.variant])).toEqual([
      ['c', 'Abricots', 'Plat c'],
      ['z', 'Abricots', 'Rôtis'],
      ['b', undefined, undefined],
    ]);
    expect(matches(searchText(recipes[1]!), 'abricots rotis')).toBe(true);
  });

  it('refuses a group spread over two categories', () => {
    const of = (slug: string, category: string) =>
      readCard(
        slug,
        `---\ntitre: ${slug}\ncategorie: ${category}\ngroupe: Tartes\npartage: famille\n---\n`,
      );
    expect(() => toRecipes([of('a', 'Plats'), of('b', 'Desserts')])).toThrow('Tartes');
  });

  it('sorts recipes in the order of a meal', () => {
    const of = (slug: string, category: string) =>
      readCard(slug, `---\ntitre: ${slug}\ncategorie: ${category}\npartage: famille\n---\n`);
    const cards = [
      of('d', 'Boissons'),
      of('c', 'Desserts – glaces'),
      of('b', 'Plats'),
      of('a', 'Entrées'),
    ];
    expect(toRecipes(cards).map((r) => r.slug)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('reads headings, steps, tables, quotes and tasks, and drops the history', () => {
    const body = [
      '# Titre',
      '> Une **vraie** phrase',
      '## Ingrédients',
      '| | Petit |',
      '|---|---|',
      '| Lait | ½ l |',
      '## Étapes',
      '1. Mélanger',
      '2. Cuire',
      '- [ ] à noter',
      '## Historique',
      '- v1.0',
      '## Notes',
      'Un mot.',
    ].join('\r\n');
    expect(toBlocks(body, new Map())).toEqual([
      { t: 'quote', text: ['Une ', { b: 'vraie' }, ' phrase'] },
      { t: 'h2', text: 'Ingrédients' },
      {
        t: 'table',
        rows: [
          ['', 'Petit'],
          ['Lait', '½ l'],
        ],
      },
      { t: 'h2', text: 'Étapes' },
      { t: 'ol', items: [['Mélanger'], ['Cuire']] },
      { t: 'ul', items: [['à noter']] },
      { t: 'h2', text: 'Notes' },
      { t: 'p', text: ['Un mot.'] },
    ]);
  });

  it('removes photo names from the source', () => {
    const [recipe] = toRecipes([
      card(
        'a',
        'partage: famille',
        '',
        '\nsource: Cahier p. 3 (IMG_0001) ; carnet (IMG_0002, IMG_0003)',
      ),
    ]);
    expect(recipe?.source).toBe('Cahier p. 3 ; carnet');
  });

  it('finds a recipe by its ingredients, without accents and in any order', () => {
    const [recipe] = toRecipes([card('a', 'partage: famille', '- 2 œufs\n- crème fraîche')]);
    const text = searchText(recipe!);
    expect(matches(text, 'creme oeufs')).toBe(true);
    expect(matches(text, 'chocolat')).toBe(false);
    expect(matches(text, '')).toBe(true);
  });
});
