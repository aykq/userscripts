// ==UserScript==
// @name         X Video Max Quality
// @namespace    https://github.com/aykq/userscripts
// @version      0.2.0
// @description  Videos on X play in the highest quality from the start. Lower qualities stay in the player's menu, so you can still pick one by hand.
// @author       aykq
// @license      MIT
// @homepageURL  https://github.com/aykq/userscripts
// @supportURL   https://github.com/aykq/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/aykq/userscripts/main/scripts/x-video-max-quality.user.js
// @updateURL    https://raw.githubusercontent.com/aykq/userscripts/main/scripts/x-video-max-quality.user.js
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const isPlaylistUrl = (u) => /video\.twimg\.com\/.*\.m3u8/.test(String(u));

  const BW_RE = /([:,])BANDWIDTH=(\d+)/;
  const AVG_RE = /AVERAGE-BANDWIDTH=\d+/;

  function preferHighest(text) {
    if (typeof text !== 'string' || !text.includes('#EXT-X-STREAM-INF')) return text;
    const lines = text.split('\n');
    const infs = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const m = lines[i].match(BW_RE);
      if (m) infs.push({ i, bw: Number(m[2]) });
    }
    if (infs.length < 2) return text;
    const max = Math.max(...infs.map((v) => v.bw));
    for (const v of infs) {
      // Lower variants must stay above any real bandwidth estimate, or auto mode switches to them.
      const fake = v.bw === max ? 1000 : 1e10 + v.bw;
      lines[v.i] = lines[v.i]
        .replace(AVG_RE, 'AVERAGE-BANDWIDTH=' + fake)
        .replace(BW_RE, '$1BANDWIDTH=' + fake);
    }
    return lines.join('\n');
  }

  const XHR = XMLHttpRequest.prototype;
  const origOpen = XHR.open;
  XHR.open = function (method, url) {
    this.__xmqUrl = isPlaylistUrl(url) ? String(url) : null;
    this.__xmqCache = undefined;
    return origOpen.apply(this, arguments);
  };

  function filtered(xhr, raw) {
    if (!xhr.__xmqUrl || xhr.readyState !== 4 || typeof raw !== 'string') return raw;
    if (xhr.__xmqCache === undefined) xhr.__xmqCache = preferHighest(raw);
    return xhr.__xmqCache;
  }

  const textDesc = Object.getOwnPropertyDescriptor(XHR, 'responseText');
  Object.defineProperty(XHR, 'responseText', {
    configurable: true,
    enumerable: textDesc.enumerable,
    get() { return filtered(this, textDesc.get.call(this)); },
  });

  const respDesc = Object.getOwnPropertyDescriptor(XHR, 'response');
  Object.defineProperty(XHR, 'response', {
    configurable: true,
    enumerable: respDesc.enumerable,
    get() {
      const raw = respDesc.get.call(this);
      return (this.responseType === '' || this.responseType === 'text') ? filtered(this, raw) : raw;
    },
  });

  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const res = await origFetch.apply(this, arguments);
    const url = typeof input === 'string' ? input : input && input.url;
    if (!isPlaylistUrl(url) || !res.ok) return res;
    try {
      const text = await res.clone().text();
      const out = preferHighest(text);
      if (out === text) return res;
      return new Response(out, { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (e) {
      return res;
    }
  };
})();
