/**
 * The private space: one page where the code you type decides where you go.
 *
 * The site is static and its repository is public, so hiding a page behind a
 * password check would protect nothing. Each destination is encrypted instead:
 * the code gives, through PBKDF2, both the name of a file in /space/ and the
 * AES-GCM key that opens it. A wrong code points to a file that doesn't exist.
 *
 * Only Web Crypto and web streams here, so the same functions run in the
 * browser and in scripts/build-space.ts.
 */

export type Inline = string | { b: string } | { to: string; label: string };

export type Block =
  | { t: 'h2' | 'h3'; text: string }
  | { t: 'p' | 'quote'; text: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }
  /** Ingredients of one part of the dish: "Caramel", "Pâte"... */
  | { t: 'group'; label: string; items: Inline[][] }
  | { t: 'table'; rows: string[][] };

export interface Recipe {
  slug: string;
  title: string;
  category: string;
  /** Similar recipes share a group ("Cheesecakes"); the variant is this one's short name in it. */
  group?: string;
  variant?: string;
  /** From a published book, retold in short, rather than from the family. */
  book?: boolean;
  status: string;
  tags: string[];
  author?: string;
  source?: string;
  serves?: string;
  prep?: string;
  rest?: string;
  cook?: string;
  time?: string;
  blocks: Block[];
}

export type Destination =
  { kind: 'link'; url: string } | { kind: 'recipes'; title: string; recipes: Recipe[] };

type Bytes = Uint8Array<ArrayBuffer>;

/** Slow on purpose: about a second on a phone, and as slow for whoever tries to guess. */
const ITERATIONS = 600_000;
const IV_LENGTH = 12;

/** "Cerise  Moulin" and "cerise-moulin" are the same code: case, accents and separators don't count. */
export function normalizeCode(input: string): string {
  return input
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

function fromHex(hex: string): Bytes {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/** The file name and the key a code gives. They come from separate halves, so the name says nothing about the key. */
export async function unlock(
  code: string,
  salt: string,
  iterations = ITERATIONS,
): Promise<{ id: string; key: CryptoKey }> {
  const secret = new TextEncoder().encode(normalizeCode(code));
  const base = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-512', salt: fromHex(salt), iterations },
      base,
      512,
    ),
  );
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
  return { id: toHex(bits.slice(32, 48)), key };
}

const pipe = async (
  bytes: Bytes,
  through: CompressionStream | DecompressionStream,
): Promise<Bytes> =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(through)).arrayBuffer());

/** Compressed, then encrypted: a random nonce followed by the AES-GCM output. */
export async function seal(destination: Destination, key: CryptoKey): Promise<Bytes> {
  const text = new TextEncoder().encode(JSON.stringify(destination));
  const packed = await pipe(text, new CompressionStream('gzip'));
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, packed));
  const sealed = new Uint8Array(IV_LENGTH + body.length);
  sealed.set(iv);
  sealed.set(body, IV_LENGTH);
  return sealed;
}

/** Throws when the key is wrong or the file was changed. */
export async function open(sealed: Bytes, key: CryptoKey): Promise<Destination> {
  const iv = sealed.slice(0, IV_LENGTH);
  const packed = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, sealed.slice(IV_LENGTH)),
  );
  const text = await pipe(packed, new DecompressionStream('gzip'));
  return JSON.parse(new TextDecoder().decode(text)) as Destination;
}

const plain = (text: string) =>
  text.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/\p{M}/gu, '');

const inlineText = (parts: Inline[]) =>
  parts.map((p) => (typeof p === 'string' ? p : 'b' in p ? p.b : p.label)).join('');

/** Everything a search looks at, without accents: title, category, tags, author and list items. */
export function searchText(recipe: Recipe): string {
  const items = recipe.blocks.flatMap((b) =>
    b.t === 'ul' || b.t === 'group' ? b.items.map(inlineText) : [],
  );
  return plain(
    [
      recipe.title,
      recipe.group ?? '',
      recipe.variant ?? '',
      recipe.category,
      recipe.author ?? '',
      ...recipe.tags,
      ...items,
    ].join(' '),
  );
}

/** Every word typed has to appear somewhere, in any order. */
export function matches(haystack: string, query: string): boolean {
  return plain(query)
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}
