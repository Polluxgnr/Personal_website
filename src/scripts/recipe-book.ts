/**
 * The recipe book of the private space: a table of contents with search, and
 * one page per recipe where you scale quantities, tick what is done and start
 * timers. Everything is built with textContent, so a card can only be text.
 */
import { clock, durations, scaleText } from '../lib/quantity.ts';
import {
  matches,
  searchText,
  type Block,
  type Destination,
  type Inline,
  type Recipe,
} from '../lib/space.ts';

type Say = (key: string, values?: Record<string, string | number>) => string;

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

const action = (className: string, label: string, onClick: () => void) => {
  const button = el('button', className, label);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
};

const link = (className: string, href: string, ...children: (Node | string)[]) => {
  const a = el('a', className, ...children);
  a.href = href;
  return a;
};

/** Timers outlive the recipe that started them, so several dishes can cook at once. */
function timerBar(say: Say) {
  const list = el('ul', 'timers');
  list.setAttribute('aria-label', say('timers'));
  const news = el('p', 'visually-hidden');
  news.setAttribute('role', 'status');
  const running = new Map<HTMLElement, { end: number; show: HTMLElement; name: string }>();
  let sound: AudioContext | undefined;
  let lock: WakeLockSentinel | undefined;
  let ticking = 0;

  /** A phone that falls asleep would stop the timer, so its screen stays on while one runs. */
  const stayAwake = async () => {
    try {
      if (running.size && document.visibilityState === 'visible') {
        lock ??= await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => (lock = undefined));
      } else {
        await lock?.release();
      }
    } catch {
      // Not supported, or refused to save battery: the timer still runs.
    }
  };
  document.addEventListener('visibilitychange', () => void stayAwake());

  const ring = () => {
    if (!sound) return;
    for (const at of [0, 0.35, 0.7]) {
      const tone = sound.createOscillator();
      const volume = sound.createGain();
      const start = sound.currentTime + at;
      tone.frequency.value = 880;
      volume.gain.setValueAtTime(0.25, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.3);
      tone.connect(volume).connect(sound.destination);
      tone.start(start);
      tone.stop(start + 0.3);
    }
  };

  const tick = () => {
    for (const [item, timer] of running) {
      const left = Math.ceil((timer.end - Date.now()) / 1000);
      timer.show.textContent = left > 0 ? clock(left) : say('done');
      if (left > 0) continue;
      running.delete(item);
      item.dataset.done = '';
      news.textContent = `${timer.name}: ${say('done')}`;
      ring();
    }
    if (!running.size) {
      clearInterval(ticking);
      ticking = 0;
      void stayAwake();
    }
  };

  const start = (name: string, seconds: number) => {
    // Browsers allow sound only from a click, and this is one.
    sound ??= new AudioContext();
    void sound.resume();
    const show = el('strong', '');
    const item = el('li', '', show, el('span', '', name));
    const stop = action('quiet', say('stop'), () => {
      running.delete(item);
      item.remove();
      void stayAwake();
    });
    stop.setAttribute('aria-label', `${say('stop')}: ${name}`);
    item.append(stop);
    list.append(item);
    running.set(item, { end: Date.now() + seconds * 1000, show, name });
    ticking ||= window.setInterval(tick, 250);
    tick();
    void stayAwake();
  };
  return { nodes: [list, news], start };
}

