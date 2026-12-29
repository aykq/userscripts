import test from 'node:test';
import assert from 'node:assert/strict';
import { run, event, Target, FakeElement } from './helpers.js';

class Media extends FakeElement {
  static NETWORK_LOADING = 2;
  // Real media elements throw on a volume outside [0, 1].
  get volume() { return this.level ?? 1; }
  set volume(v) {
    if (!(v >= 0 && v <= 1)) throw new Error(`volume ${v}`);
    this.level = v;
  }
  constructor(props) {
    super({
      tagName: 'VIDEO', localName: 'video', controls: true, autoplay: false, paused: true, muted: false,
      playbackRate: 1, played: { length: 0 }, style: { setProperty(k, v) { this[k] = v; }, getPropertyValue(k) { return this[k] ?? ''; } }, currentTime: 100, duration: 600, preload: '', textTracks: [], currentSrc: '', src: '', networkState: 1,
      rect: { left: 0, top: 0, right: 800, bottom: 450, width: 800, height: 450 }, ...props,
    });
  }
  pause() { this.paused = true; }
  play() { this.paused = false; return Promise.resolve(); }
  load() { this.loads = (this.loads ?? 0) + 1; }
}

// Enough of an element for Firefox's speed button: a popover host with a button inside.
class Box extends FakeElement {
  isConnected = false;
  open = false;
  rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  append(...c) { for (const el of c) { el.isConnected = true; this.children.push(el); } }
  attachShadow() { this.root = new Box(); return this.root; }
  showPopover() { this.open = true; }
  hidePopover() { this.open = false; }
  matches() { return this.open; }
}

function load({ videos = [], stored, hidden = false, activation = { isActive: false }, firefox = false } = {}) {
  const window = Object.assign(new Target(), { innerHeight: 900 });
  const made = [];
  if (firefox) window.mozInnerScreenX = 0;
  const document = Object.assign(new Target(), {
    hidden, fullscreenEnabled: true, fullscreenElement: null, querySelectorAll: () => videos,
    documentElement: new Box(), createElement: () => { const el = new Box(); made.push(el); return el; },
  });
  const time = { now: 10000 };
  const store = stored === undefined ? {} : { volume: stored };
  run('better-native-video', {
    window, document, navigator: { userActivation: activation },
    Element: FakeElement, HTMLElement: FakeElement, HTMLVideoElement: Media, HTMLMediaElement: Media,
    GM_getValue: (k, d) => store[k] ?? d, GM_setValue: (k, v) => { store[k] = v; },
    requestAnimationFrame: () => {}, setTimeout: (fn, ms) => setTimeout(fn, ms).unref(), clearTimeout, setInterval: () => 1, clearInterval() {}, CSSStyleSheet: class { replaceSync() {} }, performance: { now: () => time.now },
  });
  const send = (type, props) => { const e = event(props); window.emit(type, e); return e; };
  const start = () => send('loadedmetadata', { target: new Media() });
  const key = (video, k, extra) => send('keydown', { key: k, target: video, ...extra });
  const wheel = (video, extra) => send('wheel', { target: video, deltaY: -100, clientX: 100, clientY: 440, ...extra });
  // A change made by the user on the native controls, some time after playback began.
  const userSets = (video, change) => { time.now += 1000; activation.isActive = true; Object.assign(video, change); send('volumechange', { target: video }); activation.isActive = false; };
  return { made, window, document, store, send, start, key, wheel, time, activation, userSets };
}

test('arrows seek 10 seconds, 30 with Shift, within the video', () => {
  const p = load(); p.start();
  const v = new Media();
  assert.ok(p.key(v, 'ArrowRight').defaultPrevented);
  assert.equal(v.currentTime, 110);
  p.key(v, 'ArrowLeft', { shiftKey: true });
  assert.equal(v.currentTime, 80);
  v.currentTime = 595; p.key(v, 'ArrowRight');
  assert.equal(v.currentTime, 600);
  v.currentTime = 3; p.key(v, 'ArrowLeft');
  assert.equal(v.currentTime, 0);
});

