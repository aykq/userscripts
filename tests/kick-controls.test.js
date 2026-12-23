import test from 'node:test';
import assert from 'node:assert/strict';
import { run, event, clock, Target, FakeElement } from './helpers.js';

const PLAYER = '#injected-embedded-channel-player-video';
const VOD = '/streamer/videos/01234567-89ab-cdef-0123-456789abcdef';

function load({ path = VOD, video = {}, volume = 50, group = true } = {}) {
  const t = clock();
  const window = new Target();
  const sets = [];
  const vid = new FakeElement({ currentTime: 100, duration: 3600, readyState: 4, muted: false, ...video });
  const slider = new FakeElement({ attrs: { 'aria-valuenow': String(volume) }, '__reactFiber$x': { return: { memoizedProps: { value: [volume], onValueChange: (v) => sets.push(v[0]) } } } });
  const button = new FakeElement();
  const box = new FakeElement();
  const volumeGroup = new FakeElement({ q: { '[role="slider"]': slider, button, ':scope > div': box } });
  const bar = new FakeElement({ rect: { left: 0, top: 500, right: 900, bottom: 510 } });
  const found = {
    [PLAYER]: new FakeElement(),
    [`${PLAYER} [class*="group/volume"]`]: group ? volumeGroup : null,
    [`${PLAYER} [class*="group/seekbar"]`]: bar,
  };
  const state = { video: vid, dialog: null };
  const document = Object.assign(new Target(), {
    head: new FakeElement(), body: new FakeElement(),
    getElementById: () => state.video,
    querySelector: (s) => (s.includes('dialog') ? state.dialog : found[s] ?? null),
    createElement: () => new FakeElement(),
  });
  const location = { pathname: path };
  run('kick-player-controls', {
    window, document, location, ...t, Element: FakeElement, HTMLElement: FakeElement,
    MutationObserver: class { observe() {} }, PointerEvent: class {}, MouseEvent: class {},
  });
  const inPlayer = new FakeElement({ ancestors: [PLAYER] });
  const key = (k, extra) => { const e = event({ key: k, target: new FakeElement(), ...extra }); window.emit('keydown', e); return e; };
  const wheel = (extra) => { const e = event({ target: inPlayer, deltaY: -100, clientX: 400, clientY: 200, ...extra }); window.emit('wheel', e); return e; };
  return { t, window, vid, state, sets, button, box, location, key, wheel, inPlayer };
}

test('VOD arrows seek 10 seconds once, merged', () => {
  const p = load();
  for (let i = 0; i < 3; i++) assert.ok(p.key('ArrowRight').stopped);
  assert.equal(p.vid.currentTime, 100);
  p.t.tick(150);
  assert.equal(p.vid.currentTime, 130);
  p.key('ArrowLeft');
  p.t.tick(150);
  assert.equal(p.vid.currentTime, 120);
});

test('a held arrow still moves at least every 400 ms', () => {
  const p = load();
  for (let i = 0; i < 6; i++) { p.key('ArrowRight'); p.t.tick(100); }
  assert.ok(p.vid.currentTime > 100);
});

test('seeking stays inside the video', () => {
  const p = load({ video: { currentTime: 4 } });
  p.key('ArrowLeft'); p.t.tick(200);
  assert.equal(p.vid.currentTime, 0);
  p.vid.currentTime = 3595;
  p.key('ArrowRight'); p.t.tick(200);
  assert.equal(p.vid.currentTime, 3599);
});

test('keys are left to the page when they are not for the player', () => {
  const input = new FakeElement({ tagName: 'INPUT' });
  const cases = [
    [load({ path: '/streamer' }), {}],
    [load(), { target: input }],
    [load(), { target: new FakeElement({ isContentEditable: true }) }],
    [load(), { ctrlKey: true }],
    [load(), { shiftKey: true }],
    [load(), { isTrusted: false }],
    [load({ video: { readyState: 0 } }), {}],
  ];
  const dialog = load();
  dialog.state.dialog = {};
  const gone = load();
  gone.state.video = null;
  for (const [p, extra] of [...cases, [dialog, {}], [gone, {}]]) {
    const e = p.key('ArrowRight', extra);
    p.t.tick(500);
    assert.equal(e.defaultPrevented, false);
    assert.equal(p.vid.currentTime, 100);
  }
});

test('a pending seek is dropped when the page leaves the VOD or swaps the video', () => {
  const a = load();
  a.key('ArrowRight');
  a.location.pathname = '/streamer';
  a.t.tick(200);
  assert.equal(a.vid.currentTime, 100);
  const b = load();
  b.key('ArrowRight');
  const next = new FakeElement({ currentTime: 7, duration: 100, readyState: 4 });
  b.state.video = next;
  b.t.tick(200);
  assert.equal(next.currentTime, 7);
});

test('M and middle click press the mute button; M without a player is ignored', () => {
  const p = load();
  p.key('m');
  p.window.emit('mousedown', event({ button: 1, target: p.inPlayer }));
  p.window.emit('mousedown', event({ button: 0, target: p.inPlayer }));
  p.window.emit('mousedown', event({ button: 1, target: new FakeElement() }));
  assert.equal(p.button.clicks, 2);
  assert.equal(load({ group: false }).key('m').defaultPrevented, false);
});

test('wheel changes volume in steps of 5, quick ticks accumulate', () => {
  const p = load({ volume: 52 });
  p.wheel(); p.wheel();
  assert.deepEqual(p.sets, [55, 60]);
  p.t.tick(500);
  p.wheel({ deltaY: 120 });
  assert.deepEqual(p.sets, [55, 60, 45]);
});

test('volume stays within 0 and 100', () => {
  const top = load({ volume: 100 });
  top.wheel();
  const bottom = load({ volume: 0 });
  bottom.wheel({ deltaY: 100 });
  assert.deepEqual([top.sets, bottom.sets], [[], []]);
});

test('small touchpad deltas add up to one step', () => {
  const p = load();
  for (let i = 0; i < 9; i++) p.wheel({ deltaY: -11 });
  assert.equal(p.sets.length, 0);
  p.wheel({ deltaY: -11 });
  assert.deepEqual(p.sets, [55]);
});

test('wheel while muted only unmutes upwards', () => {
  const p = load({ video: { muted: true } });
  p.wheel({ deltaY: 100 });
  assert.equal(p.button.clicks, undefined);
  p.wheel();
  assert.equal(p.button.clicks, 1);
  assert.deepEqual(p.sets, []);
});

test('wheel over the VOD timeline seeks 10, 30 with Shift', () => {
  const p = load();
  p.wheel({ clientY: 505 }); p.t.tick(200);
  assert.equal(p.vid.currentTime, 110);
  p.wheel({ clientY: 505, shiftKey: true, deltaY: 0, deltaX: 100 }); p.t.tick(200);
  assert.equal(p.vid.currentTime, 80);
  assert.deepEqual(p.sets, []);
});

test('wheel outside the player, over its menu, with Ctrl or Shift scrolls the page', () => {
  const p = load();
  for (const extra of [
    { target: new FakeElement() },
    { target: new FakeElement({ ancestors: [PLAYER, '[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]'] }) },
    { ctrlKey: true },
    { shiftKey: true },
  ]) assert.equal(p.wheel(extra).defaultPrevented, false);
  assert.deepEqual(p.sets, []);
});

test('the volume label shows the slider value, 0% when muted', () => {
  const p = load({ volume: 35 });
  assert.equal(p.box.getAttribute('data-volume'), '35%');
  p.vid.muted = true;
  p.window.emit('volumechange', event());
  assert.equal(p.box.getAttribute('data-volume'), '0%');
});
