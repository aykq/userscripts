import test from 'node:test';
import assert from 'node:assert/strict';
import { header, matches, source } from './helpers.js';

const cases = {
  'better-native-video': {
    yes: ['https://example.com/v.mp4', 'http://192.168.1.2:2283/photos/1', 'file:///C:/videos/a.mp4'],
    no: ['ftp://example.com/v.mp4'],
  },
  'kick-performance': { yes: ['https://kick.com/', 'https://kick.com/a/videos/b'], no: ['http://kick.com/', 'https://kick.com.evil.io/', 'https://nokick.com/'] },
  'kick-player-controls': { yes: ['https://kick.com/streamer'], no: ['https://files.kick.com/x', 'https://evil.io/https://kick.com/'] },
  'x-video-max-quality': { yes: ['https://x.com/home', 'https://twitter.com/u/status/1'], no: ['https://x.com.evil.io/', 'https://max.com/'] },
  'yt-watch-stop-autoplay': { yes: ['https://www.youtube.com/watch?v=1'], no: ['https://music.youtube.com/watch?v=1', 'https://youtube.com.evil.io/'] },
};

for (const [name, { yes, no }] of Object.entries(cases)) {
  test(`${name} runs on its sites only`, () => {
    const patterns = header(name).match;
    for (const url of yes) assert.ok(patterns.some((p) => matches(p, url)), url);
    for (const url of no) assert.ok(!patterns.some((p) => matches(p, url)), url);
  });
  test(`${name} grants every GM function it calls`, () => {
    const used = new Set(source(name).match(/\bGM_\w+(?=\()/g) ?? []);
    for (const fn of used) assert.ok(header(name).grant.includes(fn), fn);
  });
}
