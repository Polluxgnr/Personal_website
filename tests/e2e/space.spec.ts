import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import space from '../../src/data/space.json' with { type: 'json' };
import { seal, unlock, type Destination, type Recipe } from '../../src/lib/space.ts';

// These tests run with animations on, as visitors see the page: the first
// version of this form only broke when the motion layer was running.

// Invented recipes and codes: the real ones never appear in this public repository.
const recipe = (slug: string, title: string, category: string, item: string): Recipe => ({
  slug,
  title,
  category,
  status: 'à tester',
  tags: [],
  ...(slug === 'soupe-test' ? { author: 'Ada' } : { book: true }),
  serves: '4',
  cook: '20 min',
  blocks: [
    { t: 'quote', text: ['Une phrase.'] },
    { t: 'h2', text: 'Ingrédients' },
    { t: 'ul', items: [[item], ['<img src=x onerror=alert(1)>']] },
    { t: 'group', label: 'Sauce', items: [['1 citron']] },
    { t: 'h2', text: 'Étapes' },
    {
      t: 'ol',
      items: [['Cuire 20 min.'], ['Voir ', { to: 'tarte-test', label: 'Tarte test' }]],
    },
  ],
});
const recipes: Destination = {
  kind: 'recipes',
  title: 'Livre de test',
  recipes: [
    recipe('soupe-test', 'Soupe test', 'Plats – légumes', '3 courgettes'),
    recipe('tarte-test', 'Tarte test', 'Desserts', '2 œufs'),
  ],
};
const code = 'code invente pour les tests';

/** Answers /space/<id>.bin for the codes given, and 404 for anything else. */
async function serve(page: Page, places: [string, Destination][]) {
  const files = new Map<string, Buffer>();
  for (const [secret, destination] of places) {
    const { id, key } = await unlock(secret, space.salt);
    files.set(`/space/${id}.bin`, Buffer.from(await seal(destination, key)));
  }
  await page.route('**/space/*.bin', async (route) => {
    const body = files.get(new URL(route.request().url()).pathname);
    await (body ? route.fulfill({ body }) : route.fulfill({ status: 404 }));
  });
}

const enter = async (page: Page, secret: string) => {
  await page.getByLabel('Votre code').fill(secret);
  await page.getByRole('button', { name: 'Ouvrir' }).click();
};

const openBook = async (page: Page) => {
  await serve(page, [[code, recipes]]);
  await page.goto('/fr/space/');
  await enter(page, code);
  await expect(page.locator('.count')).toHaveText('2 recettes');
};

const scan = async (page: Page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
};

for (const [path, label, button] of [
  ['/space/', 'Your code', 'Open'],
  ['/fr/space/', 'Votre code', 'Ouvrir'],
] as const) {
  test(`${path} shows its form while animations run`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('html')).toHaveClass(/motion-ready/);
    await expect(page.locator('h1 .w').first()).toBeVisible();
    await expect(page.getByLabel(label)).toBeEditable();
    await expect(page.getByRole('button', { name: button })).toBeEnabled();
    await expect(page.locator('main')).not.toContainText('<p>');
  });
}

test('a wrong code opens nothing and says so', async ({ page }) => {
  await serve(page, [[code, recipes]]);
  await page.goto('/fr/space/');
  await enter(page, 'un autre code quelconque');
  await expect(page.locator('[data-status]')).toContainText('n’ouvre rien');
  await expect(page.locator('[data-book]')).toBeHidden();
  await scan(page);
  await enter(page, code);
  await expect(page.getByRole('heading', { level: 1, name: 'Livre de test' })).toBeVisible();
});