export function openBook(
  book: HTMLElement,
  { title, recipes }: Extract<Destination, { kind: 'recipes' }>,
  say: Say,
  onClose: () => void,
) {
  const pageTitle = document.title;
  const index = new Map(recipes.map((recipe) => [recipe.slug, recipe]));
  const view = el('div');
  const timers = timerBar(say);
  book.replaceChildren(view, ...timers.nodes);

  // What the reader did, kept until the page is closed.
  const factors = new Map<string, number>();
  const ticked = new Set<string>();
  let query = '';
  let kept = 'all';
  let listScroll = 0;

  const contents = () => {
    const heading = el('h1', '', title);
    const search = el('input');
    search.type = 'search';
    search.id = 'space-search';
    search.value = query;
    search.placeholder = say('example');
    const label = el('label', '', say('search'));
    label.htmlFor = search.id;
    const count = el('p', 'count');
    count.setAttribute('role', 'status');

    // "Plats – poissons" is the part "poissons" of the course "Plats".
    const courses = new Map<string, Map<string, Recipe[]>>();
    for (const recipe of recipes) {
      const [course = '', part = ''] = recipe.category.split(' – ');
      const parts = courses.get(course) ?? new Map<string, Recipe[]>();
      parts.set(part, [...(parts.get(part) ?? []), recipe]);
      courses.set(course, parts);
    }

    const groups = [...courses].map(([course, parts], i) => {
      const name = el('h2', '', course);
      name.tabIndex = -1;
      const rows: { item: HTMLElement; recipe: Recipe; text: string }[] = [];
      /** Run after a search, to follow what is left of each group of versions. */
      const settle: (() => void)[] = [];
      const lists = [...parts].map(([part, those]) => {
        const items: HTMLElement[] = [];
        const add = (recipe: Recipe, name: string, by = '') => {
          const row = link('', `#/${recipe.slug}`, el('span', 'name', name));
          if (by) row.append(el('span', 'by', by));
          const item = el('li', '', row);
          rows.push({ item, recipe, text: searchText(recipe) });
          return item;
        };
        for (const recipe of those) {
          const versions = those.filter((r) => r.group && r.group === recipe.group);
          if (versions.length < 2) {
            const by = recipe.author && !recipe.title.includes(recipe.author) ? recipe.author : '';
            items.push(add(recipe, recipe.title, recipe.book ? say('fromBook') : by));
          } else if (versions[0] === recipe) {
            // Similar recipes take one line: the name they share, then each version.
            const number = el('span', 'by');
            const head = link('', '', el('span', 'name', recipe.group ?? ''), number);
            const each = versions.map((r) => ({ r, item: add(r, r.variant ?? r.title) }));
            const item = el('li', 'versions', head, el('ul', '', ...each.map((v) => v.item)));
            settle.push(() => {
              const shown = each.filter((v) => !v.item.hidden);
              item.hidden = !shown[0];
              head.href = `#/${shown[0]?.r.slug}`;
              number.textContent = say(shown.length === 1 ? 'version' : 'versions', {
                n: shown.length,
              });
            });
            items.push(item);
          }
        }
        const block = el('div', 'part', el('ul', '', ...items));
        if (part) block.prepend(el('h3', '', part.charAt(0).toUpperCase() + part.slice(1)));
        return { block, items };
      });
      const node = el('section', 'course', name, ...lists.map((l) => l.block));
      node.lang = 'fr';
      node.id = `course-${i}`;
      const number = el('span', 'number');
      const jump = action('', '', () => {
        node.scrollIntoView();
        name.focus({ preventScroll: true });
      });
      jump.append(el('span', '', course), number);
      return { node, rows, settle, lists, jump, number };
    });

    const visible = () => groups.flatMap((g) => g.rows).filter((r) => !r.item.hidden);
    const filter = () => {
      query = search.value;
      for (const { node, rows, settle, lists, jump, number } of groups) {
        for (const { item, recipe, text } of rows) {
          const wanted = kept === 'all' || (kept === 'book') === Boolean(recipe.book);
          item.hidden = !wanted || !matches(text, query);
        }
        for (const update of settle) update();
        for (const { block, items } of lists) block.hidden = items.every((i) => i.hidden);
        const here = rows.filter((r) => !r.item.hidden).length;
        node.hidden = here === 0;
        jump.disabled = here === 0;
        number.textContent = String(here);
      }
      const found = visible().length;
      count.textContent = say(found === 0 ? 'none' : found === 1 ? 'one' : 'count', { n: found });
      surprise.disabled = found === 0;
    };
    search.addEventListener('input', filter);

    const surprise = action('button', say('random'), () => {
      const all = visible();
      const pick = all[Math.floor(Math.random() * all.length)];
      if (pick) location.hash = `#/${pick.recipe.slug}`;
    });

    const origins = el('div', 'choice');
    origins.setAttribute('role', 'group');
    origins.setAttribute('aria-label', say('origin'));
    if (recipes.some((r) => r.book)) {
      const choices = ['all', 'family', 'book'].map((value) => {
        const button = action('', say(`origin-${value}`), () => {
          kept = value;
          for (const c of choices) c.setAttribute('aria-pressed', String(c === button));
          filter();
        });
        button.setAttribute('aria-pressed', String(value === kept));
        return button;
      });
      origins.append(...choices);
    }

    const summary = el('nav', 'summary', ...groups.map((g) => g.jump));
    summary.setAttribute('aria-label', say('contents'));
    // The course being read is marked in the table of contents.
    const seen = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const group = groups.find((g) => g.node === target);
          if (!group) continue;
          if (isIntersecting) {
            group.jump.setAttribute('aria-current', 'true');
            summary.scrollTo({ left: group.jump.offsetLeft - 20 });
          } else group.jump.removeAttribute('aria-current');
        }
      },
      { rootMargin: '-30% 0px -69% 0px' },
    );
    for (const { node } of groups) seen.observe(node);

    filter();
    view.replaceChildren(
      heading,
      el('div', 'panel', el('div', 'field', label, search), surprise, origins, count),
      el('div', 'library', summary, el('div', 'courses', ...groups.map((g) => g.node))),
      action('quiet leave', say('close'), onClose),
    );
    return heading;
  };

  const page = (recipe: Recipe) => {
    const key = (kind: string, n: number) => `${recipe.slug}/${kind}/${n}`;
    const scaled: (() => void)[] = [];
    const factor = () => factors.get(recipe.slug) ?? 1;

    /** Text that follows the number of portions. */
    const quantity = (text: string) => {
      const node = document.createTextNode(text);
      if (scaleText(text, 2) !== text) {
        scaled.push(() => (node.data = scaleText(text, factor())));
      }
      return node;
    };
    const rich = (parts: Inline[], text: (t: string) => (Node | string)[]) =>
      parts.flatMap((part) => {
        if (typeof part === 'string') return text(part);
        if ('b' in part) return [el('strong', '', part.b)];
        return [link('', `#/${part.to}`, part.label)];
      });
    const plain = (t: string) => [t];
    const timed = (step: number) => (text: string) =>
      durations(text).map((part) => {
        if (typeof part === 'string') return part;
        const button = action('time', part.text, () =>
          timers.start(`${recipe.title}, ${say('step', { n: step })}`, part.seconds),
        );
        button.setAttribute('aria-label', say('start', { time: part.text }));
        return button;
      });

    let boxes = 0;
    const ingredients = (items: Inline[][]) =>
      el(
        'ul',
        'ticks',
        ...items.map((item) => {
          const id = key('ingredient', boxes++);
          const box = el('input');
          box.type = 'checkbox';
          box.checked = ticked.has(id);
          box.addEventListener('change', () => (box.checked ? ticked.add(id) : ticked.delete(id)));
          return el(
            'li',
            '',
            el('label', '', box, el('span', '', ...rich(item, (t) => [quantity(t)]))),
          );
        }),
      );

    let steps = 0;
    const method = (items: Inline[][]) =>
      el(
        'ol',
        'steps',
        ...items.map((item, i) => {
          const id = key('step', steps++);
          const done = action('step', String(i + 1), () => {
            if (!ticked.delete(id)) ticked.add(id);
            done.setAttribute('aria-pressed', String(ticked.has(id)));
          });
          done.setAttribute('aria-pressed', String(ticked.has(id)));
          done.setAttribute('aria-label', say('stepDone', { n: i + 1 }));
          return el('li', '', done, el('p', '', ...rich(item, timed(i + 1))));
        }),
      );

    const block = (b: Block, inIngredients: boolean): HTMLElement => {
      switch (b.t) {
        case 'h2':
        case 'h3':
          return el(b.t, '', b.text);
        case 'p':
          return el('p', '', ...rich(b.text, plain));
        case 'quote':
          return el('blockquote', '', ...rich(b.text, plain));
        case 'group':
          return el('div', 'group', el('p', 'label', quantity(b.label)), ingredients(b.items));
        case 'ul':
          if (inIngredients) return ingredients(b.items);
          return el('ul', '', ...b.items.map((item) => el('li', '', ...rich(item, plain))));
        case 'ol':
          return method(b.items);
        case 'table': {
          const [head = [], ...rows] = b.rows;
          const top = head.map((cell) => {
            const th = el(cell ? 'th' : 'td', '', cell);
            if (cell) th.setAttribute('scope', 'col');
            return th;
          });
          const cells = (row: string[]) => row.map((c) => el('td', '', quantity(c)));
          return el(
            'table',
            '',
            el('thead', '', el('tr', '', ...top)),
            el('tbody', '', ...rows.map((r) => el('tr', '', ...cells(r)))),
          );
        }
      }
    };

    // One section per heading; ingredients then sit beside the steps that use them.
    const sections: { kind: string; node: HTMLElement }[] = [];
    let kind = 'intro';
    for (const b of recipe.blocks) {
      if (b.t === 'h2' || b.t === 'h3') {
        kind = /^ingrédients/i.test(b.text)
          ? 'ingredients'
          : /^étapes/i.test(b.text)
            ? 'method'
            : 'notes';
        sections.push({ kind, node: el('section', kind) });
      } else if (!sections.length) {
        sections.push({ kind, node: el('div', kind) });
      }
      sections.at(-1)?.node.append(block(b, kind === 'ingredients'));
    }
    const body = el('div', 'body');
    sections.forEach(({ kind: own, node }, i) => {
      if (own === 'ingredients' && sections[i + 1]?.kind === 'method') {
        body.append(el('div', 'pair', node));
      } else if (own === 'method' && sections[i - 1]?.kind === 'ingredients') {
        body.lastElementChild?.append(node);
      } else {
        body.append(node);
      }
    });

    const heading = el('h1', '', recipe.title);
    const facts = (
      [
        ['serves', recipe.serves],
        ['prep', recipe.prep],
        ['rest', recipe.rest],
        ['cook', recipe.cook],
        ['time', recipe.time],
        ['by', recipe.author],
        ['source', recipe.source],
      ] as const
    ).flatMap(([name, value]) =>
      value
        ? [
            el(
              'div',
              '',
              el('dt', '', say(name)),
              el('dd', '', name === 'serves' && scaled.length ? quantity(value) : value),
            ),
          ]
        : [],
    );

    const article = el('article', 'recipe', heading);
    article.lang = 'fr';
    if (recipe.status === 'à compléter') {
      article.append(el('p', 'unfinished', say('unfinished')));
    }
    article.append(el('dl', '', ...facts));

    if (scaled.length) {
      const note = el('p', 'note', say('stepsKeep'));
      const update = () => {
        for (const change of scaled) change();
        note.hidden = factor() === 1;
      };
      const choices = [0.5, 1, 2, 3].map((value) => {
        const button = action('', value === 0.5 ? '× ½' : `× ${value}`, () => {
          factors.set(recipe.slug, value);
          for (const c of choices) c.setAttribute('aria-pressed', String(c === button));
          update();
        });
        button.setAttribute('aria-pressed', String(value === factor()));
        return button;
      });
      const portions = el('div', 'choice', ...choices);
      portions.setAttribute('role', 'group');
      portions.setAttribute('aria-label', say('quantities'));
      article.append(el('div', 'scale', el('span', '', say('quantities')), portions, note));
      update();
    }
    article.append(body);

    const at = recipes.indexOf(recipe);
    const near = el('nav', 'near');
    near.setAttribute('aria-label', say('near'));
    for (const [name, other] of [
      ['previous', recipes[at - 1]],
      ['next', recipes[at + 1]],
    ] as const) {
      if (!other) continue;
      near.append(
        link(name, `#/${other.slug}`, el('span', '', say(name)), el('strong', '', other.title)),
      );
    }

    const versions = recipes.filter((r) => r.group && r.group === recipe.group);
    const variants = el('nav', 'variants');
    if (versions.length > 1) {
      variants.lang = 'fr';
      variants.setAttribute('aria-label', say('variants', { name: recipe.group ?? '' }));
      variants.append(
        el('p', '', recipe.group ?? ''),
        ...versions.map((r) => {
          const tab = link('', `#/${r.slug}`, r.variant ?? r.title);
          if (r === recipe) tab.setAttribute('aria-current', 'page');
          return tab;
        }),
      );
    } else variants.hidden = true;

    view.replaceChildren(
      el(
        'div',
        'tools',
        link('text-link', '#/', say('back')),
        action('quiet', say('print'), () => print()),
      ),
      variants,
      article,
      near,
    );
    return heading;
  };

  let current = '';
  const show = (first = false) => {
    const slug = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    const recipe = index.get(slug);
    if (!current && !first) listScroll = scrollY;
    const row = view.querySelector<HTMLElement>(`.library a[href="#/${CSS.escape(slug)}"] .name`);
    const from = current;
    const place = scrollY;
    const change = () => {
      if (row) row.style.viewTransitionName = '';
      const heading = recipe ? page(recipe) : contents();
      heading.tabIndex = -1;
      if (recipe) heading.style.viewTransitionName = 'recipe';
      const back = !recipe && from;
      const before = index.get(from)?.group;
      const sibling = Boolean(recipe?.group && recipe.group === before);
      const last = back && view.querySelector<HTMLElement>(`.library a[href="#/${from}"]`);
      document.title = recipe ? `${recipe.title} | ${title}` : pageTitle;
      // Going from one version to another, the page stays where it was.
      const top = sibling ? place : back ? listScroll : 0;
      const tab = sibling && view.querySelector<HTMLElement>('.variants [aria-current]');
      scrollTo({ top, behavior: 'instant' });
      (tab || last || heading).focus({ preventScroll: true });
      current = recipe ? slug : '';
    };
    // The title travels from the list to its page, like the projects of this site.
    if (first || !document.startViewTransition) change();
    else {
      if (row) row.style.viewTransitionName = 'recipe';
      // A quick second click, or a turned phone, cuts the animation short: nothing to report.
      document.startViewTransition(change).ready.catch(() => undefined);
    }
  };
  addEventListener('hashchange', () => show());
  show(true);
}
