import test from 'node:test';
import assert from 'node:assert/strict';
import { run, storage } from './helpers.js';

function load(localStorage) {
  const theirs = { theirs: true };
  const document = { adoptedStyleSheets: [theirs] };
  class CSSStyleSheet { replaceSync(css) { this.css = css; } }
  run('kick-performance', { document, localStorage, CSSStyleSheet });
  return { document, theirs };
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