test('videos without native controls, shortcuts and non-video keys are untouched', () => {
  const p = load(); p.start();
  const custom = new Media({ controls: false });
  const v = new Media();
  for (const e of [p.key(custom, 'ArrowRight'), p.key(v, 'ArrowRight', { altKey: true }), p.key(v, 'a'),
    p.key(new FakeElement(), 'ArrowRight'), p.wheel(custom), p.wheel(v, { ctrlKey: true })]) assert.equal(e.defaultPrevented, false);
  assert.equal(v.currentTime, 100);
});

test('the wheel seeks over the timeline only, up is forward', () => {
  const p = load(); p.start();
  const v = new Media();
  assert.equal(p.wheel(v, { clientY: 200 }).defaultPrevented, false);
  assert.ok(p.wheel(v).defaultPrevented);
  assert.equal(v.currentTime, 110);
  p.wheel(v, { deltaY: 120 });
  assert.equal(v.currentTime, 100);
  p.wheel(v, { shiftKey: true, deltaY: 0, deltaX: -100 });
  assert.equal(v.currentTime, 130);
});

test('the wheel over the volume pill changes volume in 5% steps within 0 and 1', () => {
  const p = load(); p.start();
  const v = new Media({ volume: 0.98, muted: true });
  const at = { clientX: 650, clientY: 400 };
  p.wheel(v, at);
  assert.equal(v.volume, 1);
  assert.equal(v.muted, false);
  p.wheel(v, { ...at, deltaY: 100 });
  assert.equal(v.volume, 0.95);
  v.volume = 0.02; p.wheel(v, { ...at, deltaY: 100 });
  assert.equal(v.volume, 0);
  assert.equal(v.currentTime, 100);
});

test('a narrow Chromium player has no volume zone', () => {
  const p = load(); p.start();
  const v = new Media({ volume: 0.5, rect: { left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 } });
  assert.equal(p.wheel(v, { clientX: 150, clientY: 150 }).defaultPrevented, false);
  assert.equal(v.volume, 0.5);
});

test('autoplay is held back until the user acts', () => {
  const activation = { isActive: false };
  const p = load({ activation }); p.start();
  const v = new Media({ autoplay: true });
  p.send('loadstart', { target: v });
  assert.equal(v.autoplay, false);
  assert.equal(v.preload, 'auto');
  v.play(); p.send('play', { target: v });
  assert.equal(v.paused, true);
  activation.isActive = true;
  v.play(); p.send('play', { target: v });
  activation.isActive = false;
  v.play(); p.send('play', { target: v });
  assert.equal(v.paused, false);
});

test('a video already playing by itself is paused', () => {
  const v = new Media({ autoplay: true, paused: false });
  load({ videos: [v] });
  assert.equal(v.paused, true);
});

test('volume and mute are remembered and applied to the next video', () => {
  const p = load(); p.start();
  const a = new Media();
  p.send('loadstart', { target: a });
  p.userSets(a, { volume: 0.3, muted: true });
  const b = new Media();
  p.send('loadstart', { target: b });
  assert.deepEqual([b.volume, b.muted], [0.3, true]);
});

test('a corrupt remembered volume is replaced by the next change', () => {
  const p = load({ stored: { volume: 5, muted: false } }); p.start();
  const v = new Media({ autoplay: true });
  assert.throws(() => p.send('loadstart', { target: v }));
  assert.equal(v.autoplay, false);
  p.userSets(v, { volume: 0.6 });
  assert.equal(p.store.volume.volume, 0.6);
});

const ready = (p, props) => { const v = new Media(props); p.send('loadstart', { target: v }); return v; };

