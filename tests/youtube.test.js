import test from 'node:test';
import assert from 'node:assert/strict';
import { run, event, clock, storage, flush, Target, FakeElement } from './helpers.js';

class Media extends FakeElement {
  paused = true;
  currentTime = 0;
  playbackRate = 1;
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}

function load({ gm = {}, local = storage(), session = storage(), player = true, cookie = '', now = 0 } = {}) {
  const t = clock();
  const window = new Target();
  window.top = window;
  class HTMLMediaElement extends Media {}
  HTMLMediaElement.prototype.play = Media.prototype.play;
  const video = new HTMLMediaElement({ tagName: 'VIDEO', ancestors: ['#movie_player', '#movie_player, #shorts-player, #c4-player'] });
  const api = {
    id: 'aaa', live: false, state: 1, time: 100, volume: 40, rate: 1, levels: ['hd1080', 'hd720', 'large', 'auto'], quality: null,
    getVideoData() { return { video_id: this.id, isLive: this.live }; },
    getPlayerState() { return this.state; },
    getCurrentTime() { return this.time; },
    getDuration: () => 600,
    seekTo(s) { this.time = s; },
    getVolume() { return this.volume; },
    setVolume(v) { this.volume = v; },
    getPlaybackRate() { return this.rate; },
    setPlaybackRate(r) { this.rate = r; },
    getAvailableQualityLevels() { return this.levels; },
    setPlaybackQualityRange(q) { this.quality = q; },
    playVideo() { video.play(); this.state = 1; },
    pauseVideo() { video.pause(); this.state = 2; },
  };
  const bar = new FakeElement({ rect: { left: 0, width: 600 } });
  const playerEl = Object.assign(new FakeElement({ q: { 'video.html5-main-video': video, '.ytp-progress-bar': bar } }), api);
  video.closest = () => playerEl;
  const state = { player: player ? playerEl : null, flexy: null, cookie, others: {} };
  const document = Object.assign(new Target(), {
    head: new FakeElement(), hidden: false,
    getElementById: (id) => (id === 'movie_player' ? state.player : state.others[id] ?? null),
    querySelector: (s) => (s === 'ytd-watch-flexy' ? state.flexy : null),
    querySelectorAll: () => [],
    createElement: () => new FakeElement(),
  });
  Object.defineProperty(document, 'cookie', { get: () => state.cookie, set: (v) => { state.written = v; } });
  const location = { hostname: 'www.youtube.com' };
  const menu = {};
  const store = { ...gm };
  const ctx = run('yt-watch-stop-autoplay', {
    window, document, ...t, localStorage: local, sessionStorage: session,
    Element: FakeElement, HTMLMediaElement, DOMException, URLSearchParams,
    Image: class {}, location, innerHeight: 900, innerWidth: 1600,
    GM_getValue: (k, d) => store[k] ?? d, GM_setValue: (k, v) => { store[k] = v; },
    GM_registerMenuCommand: (label, fn, o) => { menu[o.id] = { label, fn }; },
    fetch: async () => ({ text: async () => '' }),
  });
  t.tick(1000);
  const docEvent = (type, props) => { const e = event(props); document.emit(type, e); return e; };
  const winEvent = (type, props) => { const e = event(props); window.emit(type, e); return e; };
  const overlay = () => playerEl.children.find((c) => c.id === 'ytp-custom-thumbnail-overlay');
  const clickOverlay = () => overlay().emit('click', event());
  // column: 0 speed, 1 seek, 2 volume
  const notch = (column, deltaY = -100, more = {}) => winEvent('wheel', { target: video, clientX: 150 + 300 * column, clientY: 100, deltaY, ...more });
  const wheel = (column, deltaY, more) => { t.tick(100); const e = notch(column, deltaY, more); t.tick(200); return e; };
  const click = (column, row = 0) => winEvent('click', { target: video, clientX: 150 + 300 * column, clientY: 100 + 200 * row });
  return { t, ctx, location, window, document, video, player: playerEl, state, store, menu, local, session, docEvent, winEvent, overlay, clickOverlay, notch, wheel, click };
}

const playing = (opts) => { const p = load(opts); p.clickOverlay(); return p; };

