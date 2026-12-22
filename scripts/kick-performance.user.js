// ==UserScript==
// @name         Kick Performance
// @namespace    https://github.com/aykq/userscripts
// @version      1.1
// @description  Makes kick.com lighter: turns off the glow around the player, the glass blur and the decorative animations, and shows the player controls without a delay.
// @author       aykq
// @license      MIT
// @homepageURL  https://github.com/aykq/userscripts
// @supportURL   https://github.com/aykq/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/aykq/userscripts/main/scripts/kick-performance.user.js
// @updateURL    https://raw.githubusercontent.com/aykq/userscripts/main/scripts/kick-performance.user.js
// @match        https://kick.com/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  // Kick's own "ambient mode" switch; it must be written before Kick's code reads it, hence document-start.
  try {
    localStorage.setItem('ambient_mode_enabled', JSON.stringify({ state: { isOn: false }, version: 0 }));
  } catch {}

  const css = `
    [data-page-background], .group\\/ambient { display: none !important; }

    *, *::before, *::after, *::backdrop {
      -webkit-backdrop-filter: none !important;
      backdrop-filter: none !important;
    }

    .bg-glass-bg-default { background-color: rgb(9 11 15 / 0.9) !important; }

    .progressive-blur::before {
      background-image: linear-gradient(var(--color-surface-bg-lowest) 65%, transparent) !important;
      -webkit-mask-image: none !important;
      mask-image: none !important;
    }

    /* Age gate: the blur is what hides the preview, so without it the cover must be opaque. */
    .backdrop-blur-3xl { background-color: #0b0e0f !important; }

    [class*="animate-leaderboard-glow"],
    [class*="animate-glow"],
    [class*="shimmer"],
    .ui-skeleton,
    [data-slot="skeleton"],
    [class*="animate-live-dot"],
    [class*="animate-live-dot"]::after {
      animation: none !important;
    }

    #injected-embedded-channel-player-video *,
    #injected-embedded-channel-player-video *::before,
    #injected-embedded-channel-player-video *::after {
      transition: none !important;
    }
    [data-scope="tooltip"], [data-scope="menu"] {
      animation: none !important;
      transition: none !important;
    }

    [class*="animate-leaderboards-marquee"] { animation-play-state: paused !important; }
    :hover > [class*="animate-leaderboards-marquee"] { animation-play-state: running !important; }
  `;

  // adoptedStyleSheets instead of <style>: React may drop unknown nodes from <head> while hydrating.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})();