test('volume changes made by the site are not remembered', () => {
  const site = (v) => { v.volume = 0.2; v.muted = true; };
  for (const [name, act] of Object.entries({
    'on its own': (p, v) => { p.time.now += 9000; },
    'on a click elsewhere': (p, v) => { p.time.now += 9000; p.activation.isActive = true; v.focused = false; },
    'when the user presses play': (p, v) => { p.time.now += 9000; p.activation.isActive = true; p.send('play', { target: v }); p.time.now += 50; },
  })) {
    const p = load({ stored: { volume: 0.8, muted: false } }); p.start();
    const v = ready(p);
    act(p, v); site(v);
    p.send('volumechange', { target: v });
    assert.deepEqual(p.store.volume, { volume: 0.8, muted: false }, name);
  }
});

test('only what the user changed is remembered on a video the site turned down', () => {
  const p = load({ stored: { volume: 0.8, muted: false } }); p.start();
  const v = ready(p);
  v.volume = 0.2;
  p.send('volumechange', { target: v });
  p.userSets(v, { muted: true });
  assert.deepEqual(JSON.parse(JSON.stringify(p.store.volume)), { volume: 0.8, muted: true });
  p.userSets(v, { volume: 0.4 });
  assert.deepEqual(JSON.parse(JSON.stringify(p.store.volume)), { volume: 0.4, muted: true });
});

test('a slow drag on the slider is remembered to its end', () => {
  const p = load(); p.start();
  const v = ready(p);
  p.userSets(v, { volume: 0.9 });
  for (const volume of [0.7, 0.5, 0.3]) {
    p.time.now += 1200;
    v.volume = volume;
    p.send('volumechange', { target: v });
  }
  assert.equal(p.store.volume.volume, 0.3);
  p.time.now += 5000;
  v.volume = 0.1;
  p.send('volumechange', { target: v });
  assert.equal(p.store.volume.volume, 0.3);
});

test('the wheel over the volume pill is remembered', () => {
  const p = load({ stored: { volume: 0.5, muted: true } }); p.start();
  const v = ready(p);
  p.send('volumechange', { target: v });
  p.wheel(v, { clientX: 650, clientY: 400 });
  assert.deepEqual(JSON.parse(JSON.stringify(p.store.volume)), { volume: 0.55, muted: false });
});

const nextTask = () => new Promise((r) => setTimeout(r, 5));

test('the three-dot menu keeps the focus, other controls hand it back', async () => {
  const p = load(); p.start();
  const v = ready(p, { selectors: [] });
  let moved = 0;
  v.blur = () => { moved++; };
  const focusAt = async (clientX, clientY) => { p.send('mousemove', { target: v, clientX, clientY }); p.send('focusin', { target: v }); await nextTask(); };
  await focusAt(776, 402);
  assert.equal(moved, 0);
  p.send('ratechange', { target: v });
  await nextTask();
  assert.equal(moved, 1, 'after a speed is picked in the menu');
  await focusAt(400, 430);
  assert.equal(moved, 2);
});

const speedLabel = (v) => v.style.getPropertyValue('--bnv-speed');

test('the speed label is there without the mouse, and the wheel over it sets the speed', () => {
  const v = new Media();
  const p = load({ videos: [v] }); p.start();
  assert.deepEqual([v.getAttribute('data-bnv-speed'), speedLabel(v)], ['48', '"1x"']);
  const at = { clientX: 680, clientY: 402 };
  assert.ok(p.wheel(v, at).defaultPrevented);
  p.send('ratechange', { target: v });
  assert.deepEqual([v.playbackRate, speedLabel(v)], [1.25, '"1.25x"']);
  for (let i = 0; i < 20; i++) p.wheel(v, at);
  assert.equal(v.playbackRate, 4);
  for (let i = 0; i < 20; i++) p.wheel(v, { ...at, deltaY: 100 });
  assert.equal(v.playbackRate, 0.25);
  assert.ok(p.send('click', { target: v, ...at }).defaultPrevented, 'the video does not play or pause');
  assert.equal(v.playbackRate, 1);
  assert.equal(p.send('click', { target: v, clientX: 400, clientY: 200 }).defaultPrevented, false);
  p.send('pointerdown', { target: v, ...at });
  assert.ok(p.send('click', { target: v, clientX: 400, clientY: 200 }).defaultPrevented, 'pressed on the speed, let go beside it');
  assert.deepEqual([v.currentTime, v.volume], [100, 1]);
});

