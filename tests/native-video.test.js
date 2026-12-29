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
      currentTime: 100, duration: 600, preload: '', textTracks: [], currentSrc: '', src: '', networkState: 1,
      rect: { left: 0, top: 0, right: 800, bottom: 450, width: 800, height: 450 }, ...props,
    });
  }
  pause() { this.paused = true; }
  play() { this.paused = false; return Promise.resolve(); }
  load() { this.loads = (this.loads ?? 0) + 1; }
}

function load({ videos = [], stored, hidden = false, activation = { isActive: false }, firefox = false } = {}) {
  const window = new Target();
  if (firefox) window.mozInnerScreenX = 0;
  const document = Object.assign(new Target(), {
    hidden, fullscreenEnabled: true, fullscreenElement: null, querySelectorAll: () => videos,
  });
  const time = { now: 10000 };
  const store = stored === undefined ? {} : { volume: stored };
  run('better-native-video', {
    window, document, navigator: { userActivation: activation },
    Element: FakeElement, HTMLElement: FakeElement, HTMLVideoElement: Media, HTMLMediaElement: Media,
    GM_getValue: (k, d) => store[k] ?? d, GM_setValue: (k, v) => { store[k] = v; },
    requestAnimationFrame: () => {}, setTimeout, performance: { now: () => time.now },
  });
  const send = (type, props) => { const e = event(props); window.emit(type, e); return e; };
  const start = () => send('loadedmetadata', { target: new Media() });
  const key = (video, k, extra) => send('keydown', { key: k, target: video, ...extra });
  const wheel = (video, extra) => send('wheel', { target: video, deltaY: -100, clientX: 100, clientY: 440, ...extra });
  // A change made by the user on the native controls, some time after playback began.
  const userSets = (video, change) => { time.now += 1000; activation.isActive = true; Object.assign(video, change); send('volumechange', { target: video }); activation.isActive = false; };
  return { window, document, store, send, start, key, wheel, time, activation, userSets };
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
  assert.equal(p.window.listeners.keydown, undefined);
  p.send('play', { target: new FakeElement() });
  assert.equal(p.window.listeners.keydown, undefined);
  p.start(); p.start();
  assert.equal(p.window.listeners.keydown.length, 1);
});
