/**
 * Encrypts what the private space opens (see src/lib/space.ts).
 *
 *   npm run space                      reads the file named by SPACE_CODES (in .env)
 *   npm run space -- path/codes.json   or this one
 *
 * The codes file lives outside the repository and is never published:
 *
 *   { "places": [
 *       { "name": "recettes", "kind": "recipes", "title": "Recettes de famille", "from": "C:/path/to/cards" },
 *       { "name": "album", "kind": "link", "url": "https://example.com/album" }
 *   ] }
 *
 * A place without a "code" gets a new random one, written back to that file.
 * Delete a code and run this again to change it; the old code then stops
 * working on the site, but whoever kept a copy of the old file can still open it.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { readCard, toRecipes } from '../src/lib/recipe-card.ts';
import { normalizeCode, open, seal, unlock, type Destination } from '../src/lib/space.ts';
import { words } from './words.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'public', 'space');
const saltFile = join(root, 'src', 'data', 'space.json');

/** Six words out of 256: 48 random bits, each guess costing 600,000 hash rounds. */
const CODE_WORDS = 6;
const MIN_CODE = 20;

const code = z.string().optional();
/** Accepts a short, easy code. Anyone who guesses it gets in: for things that could be public anyway. */
const simple = z.boolean().default(false);
const Codes = z.object({
  places: z
    .array(
      z.discriminatedUnion('kind', [
        z.object({
          kind: z.literal('link'),
          name: z.string(),
          code,
          simple,
          url: z.url({ protocol: /^https$/ }),
        }),
        z.object({
          kind: z.literal('recipes'),
          name: z.string(),
          code,
          simple,
          /** "shared" keeps cards marked private out; "all" takes every card. */
          cards: z.enum(['shared', 'all']).default('shared'),
          title: z.string(),
          from: z.string(),
        }),
      ]),
    )
    .min(1),
});
type Place = z.infer<typeof Codes>['places'][number];

function destination(place: Place): Destination {
  if (place.kind === 'link') return { kind: 'link', url: place.url };
  const cards = readdirSync(place.from)
    .filter((file) => file.endsWith('.md'))
    .map((file) => readCard(basename(file, '.md'), readFileSync(join(place.from, file), 'utf8')));
  const recipes = toRecipes(cards, place.cards === 'all');
  if (!recipes.length) throw new Error(`${place.name}: no shared recipe in ${place.from}`);
  console.log(
    `${place.name}: ${recipes.length} recipes, ${cards.length - recipes.length} kept out`,
  );
  return { kind: 'recipes', title: place.title, recipes };
}

const named = process.argv[2] ?? process.env.SPACE_CODES;
if (!named) throw new Error('Name the codes file: npm run space -- path/codes.json');
const codesFile = resolve(named);
if (!relative(root, codesFile).startsWith('..') && !/^[a-z]:/i.test(relative(root, codesFile))) {
  throw new Error('Keep the codes file outside this repository: the repository is public.');
}

const codes = Codes.parse(JSON.parse(readFileSync(codesFile, 'utf8')));
for (const place of codes.places) {
  if (!place.code) {
    place.code = Array.from({ length: CODE_WORDS }, () => words[randomInt(words.length)]).join('-');
    console.log(`${place.name}: new code written to the codes file`);
  }
  if (!place.simple && normalizeCode(place.code).length < MIN_CODE) {
    throw new Error(
      `${place.name}: a code needs at least ${MIN_CODE} letters, or "simple": true. Anyone can download the encrypted file and try codes, so a short one would be found.`,
    );
  }
}
if (new Set(codes.places.map((p) => normalizeCode(p.code ?? ''))).size < codes.places.length) {
  throw new Error('Two places share the same code.');
}

const salt: string = existsSync(saltFile)
  ? (JSON.parse(readFileSync(saltFile, 'utf8')) as { salt: string }).salt
  : randomBytes(16).toString('hex');

// Encrypt and check everything first, so a failure leaves the published files as they were.
const files = new Map<string, Uint8Array>();
for (const place of codes.places) {
  const { id, key } = await unlock(place.code ?? '', salt);
  const content = destination(place);
  const sealed = await seal(content, key);
  if (JSON.stringify(await open(sealed, key)) !== JSON.stringify(content)) {
    throw new Error(`${place.name}: the encrypted file does not open again`);
  }
  files.set(`${id}.bin`, sealed);
}

writeFileSync(codesFile, JSON.stringify(codes, null, 2) + '\n');
writeFileSync(saltFile, JSON.stringify({ salt }, null, 2) + '\n');
mkdirSync(output, { recursive: true });
for (const file of readdirSync(output)) {
  if (/^[0-9a-f]{32}\.bin$/.test(file) && !files.has(file)) rmSync(join(output, file));
}
for (const [file, bytes] of files) writeFileSync(join(output, file), bytes);
console.log(`${files.size} encrypted file(s) in public/space/`);