test('the speed label is highlighted only under the mouse', () => {
  const p = load(); p.start();
  const v = new Media();
  const lit = (clientX) => { p.send('mousemove', { target: v, clientX, clientY: 402 }); return v.hasAttribute('data-bnv-speed-hover'); };
  assert.deepEqual([600, 680, 730].map(lit), [false, true, false]);
  lit(680);
  p.document.emit('mouseleave', event());
  assert.equal(v.hasAttribute('data-bnv-speed-hover'), false);
});

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('Firefox: the wheel over the speed button sets the speed, a click goes back to 1x', () => {
  const p = load({ firefox: true }); p.start();
  const v = ready(p, { isConnected: true });
  p.send('mousemove', { target: v, clientX: 300, clientY: 200 });
  const [host, button] = p.made;
  assert.deepEqual([host.open, button.textContent, host.style.left], [true, '1x', '743px']);
  const on = { target: host, path: [host] };
  assert.ok(p.send('wheel', { ...on, deltaY: -100 }).defaultPrevented);
  v.emit('ratechange', event());
  assert.deepEqual([v.playbackRate, button.textContent], [1.25, '1.25x']);
  p.send('click', on);
  assert.equal(v.playbackRate, 1);
});

test('Firefox: the speed button fades out as soon as the mouse leaves', async () => {
  const p = load({ firefox: true }); p.start();
  const v = ready(p, { isConnected: true });
  const over = () => p.send('mousemove', { target: v, clientX: 300, clientY: 200 });
  const away = () => p.send('mousemove', { target: new FakeElement(), clientX: 900, clientY: 200 });
  over();
  const [host, button] = p.made;
  assert.equal(button.style.opacity, '1');
  away();
  assert.deepEqual([button.style.opacity, host.open], ['0', true]);
  await pause(60);
  over();
  await pause(200);
  assert.deepEqual([button.style.opacity, host.open], ['1', true], 'coming back in time keeps it');
  p.document.emit('mouseleave', event());
  assert.equal(button.style.opacity, '0');
  await pause(200);
  assert.equal(host.open, false);
  over(); away();
  p.document.emit('fullscreenchange', event());
  assert.equal(host.open, false, 'no fade into fullscreen');
});

test('large players: every zone follows the bigger buttons', () => {
  const p = load(); p.start();
  const v = ready(p, { playbackRate: 1, isConnected: true, volume: 0.5, rect: { left: 0, top: 0, right: 1920, bottom: 880, width: 1920, height: 880 } });
  const at = (fromRight) => ({ clientX: 1920 - fromRight, clientY: 880 - 56 });
  p.send('mousemove', { target: v, ...at(900) });
  assert.equal(v.getAttribute('data-bnv-speed'), '64');
  p.wheel(v, at(240));
  assert.deepEqual([v.volume, v.playbackRate, v.currentTime], [0.55, 1, 100]);
  p.wheel(v, at(176));
  assert.deepEqual([v.volume, v.playbackRate], [0.55, 1.25]);
  assert.equal(p.wheel(v, at(110)).defaultPrevented, false, 'the fullscreen button is neither');
});

test('Firefox: in fullscreen the speed button is worked by position', () => {
  const p = load({ firefox: true }); p.start();
  const v = ready(p, { isConnected: true });
  const at = (clientX) => ({ target: v, clientX, clientY: 390 });
  p.document.fullscreenElement = v;
  p.send('mousemove', at(300));
  const [host, button] = p.made;
  const plain = button.style.backgroundColor;
  host.rect = { left: 743, top: 370, right: 791, bottom: 406, width: 48, height: 36 };
  p.send('mousemove', at(760));
  assert.notEqual(button.style.backgroundColor, plain);
  p.send('wheel', { ...at(760), deltaY: -100 });
  assert.equal(v.playbackRate, 1.25);
});

