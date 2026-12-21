/**
 * The private space in the page: opens a code, then either goes to the address
 * it holds or shows the recipes. Everything is built with textContent, never
 * from HTML, so a card can only ever be text.
 */
import {
  matches,
  open,
  searchText,
  unlock,
  type Block,
  type Inline,
  type Recipe,
} from '../lib/space.ts';

const root = document.querySelector<HTMLElement>('[data-space]');
const gate = root?.querySelector<HTMLElement>('[data-gate]');
const form = root?.querySelector<HTMLFormElement>('form');
const field = root?.querySelector<HTMLInputElement>('input[name="code"]');
const keep = root?.querySelector<HTMLInputElement>('input[name="keep"]');
const button = root?.querySelector<HTMLButtonElement>('button[type="submit"]');
const status = root?.querySelector<HTMLElement>('[data-status]');
const book = root?.querySelector<HTMLElement>('[data-book]');

if (root && gate && form && field && keep && button && status && book) {
  const STORE = 'space-code';
  const salt = root.dataset.salt ?? '';
  const words = JSON.parse(root.dataset.words ?? '{}') as Record<string, string>;
  const say = (key: string) => words[key] ?? '';

  // Storage can be blocked (private mode): the space then simply asks again.
  const remembered = {
    get: () => {
      try {
        return localStorage.getItem(STORE);
      } catch {
        return null;
      }
    },
    set: (code: string | null) => {
      try {
        if (code === null) localStorage.removeItem(STORE);
        else localStorage.setItem(STORE, code);
      } catch {
        // Nothing to clean up.
      }
    },
  };

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className = '',
    ...children: (Node | string)[]
  ): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  };

  const rich = (parts: Inline[]) =>
    parts.map((part) => {
      if (typeof part === 'string') return part;
      if ('b' in part) return el('strong', '', part.b);
      const link = el('a', '', part.label);
      link.href = `#/${part.to}`;
      return link;
    });

  const block = (b: Block): HTMLElement => {
    switch (b.t) {
      case 'h2':
      case 'h3':
        return el(b.t, '', b.text);
      case 'p':
        return el('p', '', ...rich(b.text));
      case 'quote':
        return el('blockquote', '', ...rich(b.text));
      case 'ul':
      case 'ol':
        return el(b.t, '', ...b.items.map((item) => el('li', '', ...rich(item))));
      case 'table': {
        const [head = [], ...rows] = b.rows;
        const top = head.map((cell) => {
          const th = el('th', '', cell);
          th.scope = 'col';
          return th;
        });
        return el(
          'table',
          '',
          el('thead', '', el('tr', '', ...top)),
          el('tbody', '', ...rows.map((r) => el('tr', '', ...r.map((c) => el('td', '', c))))),
        );
      }
    }
  };

  /** One <section> per h2, so the ingredients can sit beside the steps on a wide screen. */
  const sections = (blocks: Block[]) => {
    const out: HTMLElement[] = [el('div', 'intro')];
    for (const b of blocks) {
      if (b.t === 'h2') {
        const name = /^ingrédients/i.test(b.text) ? 'ingredients' : '';
        out.push(el('section', name));
      }
      out.at(-1)?.append(block(b));
    }
    return out.filter((section) => section.childElementCount);
  };

  const showBook = (title: string, recipes: Recipe[]) => {
    const pageTitle = document.title;
    const index = new Map(recipes.map((r) => [r.slug, r]));
    let query = '';

    const list = () => {
      const heading = el('h1', '', title);
      heading.tabIndex = -1;
      const input = el('input');
      input.type = 'search';
      input.id = 'space-search';
      input.value = query;
      input.placeholder = say('example');
      const label = el('label', '', say('search'));
      label.htmlFor = input.id;
      const count = el('p', 'count');
      count.setAttribute('role', 'status');

      const groups = [...new Set(recipes.map((r) => r.category))].map((category) => {
        const rows = recipes
          .filter((r) => r.category === category)
          .map((r) => {
            const link = el('a', '', r.title);
            link.href = `#/${r.slug}`;
            const item = el('li', '', link);
            if (r.author && !r.title.includes(r.author)) item.append(el('span', 'by', r.author));
            return { item, text: searchText(r) };
          });
        const node = el(
          'section',
          'group',
          el('h2', '', category),
          el('ul', '', ...rows.map((r) => r.item)),
        );
        node.lang = 'fr';
        return { node, rows };
      });

      const filter = () => {
        query = input.value;
        let found = 0;
        for (const { node, rows } of groups) {
          let here = 0;
          for (const { item, text } of rows) {
            item.hidden = !matches(text, query);
            if (!item.hidden) here++;
          }
          node.hidden = here === 0;
          found += here;
        }
        const text = found === 0 ? 'none' : found === 1 ? 'one' : 'count';
        count.textContent = say(text).replace('{n}', String(found));
      };
      input.addEventListener('input', filter);
      filter();

      const leave = el('button', 'quiet', say('close'));
      leave.type = 'button';
      leave.addEventListener('click', () => {
        remembered.set(null);
        location.replace(location.pathname);
      });

      book.replaceChildren(
        heading,
        el('div', 'tools', el('div', 'field', label, input), leave),
        count,
        el('div', 'groups', ...groups.map((g) => g.node)),
      );
      return heading;
    };

    const page = (r: Recipe) => {
      const back = el('a', 'text-link', say('back'));
      back.href = '#/';
      const heading = el('h1', '', r.title);
      heading.tabIndex = -1;
      const facts = (
        [
          ['serves', r.serves],
          ['prep', r.prep],
          ['rest', r.rest],
          ['cook', r.cook],
          ['by', r.author],
          ['source', r.source],
        ] as const
      ).flatMap(([key, value]) => (value ? [el('dt', '', say(key)), el('dd', '', value)] : []));
      const print = el('button', 'quiet', say('print'));
      print.type = 'button';
      print.addEventListener('click', () => window.print());

      const parts = sections(r.blocks);
      const body = el('div', 'body', ...parts);
      // Two versions of a dish are read one after the other, not side by side.
      if (parts.filter((p) => p.tagName === 'SECTION')[0]?.className === 'ingredients') {
        body.classList.add('split');
      }
      const article = el('article', 'recipe', heading);
      article.lang = 'fr';
      if (r.status === 'à compléter') article.append(el('p', 'unfinished', say('unfinished')));
      article.append(el('dl', '', ...facts), body);
      book.replaceChildren(el('div', 'tools', back, print), article);
      return heading;
    };

    const show = (focus: boolean) => {
      const recipe = index.get(decodeURIComponent(location.hash.replace(/^#\/?/, '')));
      const heading = recipe ? page(recipe) : list();
      document.title = recipe ? `${recipe.title} | ${title}` : pageTitle;
      if (focus) {
        scrollTo({ top: 0, behavior: 'instant' });
        heading.focus({ preventScroll: true });
      }
    };
    addEventListener('hashchange', () => show(true));
    gate.hidden = true;
    book.hidden = false;
    show(true);
  };

  const enter = async (code: string, stay: boolean) => {
    button.disabled = true;
    delete status.dataset.state;
    status.textContent = say('opening');
    const fail = (key: string) => {
      status.textContent = say(key);
      status.dataset.state = 'error';
      button.disabled = false;
      field.focus();
    };
    try {
      const { id, key } = await unlock(code, salt);
      const response = await fetch(`/space/${id}.bin`);
      if (response.status === 404) {
        remembered.set(null);
        fail('wrong');
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const destination = await open(new Uint8Array(await response.arrayBuffer()), key);
      if (stay) remembered.set(code);
      if (destination.kind === 'link') {
        if (new URL(destination.url).protocol === 'https:') location.assign(destination.url);
        return;
      }
      status.textContent = '';
      button.disabled = false;
      showBook(destination.title, destination.recipes);
    } catch {
      fail('error');
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (field.value.trim()) void enter(field.value, keep.checked);
    else field.focus();
  });

  // A link shared with the family can carry the code after the #, which browsers never send to a server.
  const shared = /^#code=(.+)$/.exec(location.hash)?.[1];
  if (shared) history.replaceState(null, '', location.pathname);
  const code = shared ? decodeURIComponent(shared) : remembered.get();
  if (code) {
    field.value = code;
    void enter(code, !shared);
  }
}
