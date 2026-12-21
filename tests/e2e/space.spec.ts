import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import space from '../../src/data/space.json' with { type: 'json' };
import { seal, unlock, type Destination, type Recipe } from '../../src/lib/space.ts';

// Invented recipes and codes: the real ones never appear in this public repository.
const recipe = (slug: string, title: string, category: string, item: string): Recipe => ({
  slug,
  title,
  category,
  status: 'à tester',
  tags: [],
  author: slug === 'soupe-test' ? 'Ada' : undefined,
  serves: '4',
  cook: '20 min',
  blocks: [
    { t: 'quote', text: ['Une phrase.'] },
    { t: 'h2', text: 'Ingrédients' },
    { t: 'ul', items: [[item], ['<img src=x onerror=alert(1)>']] },
    { t: 'h2', text: 'Étapes' },
    { t: 'ol', items: [['Mélanger.'], ['Voir ', { to: 'tarte-test', label: 'Tarte test' }]] },
  ],
});
const recipes: Destination = {
  kind: 'recipes',
  title: 'Livre de test',
  recipes: [
    recipe('soupe-test', 'Soupe test', 'Plats', '3 courgettes'),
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

const scan = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
};

test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }));

test('a wrong code opens nothing and says so', async ({ page }) => {
  await serve(page, [[code, recipes]]);
  await page.goto('/fr/space/');
  await scan(page);
  await enter(page, 'un autre code quelconque');
  await expect(page.getByRole('status')).toContainText('n’ouvre rien');
  await expect(page.locator('[data-book]')).toBeHidden();
  await enter(page, code);
  await expect(page.getByRole('heading', { level: 1, name: 'Livre de test' })).toBeVisible();
});

test('the recipes can be searched, read and left', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await serve(page, [[code, recipes]]);
  await page.goto('/fr/space/');
  await enter(page, code.toUpperCase());

  await expect(page.locator('.count')).toHaveText('2 recettes');
  await scan(page);
  await page.getByRole('searchbox').fill('oeufs');
  await expect(page.locator('.count')).toHaveText('1 recette');
  await expect(page.getByRole('link', { name: 'Soupe test' })).toBeHidden();
  await page.getByRole('searchbox').fill('courgette');
  await page.getByRole('link', { name: 'Soupe test' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Soupe test');
  await expect(page).toHaveTitle('Soupe test | Livre de test');
  // Card text is shown as text, whatever it contains.
  await expect(page.getByText('<img src=x onerror=alert(1)>')).toBeVisible();
  await expect(page.locator('.recipe img')).toHaveCount(0);
  await scan(page);

  await page.getByRole('link', { name: 'Tarte test' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tarte test');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Soupe test');
  await page.getByRole('link', { name: 'Toutes les recettes' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('courgette');

  // Nothing was kept: a reload asks for the code again.
  await page.reload();
  await expect(page.getByLabel('Votre code')).toBeVisible();
  expect(errors).toEqual([]);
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