test('videos with their own controls and narrow players get no speed label', () => {
  const narrow = { rect: { left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300 } };
  for (const firefox of [false, true]) {
    for (const props of [{ controls: false }, narrow]) {
      const v = new Media({ isConnected: true, ...props });
      const p = load({ videos: [v], firefox }); p.start();
      p.send('mousemove', { target: v, clientX: 10, clientY: 10 });
      assert.equal(v.hasAttribute('data-bnv-speed'), false);
      assert.notEqual(p.made[0]?.open, true);
    }
  }
});

test('Firefox: the wheel over its volume slider changes volume, not position', () => {
  const p = load({ firefox: true }); p.start();
  const v = new Media({ volume: 0.5 });
  p.wheel(v, { clientX: 700, clientY: 430 });
  assert.deepEqual([v.volume, v.currentTime], [0.55, 100]);
  p.wheel(v, { clientX: 100, clientY: 430 });
  assert.deepEqual([v.volume, v.currentTime], [0.55, 110]);
});

test('custom players neither receive nor overwrite the remembered volume', () => {
  const p = load({ stored: { volume: 0.2, muted: false } });
  const custom = new Media({ controls: false, volume: 0.7 });
  p.send('loadstart', { target: custom });
  p.send('volumechange', { target: custom });
  assert.equal(custom.volume, 0.7);
  assert.equal(p.store.volume.volume, 0.2);
});

test('a background tab parks its video and restores it when shown', () => {
  const v = new Media({ src: 'https://a.test/v.mp4', attrs: { src: 'x', preload: 'metadata' }, autoplay: false, currentTime: 42, networkState: 2 });
  const p = load({ videos: [v], hidden: true });
  assert.equal(v.hasAttribute('src'), false);
  assert.equal(v.preload, 'none');
  v.src = ''; v.currentTime = 0;
  p.document.hidden = false;
  p.document.emit('visibilitychange', event());
  assert.deepEqual([v.src, v.currentTime, v.getAttribute('preload'), v.paused], ['https://a.test/v.mp4', 42, 'metadata', true]);
});

test('blob sources and <source> lists are not parked', () => {
  const blob = new Media({ src: 'blob:https://a.test/1', networkState: 2, attrs: { src: 'x' } });
  const listed = new Media({ currentSrc: 'https://a.test/v.mp4', networkState: 2, q: { source: {} } });
  load({ videos: [blob, listed], hidden: true });
  assert.equal(blob.hasAttribute('src'), true);
  assert.equal(listed.loads, undefined);
});

test('media-chrome: wheel seeks on the time range and changes volume on mute button', () => {
  const p = load(); p.start();
  const media = new Media({ volume: 0.5 });
  const controller = new FakeElement({ localName: 'media-controller', q: { '[slot="media"]': media } });
  const over = (localName) => [new FakeElement({ localName }), controller];
  p.wheel(media, { path: over('media-time-range') });
  p.wheel(media, { path: over('media-mute-button') });
  assert.deepEqual([media.currentTime, media.volume], [110, 0.55]);
  assert.equal(p.wheel(media, { path: over('div'), clientY: 10 }).defaultPrevented, false);
});

test('the remembered volume and the autoplay block apply to the same video', () => {
  const p = load({ stored: { volume: 0.4, muted: false } });
  const v = new Media({ autoplay: true });
  p.send('loadstart', { target: v });
  assert.deepEqual([v.volume, v.autoplay], [0.4, false]);
});

test('nothing is installed on a page without media', () => {
  const p = load();
  assert.equal(p.window.listeners.wheel, undefined);
  p.send('play', { target: new FakeElement() });
  assert.equal(p.window.listeners.wheel, undefined);
  p.start(); p.start();
  assert.equal(p.window.listeners.wheel.length, 1);
});
