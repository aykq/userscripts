import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const source = (name) => readFileSync(new URL(`../scripts/${name}.user.js`, import.meta.url), 'utf8');

export function header(name) {
  const meta = {};
  for (const [, key, value] of source(name).matchAll(/^\/\/ @(\S+)[ \t]*(.*)$/gm)) (meta[key] ??= []).push(value.trim());
  return meta;
}

// Browser match-pattern rules, enough for the patterns these headers use.
export function matches(pattern, url) {
  const [, scheme, host, path] = pattern.match(/^(\*|https?|file):\/\/([^/]*)(\/.*)$/);
  const u = new URL(url);
  const proto = u.protocol.slice(0, -1);
  if (scheme === '*' ? !/^https?$/.test(proto) : scheme !== proto) return false;
  const hostOk = host === '*' || host === u.hostname || (host.startsWith('*.') && `.${u.hostname}`.endsWith(host.slice(1)));
  const glob = new RegExp(`^${path.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return hostOk && glob.test(u.pathname + u.search);
}

export class Target {
  listeners = {};
  addEventListener(type, fn, options) {
    (this.listeners[type] ??= []).push({ fn, once: !!options?.once });
  }
  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l.fn !== fn);
  }
  emit(type, event) {
    for (const l of [...(this.listeners[type] ?? [])]) {
      if (l.once) this.removeEventListener(type, l.fn);
      l.fn.call(this, event);
    }
  }
}

export class FakeElement extends Target {
  constructor(props = {}) {
    super();
    Object.assign(this, {
      q: {}, ancestors: [], selectors: [], children: [], style: {}, dataset: {}, attrs: {},
      tagName: 'DIV', localName: 'div', isContentEditable: false, textContent: '',
      rect: { left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600 },
    }, props);
  }
  querySelector(selector) { return this.q[selector] ?? null; }
  querySelectorAll(selector) { return [this.q[selector] ?? []].flat(); }
  matches(selector) { return this.selectors.includes(selector); }
  closest(selector) { return this.ancestors.includes(selector) ? this : null; }
  getBoundingClientRect() { return this.rect; }
  appendChild(child) { this.children.push(child); child.parent = this; child.parentElement = this; return child; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  getRootNode() { return { activeElement: this.focused === false ? null : this }; }
  dispatchEvent() { return true; }
  blur() {}
  focus() {}
  click() { this.clicks = (this.clicks ?? 0) + 1; }
}

export function storage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}

export function clock() {
  let now = 1000;
  let id = 0;
  const timers = new Map();
  const add = (fn, ms, every) => { timers.set(++id, { fn, at: now + ms, every }); return id; };
  return {
    performance: { now: () => now },
    setTimeout: (fn, ms = 0) => add(fn, ms),
    setInterval: (fn, ms) => add(fn, ms, ms),
    clearTimeout: (i) => timers.delete(i),
    clearInterval: (i) => timers.delete(i),
    timers,
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [key, t] = due;
        now = t.at;
        if (t.every) t.at += t.every;
        else timers.delete(key);
        t.fn();
      }
      now = end;
    },
  };
}

export function run(name, globals) {
  const context = vm.createContext(globals);
  context.window ??= context;
  context.top ??= context.window;
  vm.runInContext(source(name), context, { filename: `${name}.user.js` });
  return context;
}

export function event(props = {}) {
  return {
    defaultPrevented: false, stopped: false, isTrusted: true, button: 0, deltaY: 0, deltaX: 0, deltaMode: 0,
    clientX: 0, clientY: 0, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stopped = true; },
    composedPath() { return this.path ?? [this.target]; },
    ...props,
  };
}

export const flush = () => new Promise((r) => setImmediate(r));
