// Just enough DOM for app.js and today.js to run under node --test.
export function el(props = {}) {
  const listeners = {};
  const kids = new Map();
  const { all = {}, ...rest } = props;
  return {
    textContent: '', innerHTML: '', value: '', hidden: false, disabled: false, title: '', tabIndex: 0,
    dataset: {}, attrs: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    dispatchEvent(ev) { for (const fn of listeners[ev.type] || []) fn(ev); },
    fire(type, ev = {}) { return Promise.all((listeners[type] || []).map((fn) => fn({ type, ...ev }))); },
    querySelector(sel) { if (!kids.has(sel)) kids.set(sel, el()); return kids.get(sel); },
    querySelectorAll(sel) { return all[sel] || []; },
    closest: () => null,
    ...rest,
  };
}

export function installGlobals({ document = el(), storage = new Map() } = {}) {
  const ls = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  document.visibilityState = 'visible';
  const g = {
    document, window: {}, localStorage: ls, CSS: { escape: (s) => String(s) },
    location: { hash: '', pathname: '/', search: '' }, history: { replaceState() {} },
    setInterval: () => 0, clearInterval: () => {},
  };
  for (const [k, v] of Object.entries(g)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  return document;
}

/** Let every pending promise and short timer run. */
export async function settle(rounds = 10) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 5));
}

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
