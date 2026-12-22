/** The door of the private space: opens a code, then goes to the address or the book it holds. */
import { open, unlock } from '../lib/space.ts';
import { openBook } from './recipe-book.ts';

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
  const messages = JSON.parse(root.dataset.messages ?? '{}') as Record<string, string>;
  const say = (key: string, values: Record<string, string | number> = {}) =>
    Object.entries(values).reduce(
      (text, [name, value]) => text.replace(`{${name}}`, String(value)),
      messages[key] ?? '',
    );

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

  const enter = async (code: string, stay: boolean) => {
    button.disabled = true;
    delete status.dataset.state;
    status.textContent = say('opening');
    const fail = (key: string) => {
      status.textContent = say(key);
      status.dataset.state = 'error';
      button.disabled = false;
      field.select();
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
      gate.hidden = true;
      book.hidden = false;
      openBook(book, destination, say, () => {
        remembered.set(null);
        location.replace(location.pathname);
      });
    } catch {
      fail('error');
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (field.value.trim()) void enter(field.value, keep.checked);
    else field.focus();
  });

  // A shared link can carry the code after the #, which browsers never send to a server.
  const shared = /^#code=(.+)$/.exec(location.hash)?.[1];
  if (shared) history.replaceState(null, '', location.pathname);
  const code = shared ? decodeURIComponent(shared) : remembered.get();
  if (code) {
    field.value = code;
    void enter(code, !shared);
  }
}
