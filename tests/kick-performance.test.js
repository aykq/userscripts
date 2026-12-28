import test from 'node:test';
import assert from 'node:assert/strict';
import { event, FakeElement, run, storage, Target } from './helpers.js';

class Element extends FakeElement {
  closest(selector) { return this.control && selector.includes('button[data-slot="button"]') ? this : null; }
  dispatchEvent(e) { (this.received ??= []).push(e); return true; }
}

class MouseEvent {
  constructor(type, props) { Object.assign(this, event({ buttons: 0 }), props, { type }); }
}

function load(localStorage, { styles = [], rootStyle = '' } = {}) {
  const theirs = { theirs: true };
  const root = new Element({ attrs: { style: rootStyle } });
  const document = { adoptedStyleSheets: [theirs], documentElement: root, head: new Element(), querySelectorAll: () => styles };
  class CSSStyleSheet { replaceSync(css) { this.css = css; } }
  class MutationObserver { observe() {} }
  const window = new Target();
  run('kick-performance', { document, localStorage, CSSStyleSheet, MutationObserver, Element, HTMLStyleElement: Element, window });
  const fire = (type, props) => {
    const e = new MouseEvent(type, props);
    window.emit(type, e);
    return e;
  };
  return { document, theirs, root, fire };
}

test('turns ambient mode off in the format Kick stores it', () => {
  const s = storage({ ambient_mode_enabled: '{"state":{"isOn":true},"version":0}', other: '1' });
  load(s);
  assert.deepEqual(JSON.parse(s.data.ambient_mode_enabled), { state: { isOn: false }, version: 0 });
  assert.equal(s.data.other, '1');
});

test('adds its sheet after the page sheets', () => {
  const { document, theirs } = load(storage());
  assert.equal(document.adoptedStyleSheets[0], theirs);
  assert.match(document.adoptedStyleSheets[1].css, /backdrop-filter: none/);
});

test('still styles the page when storage throws', () => {
  const { document } = load({ setItem() { throw new Error('quota'); } });
  assert.equal(document.adoptedStyleSheets.length, 2);
});

test('hides every hover event on a player button, moves included', () => {
  const { fire } = load(storage());
  const button = new Element({ control: true });
  for (const type of ['pointerover', 'mouseover', 'pointermove', 'mousemove']) {
    assert.ok(fire(type, { target: button }).stopped, type);
    assert.ok(!fire(type, { target: new Element() }).stopped, type);
  }
});

test('leaves touch and the mouse events that follow it alone', () => {
  const { fire } = load(storage());
  const button = new Element({ control: true });
  assert.ok(!fire('pointerover', { target: button, pointerType: 'touch' }).stopped);
  assert.ok(!fire('mouseover', { target: button }).stopped);
});

test('reports leaving for a button as leaving for its parent', () => {
  const { fire } = load(storage());
  const parent = new Element();
  const button = new Element({ control: true, parentElement: parent });
  const outside = new Element();
  assert.ok(fire('pointerout', { target: outside, relatedTarget: button }).stopped);
  assert.equal(outside.received.length, 1);
  assert.equal(outside.received[0].relatedTarget, parent);
});

test("moves every Mo'Kick settings selector to data attributes", () => {
  const style = new Element({ textContent: ':root[style*="--ad: 1;"] a{} :root:not([style*="--ad: 1;"])[style*="--big: 2;"] b{}' });
  const { root } = load(storage(), { styles: [style], rootStyle: '--ad: 1; --big: 3;' });
  assert.equal(style.textContent, ':root[data-mk-ad="1"] a{} :root:not([data-mk-ad="1"])[data-mk-big="2"] b{}');
  assert.equal(root.getAttribute('data-mk-ad'), '1');
  assert.equal(root.getAttribute('data-mk-big'), '3');
});
