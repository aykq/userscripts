// ==UserScript==
// @name         Kick Performance
// @namespace    https://github.com/aykq/userscripts
// @version      1.14
// @description  Makes kick.com lighter: turns off the glow around the player, the glass blur and the decorative animations, shows the player controls without a delay, and speeds up chat with the Mo'Kick extension.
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

  const PLAYER = '#injected-embedded-channel-player-video';
  const CONTROL = `${PLAYER} button[data-slot="button"][data-variant="transparent"][aria-label]`;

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
    [class*="animate-goal"],
    [class*="animate-live-dot"],
    [class*="animate-live-dot"]::after,
    [class*="shimmer"],
    .ui-skeleton,
    [data-slot="skeleton"] {
      animation: none !important;
    }

    [class*="animate-leaderboards-marquee"]:not(:hover) { animation-play-state: paused !important; }

    [data-sidebar], [data-sidebar] *, ${PLAYER} *::before, ${PLAYER} *::after {
      transition: none !important;
    }

    [data-scope="tooltip"], [data-scope="tooltip"] *, [data-scope="menu"],
    [data-slot="tooltip-content"], [data-slot="tooltip-positioner"] {
      animation: none !important;
      transition: none !important;
    }

    @media (prefers-reduced-motion: no-preference) {
      #sidebar-wrapper, a[class*="sidebar-collapsed-width"] { transition: width 140ms ease-out !important; }
    }

    /* The logo overlaps the collapse button and would take its clicks. */
    [data-testid="sidebar-collapse"], [aria-controls="sidebar-wrapper"] {
      position: relative !important;
      z-index: 2 !important;
      pointer-events: auto !important;
      flex-shrink: 0 !important;
    }

    ${PLAYER} .group\\/volume,
    ${PLAYER} button[data-variant="transparent"]:hover:not(:active, :focus-visible, [aria-pressed="true"], [aria-expanded="true"]) {
      background-color: transparent !important;
    }

    ${PLAYER} button[data-slot="button"] :is(svg, svg *) { pointer-events: none !important; }

    ${CONTROL} { position: relative !important; overflow: visible !important; }
    ${CONTROL}:hover:not([aria-expanded="true"])::after,
    ${CONTROL}:hover:not([aria-expanded="true"])::before {
      position: absolute !important;
      left: 50% !important;
      z-index: 10 !important;
      transform: translateX(-50%) !important;
      pointer-events: none !important;
      opacity: 1 !important;
      animation: none !important;
    }
    ${CONTROL}:hover:not([aria-expanded="true"])::after {
      content: attr(aria-label) !important;
      bottom: calc(100% + 9px) !important;
      padding: 6px 9px !important;
      border-radius: 7px !important;
      background: white !important;
      color: #15171b !important;
      font: 500 13px/18px system-ui !important;
      white-space: nowrap !important;
    }
    ${CONTROL}:hover:not([aria-expanded="true"])::before {
      content: "" !important;
      bottom: calc(100% + 4px) !important;
      border: 5px solid transparent !important;
      border-top-color: white !important;
      border-bottom: 0 !important;
    }

    [role="tooltip"][data-slot="tooltip-content"],
    [role="tooltip"][data-slot="tooltip-content"] [data-slot="tooltip-label"] {
      background-color: white !important;
      color: #15171b !important;
    }
  `;

  // adoptedStyleSheets instead of <style>: React may drop unknown nodes from <head> while hydrating.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

  // React derives "enter" from the neighbour's pointerout/mouseout, so blocking only the button's own events leaves tooltips stuck open.
  const controlOf = (node) => (node instanceof Element ? node.closest(CONTROL) : null);
  let lastTouch = 0;

  function skipButtonHover(event) {
    if (event.pointerType === 'touch') {
      lastTouch = Date.now();
      return;
    }
    if (event.buttons || (event.type.startsWith('mouse') && Date.now() - lastTouch < 500)) return;
    const button = controlOf(event.target);
    const isExit = event.type === 'pointerout' || event.type === 'mouseout';
    if (!isExit) {
      if (button) event.stopImmediatePropagation();
      return;
    }

    const next = controlOf(event.relatedTarget);
    if (!button && !next) return;
    event.stopImmediatePropagation();
    if (button === next) return;

    // Neither end of the replacement event is a control, so it passes through this listener untouched.
    const from = button ? button.parentElement : event.target;
    const to = next ? next.parentElement : event.relatedTarget;
    if (!from || from === to) return;
    from.dispatchEvent(new event.constructor(event.type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      relatedTarget: to,
      clientX: event.clientX,
      clientY: event.clientY,
      screenX: event.screenX,
      screenY: event.screenY,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      isPrimary: event.isPrimary,
    }));
  }

  // 'move' must stay: Kick's tooltips also open on pointermove.
  for (const kind of ['over', 'enter', 'out', 'leave', 'move']) {
    window.addEventListener(`pointer${kind}`, skipButtonHover, true);
    window.addEventListener(`mouse${kind}`, skipButtonHover, true);
  }

  // Mo'Kick's :root[style*="--name: 1;"] selectors make every inline style change restyle the whole chat, so mirror the values to data attributes.
  const mirrored = new Set();
  const watchedStyles = new WeakSet();
  const rootObserver = new MutationObserver(mirrorSettings);

  function mirrorSettings() {
    const root = document.documentElement;
    const inline = root.getAttribute('style') || '';
    const values = new Map(Array.from(inline.matchAll(/(?:^|;)\s*--([\w-]+)\s*:\s*([^;\s]+)\s*(?=;|$)/g), ([, name, value]) => [name, value]));
    for (const name of mirrored) {
      const attribute = `data-mk-${name}`;
      const value = values.get(name) ?? null;
      if (root.getAttribute(attribute) === value) continue;
      if (value === null) root.removeAttribute(attribute);
      else root.setAttribute(attribute, value);
    }
  }

  function rewriteMoKickStyle(style) {
    const original = style.textContent;
    const rewritten = original.replace(/\[style\*=["']--([\w-]+)\s*:\s*([^;"'\s]+);?["']\]/g, (_, name, value) => {
      mirrored.add(name);
      return `[data-mk-${name}="${value}"]`;
    });
    if (rewritten === original) return;
    // The attributes must exist before the new selectors do, otherwise the settings flash off.
    mirrorSettings();
    style.textContent = rewritten;
    // Watching the mirrored attributes too restores them if Kick's hydration drops them.
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', ...Array.from(mirrored, (name) => `data-mk-${name}`)],
    });
  }

  function trackMoKickStyle(style) {
    rewriteMoKickStyle(style);
    if (watchedStyles.has(style)) return;
    watchedStyles.add(style);
    new MutationObserver(() => rewriteMoKickStyle(style)).observe(style, { childList: true, characterData: true, subtree: true });
  }

  function watchHead() {
    document.querySelectorAll('style.mokick_style').forEach(trackMoKickStyle);
    new MutationObserver((records) => {
      for (const { addedNodes } of records) {
        for (const node of addedNodes) {
          if (node instanceof HTMLStyleElement && node.classList.contains('mokick_style')) trackMoKickStyle(node);
        }
      }
    }).observe(document.head, { childList: true });
  }

  if (document.head) watchHead();
  else document.addEventListener('DOMContentLoaded', watchHead, { once: true });
})();
