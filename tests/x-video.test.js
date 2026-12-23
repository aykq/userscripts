import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from './helpers.js';

const URL_M3U8 = 'https://video.twimg.com/ext_tw_video/1/pu/pl/master.m3u8?tag=14';
const MASTER = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=200,BANDWIDTH=300,RESOLUTION=480x270',
  '/low.m3u8',
  '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=900,BANDWIDTH=1200,RESOLUTION=1280x720',
  '/high.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=600,RESOLUTION=640x360',
  '/mid.m3u8',
].join('\n');

function load(fetchImpl) {
  class XMLHttpRequest {
    open(method, url) { this.url = url; this.readyState = 1; }
    finish(body, type = '') { this.readyState = 4; this.responseType = type; this.body = body; return this; }
  }
  Object.defineProperty(XMLHttpRequest.prototype, 'responseText', { configurable: true, enumerable: true, get() { return this.body; } });
  Object.defineProperty(XMLHttpRequest.prototype, 'response', { configurable: true, enumerable: true, get() { return this.body; } });
  const ctx = run('x-video-max-quality', { XMLHttpRequest, Response, fetch: fetchImpl ?? (async () => new Response(MASTER)) });
  const xhr = (url = URL_M3U8) => { const x = new XMLHttpRequest(); x.open('GET', url); return x; };
  return { ctx, xhr };
}

const bandwidths = (text) => [...text.matchAll(/[:,]BANDWIDTH=(\d+)/g)].map((m) => Number(m[1]));

test('the best variant looks cheapest and the others stay out of reach, in order', () => {
  const text = load().xhr().finish(MASTER).responseText;
  const [low, high, mid] = bandwidths(text);
  assert.equal(high, 1000);
  assert.ok(low > 1e9 && mid > low);
  assert.match(text, /AVERAGE-BANDWIDTH=1000,BANDWIDTH=1000,RESOLUTION=1280x720\n\/high\.m3u8/);
  assert.equal(text.split('\n').length, MASTER.split('\n').length);
});

test('response and responseText agree for text requests', () => {
  const x = load().xhr().finish(MASTER, 'text');
  assert.equal(x.response, x.responseText);
  assert.notEqual(x.response, MASTER);
});

test('leaves other URLs, partial loads, non-text types and single-variant lists alone', () => {
  const { xhr } = load();
  assert.equal(xhr('https://example.com/master.m3u8').finish(MASTER).responseText, MASTER);
  const partial = xhr().finish(MASTER);
  partial.readyState = 3;
  assert.equal(partial.responseText, MASTER);
  const buffer = new ArrayBuffer(4);
  assert.equal(xhr().finish(buffer, 'arraybuffer').response, buffer);
  const single = MASTER.split('\n').slice(0, 3).join('\n');
  assert.equal(xhr().finish(single).responseText, single);
});

test('a reused request object does not serve the previous playlist', () => {
  const { xhr } = load();
  const x = xhr().finish(MASTER);
  assert.notEqual(x.responseText, MASTER);
  x.open('GET', URL_M3U8);
  const other = MASTER.replaceAll('/high.m3u8', '/other.m3u8');
  assert.match(x.finish(other).responseText, /other\.m3u8/);
});

test('fetch rewrites playlists for string and Request inputs and keeps the status', async () => {
  const { ctx } = load();
  for (const input of [URL_M3U8, { url: URL_M3U8 }]) {
    const res = await ctx.fetch(input);
    assert.equal(res.status, 200);
    assert.ok(bandwidths(await res.text()).includes(1000));
  }
});

test('fetch returns the original response for errors and other URLs', async () => {
  const bad = new Response(MASTER, { status: 404 });
  assert.equal(await load(async () => bad).ctx.fetch(URL_M3U8), bad);
  const other = new Response(MASTER);
  assert.equal(await load(async () => other).ctx.fetch('https://x.com/api'), other);
});

test('fetch rewrites a URL object too', { todo: 'fetch(new URL(...)) is passed through unfiltered' }, async () => {
  const res = await load().ctx.fetch(new URL(URL_M3U8));
  assert.ok(bandwidths(await res.text()).includes(1000));
});