test('a new video is paused behind a thumbnail until clicked', async () => {
  const p = load();
  assert.match(p.overlay().children[0].src, /\/vi\/aaa\/maxresdefault\.jpg$/);
  await assert.rejects(p.video.play(), { name: 'NotAllowedError' });
  p.video.paused = false; p.video.currentTime = 5;
  p.docEvent('play', { target: p.video });
  assert.deepEqual([p.video.paused, p.video.currentTime], [true, 0]);
  p.clickOverlay();
  assert.equal(p.video.paused, false);
  assert.equal(p.overlay(), undefined);
  await p.video.play();
});

test('videos outside the main players are not blocked', async () => {
  const p = load();
  const preview = new p.ctx.HTMLMediaElement();
  await preview.play();
  p.docEvent('play', { target: preview });
  assert.equal(preview.paused, false);
});

test('a blocked live stream is paused without being rewound', () => {
  const p = load();
  p.player.live = true; p.video.currentTime = 500; p.video.paused = false;
  p.docEvent('play', { target: p.video });
  assert.deepEqual([p.video.paused, p.video.currentTime], [true, 500]);
});

test('moving to the next video blocks it again', async () => {
  const p = playing();
  p.docEvent('yt-navigate-start');
  p.player.id = 'bbb';
  p.docEvent('yt-navigate-finish');
  p.t.tick(200);
  assert.match(p.overlay().children[0].src, /\/vi\/bbb\//);
  await assert.rejects(p.video.play());
});

test('after navigating with the same video still loaded, pause and play keep working', async () => {
    const p = playing();
    p.video.currentTime = 250;
    p.docEvent('yt-navigate-start');
    p.docEvent('yt-navigate-finish');
    p.t.tick(16000);
    p.video.pause();
    await p.video.play();
  });

const navigate = (p, url = {}) => {
  p.docEvent('yt-navigate-start');
  Object.assign(p.location, url);
  p.docEvent('yt-navigate-finish');
};

test('the same video keeps playing right after a navigation', async () => {
  for (const url of [{}, { pathname: '/watch', search: '?v=aaa&t=30s' }, { pathname: '/shorts/aaa', search: '' }]) {
    const p = playing();
    navigate(p, url);
    p.video.pause();
    await p.video.play();
    p.docEvent('play', { target: p.video });
    assert.equal(p.video.paused, false);
  }
});

test('a URL naming another video blocks while the player still reports the old one', async () => {
  for (const url of [{ pathname: '/watch', search: '?v=bbb' }, { pathname: '/shorts/bbb', search: '' }]) {
    const p = playing();
    navigate(p, url);
    await assert.rejects(p.video.play());
  }
});

test('nothing plays between navigation start and finish', async () => {
  const p = playing();
  p.docEvent('yt-navigate-start');
  await assert.rejects(p.video.play());
});

test('a video that was never clicked stays blocked after a navigation', async () => {
  const p = load();
  navigate(p);
  await assert.rejects(p.video.play());
});

test('the allowance does not reach another player or survive a video change', async () => {
  const p = playing();
  navigate(p);
  const trailer = new p.ctx.HTMLMediaElement({ ancestors: ['#c4-player', '#movie_player, #shorts-player, #c4-player'] });
  trailer.closest = () => ({ getVideoData: () => ({ video_id: 'ccc' }) });
  await assert.rejects(trailer.play());
  p.player.id = 'bbb';
  navigate(p);
  p.t.tick(200);
  p.player.id = 'aaa';
  await assert.rejects(p.video.play());
});

test('a page without a player is left alone and polling stops', () => {
  const p = load({ player: false });
  p.wheel(1);
  p.t.tick(20000);
  assert.equal(p.t.timers.size, 0);
});

test('a player that appears late still gets the thumbnail', () => {
  const p = load({ player: false });
  p.state.player = p.player;
  p.t.tick(200);
  assert.ok(p.overlay());
});

test('wheel: seek 5 s within the video, only while playing', () => {
  const p = playing();
  assert.ok(p.wheel(1).defaultPrevented);
  assert.equal(p.player.time, 105);
  p.player.time = 2; p.wheel(1, 100);
  assert.equal(p.player.time, 0);
  p.player.time = 598; p.wheel(1);
  assert.equal(p.player.time, 600);
  p.player.state = 2;
  assert.equal(p.wheel(1).defaultPrevented, false);
  assert.equal(p.player.time, 600);
});

test('every notch seeks right away and the label adds them up', () => {
  const p = playing();
  const label = () => p.player.children.at(-1).textContent;
  for (let i = 1; i <= 4; i++) {
    p.notch(1);
    assert.equal(p.player.time, 100 + 5 * i);
    assert.equal(label(), `+${5 * i}s`);
    p.t.tick(50);
  }
  p.notch(1, 100);
  assert.equal(label(), '+15s');
  p.t.tick(800);
  p.notch(1, 100);
  assert.equal(label(), '-5s');
  p.t.tick(800);
  p.player.time = 598;
  p.notch(1);
  assert.equal(label(), '+2s');
});

test('browser zoom and sideways scrolling are left alone', () => {
  for (const [deltaY, more] of [[-100, { ctrlKey: true }], [-100, { metaKey: true }], [0, { deltaX: 100 }], [0, { deltaX: -100, shiftKey: true }], [-5, { deltaX: 40 }]]) {
    const p = playing();
    for (const column of [0, 1, 2]) assert.equal(p.wheel(column, deltaY, more).defaultPrevented, false);
    assert.deepEqual([p.player.time, p.player.volume, p.video.playbackRate], [100, 40, 1]);
  }
});

test('Firefox: a small-font mouse notch is still one step', () => {
  const p = playing();
  // Firefox reports lines only to pages that read deltaMode first; otherwise pixels, here 3 lines of 12 px.
  let asked = false;
  const e = event({ target: p.video, clientX: 750, clientY: 100 });
  Object.defineProperties(e, {
    deltaMode: { get() { asked = true; return 1; } },
    deltaY: { get: () => (asked ? -3 : -36) },
  });
  p.window.emit('wheel', e);
  assert.equal(p.player.volume, 45);
});

test('small touchpad deltas add up to one step, a mouse notch is always one step', () => {
  const p = playing();
  for (let i = 0; i < 12; i++) assert.ok(p.notch(2, -8).defaultPrevented);
  assert.equal(p.player.volume, 40);
  p.notch(2, -8);
  assert.equal(p.player.volume, 45);
  for (const delta of [-120, -66, -240]) p.notch(2, delta);
  assert.equal(p.player.volume, 60);
  p.notch(2, 3, { deltaMode: 1 });
  assert.equal(p.player.volume, 55);
});

test('wheel does nothing while the thumbnail is up or over the bottom third', () => {
  const p = load();
  assert.equal(p.wheel(1).defaultPrevented, false);
  p.clickOverlay();
  assert.equal(p.winEvent('wheel', { target: p.video, clientX: 450, clientY: 550, deltaY: -100 }).defaultPrevented, false);
  assert.equal(p.winEvent('wheel', { target: new FakeElement(), clientX: 450, clientY: 100, deltaY: -100 }).defaultPrevented, false);
  assert.equal(p.player.time, 100);
});

test('wheel volume saves it for YouTube and keeps the stored mute flag', () => {
  const local = storage({ 'yt-player-volume': JSON.stringify({ data: '{"volume":40,"muted":true}', creation: 7, expiration: 9 }) });
  const p = playing({ local });
  p.wheel(2);
  assert.equal(p.player.volume, 45);
  const saved = JSON.parse(local.data['yt-player-volume']);
  assert.deepEqual(JSON.parse(saved.data), { volume: 45, muted: true });
  assert.deepEqual([saved.creation, saved.expiration], [7, 9]);
  assert.deepEqual(JSON.parse(JSON.parse(p.session.data['yt-player-volume']).data), { volume: 45, muted: false });
});

test('a corrupt or unwritable volume entry does not break the control', () => {
  for (const local of [storage({ 'yt-player-volume': '{oops' }), { getItem() { throw new Error(); }, setItem() { throw new Error(); }, removeItem() {} }]) {
    const p = playing({ local });
    p.wheel(2);
    assert.equal(p.player.volume, 45);
  }
});

test('boost above 100% goes through gain, capped at 300, dropped on the next video', () => {
  const p = load();
  const gain = { value: 0 };
  p.window.AudioContext = class {
    addEventListener() {}
    createMediaElementSource() { return { connect: (n) => n }; }
    createGain() { return { gain, connect() {} }; }
  };
  p.player.volume = 100;
  p.clickOverlay();
  for (let i = 0; i < 50; i++) p.wheel(2);
  assert.equal(p.player.volume, 100);
  assert.equal(gain.value, 3);
  assert.equal(JSON.parse(JSON.parse(p.local.data['yt-player-volume']).data).volume, 100);
  p.player.id = 'bbb';
  p.docEvent('yt-navigate-finish');
  p.t.tick(200);
  assert.equal(gain.value, 1);
});

test('speed steps by 0.25, stays in 0.25-8, click resets, next video starts at 1x', () => {
  const p = playing();
  p.wheel(0);
  assert.deepEqual([p.video.playbackRate, p.player.rate], [1.25, 1.25]);
  for (let i = 0; i < 40; i++) p.wheel(0);
  assert.deepEqual([p.video.playbackRate, p.player.rate], [8, 2]);
  p.click(0);
  assert.deepEqual([p.video.playbackRate, p.player.rate], [1, 1]);
  for (let i = 0; i < 10; i++) p.wheel(0, 100);
  assert.equal(p.video.playbackRate, 0.25);
  p.player.id = 'bbb';
  p.docEvent('yt-navigate-finish');
  p.t.tick(200);
  assert.deepEqual([p.video.playbackRate, p.player.rate], [1, 1]);
});

test('clicks toggle playback; a disabled control stays off', () => {
  const p = playing();
  p.click(1);
  assert.equal(p.video.paused, true);
  p.click(2, 2);
  assert.equal(p.video.paused, false);
  const off = playing({ gm: { cfg: { clickPlayPause: false, wheelSeek: false, emptyClickToggle: false } } });
  off.click(1); off.click(2, 2);
  assert.equal(off.video.paused, false);
  assert.equal(off.wheel(1).defaultPrevented, false);
});

test('a menu switch is saved and survives a reload', () => {
  const p = load();
  p.menu.wheelSeek.fn();
  assert.equal(p.store.cfg.wheelSeek, false);
  assert.equal(p.store.cfg.wheelVolume, true);
  assert.match(load({ gm: p.store }).menu.wheelSeek.label, /^✖/);
});

test('a picked quality is applied to later videos, falling back to the next lower one', () => {
  const p = load();
  const pick = (text) => p.docEvent('click', { target: new FakeElement({ ancestors: ['.ytp-quality-menu .ytp-menuitem'], textContent: text }) });
  const next = (id, levels) => {
    p.player.id = id; p.player.levels = levels; p.player.quality = null;
    p.docEvent('yt-navigate-finish'); p.t.tick(1000);
    return p.player.quality;
  };
  pick('1440p60 HD');
  assert.equal(next('b', ['hd2160', 'hd1440', 'hd720']), 'hd1440');
  assert.equal(next('c', ['hd2160', 'hd1080', 'hd720', 'auto']), 'hd1080');
  assert.equal(next('d', ['hd2160']), null);
  pick('Auto (1080p)');
  assert.equal(next('e', ['hd1080']), null);
});

test('middle click on the progress bar jumps to the chapter start', () => {
  const p = playing();
  const target = new FakeElement({ ancestors: ['#movie_player .ytp-progress-bar-container'] });
  const chapters = [0, 200, 400].map((s) => ({ chapterRenderer: { timeRangeStartMillis: s * 1000 } }));
  p.state.flexy = { data: { currentVideoEndpoint: { watchEndpoint: { videoId: 'aaa' } }, x: { chapters } } };
  p.winEvent('mousedown', { button: 1, target, clientX: 350 });
  assert.equal(p.player.time, 200);
  p.state.flexy.data.currentVideoEndpoint.watchEndpoint.videoId = 'stale';
  p.player.time = 100;
  assert.equal(p.winEvent('mousedown', { button: 1, target, clientX: 350 }).defaultPrevented, false);
  assert.equal(p.player.time, 100);
});

test('the theater cookie is made persistent, only when present', () => {
  assert.match(load({ cookie: 'a=1; wide=1' }).state.written, /^wide=1; domain=\.youtube\.com; .*max-age=31536000/);
  assert.equal(load({ cookie: 'a=1; widex=1' }).state.written, undefined);
});

test('the buffer limit is raised only for the field holding the default', async () => {
  const p = load({ gm: { bufferFields: { hash: 'h', variants: { v: 'zz' }, previous: [] } } });
  await flush();
  p.ctx.probe = null;
  const vm = await import('node:vm');
  const read = (code) => vm.runInContext(code, p.ctx);
  assert.equal(read('(() => { const o = {}; o.zz = 20971520; return o.zz; })()'), 20971520 * 6);
  assert.equal(read('(() => { const o = {}; o.zz = 5; return o.zz; })()'), 5);
  assert.equal(read('(() => { const o = {}; o.zz = 20971520; o.zz = 1e8; return o.zz; })()'), 134217728);
  assert.equal(read('(() => { const o = {}; o.zz = 20971520; o.zz = 2e8; return o.zz; })()'), 2e8);
  p.menu.bufferBoost.fn();
  assert.equal(read('(() => { const o = {}; o.zz = 20971520; return o.zz; })()'), 20971520);
});

function addShorts(p, id) {
  const video = new p.ctx.HTMLMediaElement({ tagName: 'VIDEO', ancestors: ['#shorts-player'] });
  const el = new FakeElement({ q: { 'video.html5-main-video': video } });
  for (const [k, v] of Object.entries(p.player)) if (typeof v === 'function') el[k] = v;
  Object.assign(el, { id, state: 1, time: 0, volume: 40, rate: 1, levels: [], playVideo() { video.play(); } });
  video.closest = (s) => (s.includes('#shorts-player') ? el : null);
  p.state.others['shorts-player'] = el;
  return { el, video, overlay: () => el.children.find((c) => c.id === 'ytp-custom-thumbnail-overlay') };
}
const hide = (el) => { el.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; };
const show = (el) => { el.rect = new FakeElement().rect; };

test('Shorts get their thumbnail while the hidden watch player still holds its video', () => {
  const p = playing();
  hide(p.player);
  const s = addShorts(p, 'sss');
  navigate(p, { pathname: '/shorts/sss', search: '' });
  p.t.tick(200);
  assert.ok(s.overlay());
  s.overlay().emit('click', event());
  assert.equal(s.video.paused, false);
});

test('a channel trailer is found although the hidden watch player comes first', () => {
  const p = playing();
  hide(p.player);
  const s = addShorts(p, 'ttt');
  p.state.others = { 'c4-player': s.el };
  navigate(p, { pathname: '/@someone', search: '' });
  p.t.tick(200);
  assert.ok(s.overlay());
});

test('going from a video to Shorts and back keeps every video connected to the speakers', () => {
  const p = load();
  const made = new Map();
  p.window.AudioContext = class {
    destination = 'speakers';
    addEventListener() {}
    createMediaElementSource(video) {
      if (made.has(video)) throw new Error('InvalidStateError');
      const node = { cut: false, connect: (n) => n, disconnect() { node.cut = true; } };
      made.set(video, node);
      return node;
    }
    createGain() { return { gain: { value: 0 }, connect() {} }; }
  };
  p.clickOverlay();
  hide(p.player);
  const s = addShorts(p, 'sss');
  navigate(p, { pathname: '/shorts/sss', search: '' });
  p.t.tick(200);
  s.overlay().emit('click', event());
  hide(s.el); show(p.player);
  p.player.id = 'bbb';
  navigate(p, { pathname: '/watch', search: '?v=bbb' });
  p.t.tick(200);
  p.clickOverlay();
  assert.equal(made.size, 2);
  assert.ok([...made.values()].every((n) => !n.cut));
  p.wheel(2);
  assert.ok(p.player.children.some((c) => c.textContent === '45%'));
});

test('a player that loads after polling stopped still gets its thumbnail', async () => {
  const p = load({ player: false });
  p.t.tick(20000);
  p.state.player = p.player;
  await assert.rejects(p.video.play());
  p.t.tick(200);
  assert.ok(p.overlay());
  const q = load({ player: false });
  q.t.tick(20000);
  q.state.player = q.player;
  q.docEvent('play', { target: q.video });
  q.t.tick(200);
  assert.ok(q.overlay());
});