test('the contents can be searched, narrowed and jumped through', async ({ page }) => {
  await openBook(page);
  await scan(page);
  const contents = page.getByRole('navigation', { name: 'Sommaire' });
  await contents.getByRole('button', { name: 'Desserts' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Desserts' })).toBeFocused();

  await page.getByRole('searchbox').fill('oeufs');
  await expect(page.locator('.count')).toHaveText('1 recette');
  await expect(page.getByRole('link', { name: 'Soupe test' })).toBeHidden();
  await expect(contents.getByRole('button', { name: 'Plats' })).toBeDisabled();
  await page.getByRole('searchbox').fill('chocolat');
  await expect(page.locator('.count')).toContainText('Aucune recette');
  await page.getByRole('searchbox').fill('');

  await page.getByRole('button', { name: 'De la famille' }).click();
  await expect(page.getByRole('link', { name: 'Tarte test' })).toBeHidden();
  await page.getByRole('button', { name: 'Une recette au hasard' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Soupe test');
});

test('a recipe can be read, scaled, ticked and left', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await openBook(page);
  await page.getByRole('searchbox').fill('courgette');
  await page.getByRole('link', { name: 'Soupe test' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Soupe test');
  await expect(page).toHaveTitle('Soupe test | Livre de test');
  // Card text is shown as text, whatever it contains.
  await expect(page.getByText('<img src=x onerror=alert(1)>')).toBeVisible();
  await expect(page.locator('.recipe img')).toHaveCount(0);

  await page.getByRole('button', { name: '× 2' }).click();
  await expect(page.getByText('6 courgettes')).toBeVisible();
  await expect(page.getByText('2 citrons')).toBeVisible();
  await expect(page.locator('dd').first()).toHaveText('8');
  await page.getByLabel('6 courgettes').check();
  await page.getByRole('button', { name: 'Étape 1 faite' }).click();
  await scan(page);

  await page.locator('.steps').getByRole('link', { name: 'Tarte test' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tarte test');
  await page.goBack();
  await expect(page.getByLabel('6 courgettes')).toBeChecked();
  await expect(page.getByRole('button', { name: 'Étape 1 faite' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('link', { name: 'Toutes les recettes' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('courgette');

  // Nothing was kept: a reload asks for the code again.
  await page.reload();
  await expect(page.getByLabel('Votre code')).toBeVisible();
  expect(errors).toEqual([]);
});

test('versions of a dish share one line and one switch', async ({ page }) => {
  const version = (slug: string, variant: string, item: string): Recipe => ({
    ...recipe(slug, `Gratin ${slug}`, 'Plats', item),
    group: 'Gratins test',
    variant,
  });
  const book: Destination = {
    kind: 'recipes',
    title: 'Livre de test',
    recipes: [
      version('un', 'Au chou', '1 chou'),
      version('deux', 'Au navet', '2 navets'),
      recipe('tarte-test', 'Tarte test', 'Desserts', '2 œufs'),
    ],
  };
  await serve(page, [[code, book]]);
  await page.goto('/fr/space/');
  await enter(page, code);
  await expect(page.locator('.count')).toHaveText('3 recettes');
  await expect(page.getByRole('link', { name: 'Gratins test 2 versions' })).toBeVisible();
  await scan(page);

  // A search keeps the versions that match, and the shared line opens one of them.
  await page.getByRole('searchbox').fill('navet');
  await expect(page.getByRole('link', { name: 'Au chou' })).toBeHidden();
  await page.getByRole('link', { name: 'Gratins test 1 version' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gratin deux');

  const versions = page.getByRole('navigation', { name: 'Versions : Gratins test' });
  await expect(versions.getByRole('link', { name: 'Au navet' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await versions.getByRole('link', { name: 'Au chou' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gratin un');
  await expect(versions.getByRole('link', { name: 'Au chou' })).toBeFocused();
  await scan(page);
  await page.getByRole('link', { name: 'Suivante' }).click();
  await page.getByRole('link', { name: 'Suivante' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tarte test');
  await expect(versions).toHaveCount(0);
});

test('a time in a step starts a timer that rings', async ({ page }) => {
  // With a fake clock, the animated background would be redrawn for 20 simulated minutes.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await openBook(page);
  await page.getByRole('link', { name: 'Soupe test' }).click();
  await page.getByRole('button', { name: 'Lancer un minuteur de 20 min' }).click();
  const timers = page.getByRole('list', { name: 'Minuteurs' });
  await expect(timers).toContainText('Soupe test, étape 1');
  await page.clock.fastForward(60_000);
  await expect(timers.locator('strong')).toHaveText(/^1[89]:\d\d$/);
  // It goes on while another recipe is open.
  await page.getByRole('link', { name: 'Suivante' }).click();
  await page.clock.fastForward(19 * 60_000 + 1000);
  await expect(timers).toContainText('C’est prêt');
  await timers.getByRole('button', { name: 'Arrêter' }).click();
  await expect(timers.getByRole('listitem')).toHaveCount(0);
});

test('another code goes somewhere else', async ({ page }) => {
  const elsewhere = 'https://album.example/photos';
  await page.route('https://album.example/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Album</h1>' }),
  );
  await serve(page, [
    [code, recipes],
    ['second code invente aussi', { kind: 'link', url: elsewhere }],
  ]);
  await page.goto('/fr/space/');
  await enter(page, 'second code invente aussi');
  await expect(page).toHaveURL(elsewhere);
});

test('the space stays open only when asked, until it is closed', async ({ page }) => {
  await serve(page, [[code, recipes]]);
  await page.goto('/fr/space/');
  await page.getByLabel('Garder ouvert').check();
  await enter(page, code);
  await expect(page.locator('.count')).toBeVisible();
  await page.goto('/fr/space/#/tarte-test');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tarte test');
  await page.getByRole('link', { name: 'Toutes les recettes' }).click();
  await page.getByRole('button', { name: 'Refermer' }).click();
  await expect(page.getByLabel('Votre code')).toHaveValue('');
  expect(await page.evaluate(() => localStorage.getItem('space-code'))).toBeNull();
});

test('a shared link opens the space and leaves no code in the address', async ({ page }) => {
  await serve(page, [[code, recipes]]);
  await page.goto(`/space/#code=${encodeURIComponent(code)}`);
  await expect(page.locator('.count')).toHaveText('2 recipes');
  expect(page.url()).not.toContain('code');
  expect(await page.evaluate(() => localStorage.getItem('space-code'))).toBeNull();
});

test('the space stays out of search engines', async ({ page, request }) => {
  await page.goto('/space/');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  expect(await (await request.get('/sitemap-0.xml')).text()).not.toContain('/space/');
});
