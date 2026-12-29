// ==UserScript==
// @name         Better Native Video
// @namespace    https://github.com/aykq/userscripts
// @version      1.10
// @description  Left/Right arrows and the mouse wheel over the timeline seek 10 seconds (30 with Shift) on native HTML5 video controls, which no longer autoplay and remember the last volume; the wheel over the mute button and volume slider changes volume, and in Firefox videos opened in background tabs wait to download until the tab is shown. On media-chrome players (Immich) the wheel seeks over the timeline and changes volume over the volume control.
// @author       aykq
// @license      MIT
// @homepageURL  https://github.com/aykq/userscripts
// @supportURL   https://github.com/aykq/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/aykq/userscripts/main/scripts/better-native-video.user.js
// @updateURL    https://raw.githubusercontent.com/aykq/userscripts/main/scripts/better-native-video.user.js
// @match        *://*/*
// @match        file:///*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(() => {
  'use strict';

  const STEP = 10;
  const SHIFT_STEP = 30;
  const TIMELINE_BAND = 36;
  const WHEEL_NOTCH = 100;
  const VOLUME_STEP = 0.05;

  const findVideo = (e) => {
    for (const node of e.composedPath()) {
      if (node instanceof HTMLVideoElement) return node;
    }
    const fs = document.fullscreenElement;
    if (fs instanceof HTMLVideoElement) return fs;
    return null;
  };

  const seek = (video, delta) => {
    const end = Number.isFinite(video.duration) ? video.duration : Infinity;
    video.currentTime = Math.min(end, Math.max(0, video.currentTime + delta));
  };

  const changeVolume = (media, up) => {
    if (up && media.muted) media.muted = false;
    const v = Math.round((media.volume + (up ? VOLUME_STEP : -VOLUME_STEP)) * 100) / 100;
    media.volume = Math.min(1, Math.max(0, v));
  };

  // Not navigator.userAgent: Firefox mirrors a spoofed User-Agent request header into it.
  const IS_FIREFOX = typeof window.mozInnerScreenX === 'number';

  // Must match Firefox's toolkit videocontrols.css; the control bar is in a closed shadow root.
  const FF_BAR_HEIGHT = 40;
  const FF_BAR_PADDING = 9;
  const FF_BUTTON = 30;
  const FF_MIN_WIDTH_WITH_VOLUME = 380;
  const isOverFirefoxVolume = (video, e) => {
    const rect = video.getBoundingClientRect();
    if (rect.width < FF_MIN_WIDTH_WITH_VOLUME) return false;
    if (e.clientY < rect.bottom - FF_BAR_HEIGHT || e.clientY > rect.bottom) return false;
    const hasCaptions = Array.prototype.some.call(video.textTracks,
      (t) => t.kind === 'subtitles' || t.kind === 'captions');
    const right = rect.right - FF_BAR_PADDING
      - (document.fullscreenEnabled ? FF_BUTTON : 0)
      - (hasCaptions ? FF_BUTTON : 0);
    const volumeStack = rect.width >= 420 ? 70 : 58;
    return e.clientX <= right && e.clientX >= right - volumeStack - FF_BUTTON;
  };

  // Must match Chromium's native media controls layout (measured in Brave 158).
  const CR_ROW_TOP = 66;
  const CR_ROW_BOTTOM = 30;
  const CR_BUTTON = 48;
  const CR_GAP = 4;
  const CR_VOLUME_PILL = 112;
  const CR_MIN_WIDTH_WITH_VOLUME = 380;
  const isOverChromiumVolume = (video, e) => {
    const rect = video.getBoundingClientRect();
    if (rect.width < CR_MIN_WIDTH_WITH_VOLUME) return false;
    if (e.clientY < rect.bottom - CR_ROW_TOP || e.clientY > rect.bottom - CR_ROW_BOTTOM) return false;
    const right = rect.right - CR_BUTTON - (document.fullscreenEnabled ? CR_BUTTON : 0) - CR_GAP;
    return e.clientX <= right && e.clientX >= right - CR_VOLUME_PILL;
  };
  const isOverVolume = (video, e) => (IS_FIREFOX ? isOverFirefoxVolume(video, e) : isOverChromiumVolume(video, e));

  const install = () => {
    // Keys pressed while a native control (timeline) is focused never reach page listeners; pull focus back to the video.
    let refocusing = false;
    const pendingRefocus = new WeakSet();
    const refocus = (video) => {
      if (pendingRefocus.has(video)) return;
      pendingRefocus.add(video);
      const run = () => {
        // Refocusing while the button is still down cancels a timeline drag in Firefox; mouseup never reaches the page.
        if (video.matches(':active')) {
          requestAnimationFrame(run);
          return;
        }
        pendingRefocus.delete(video);
        if (video.getRootNode().activeElement !== video) return;
        refocusing = true;
        video.blur();
        video.focus({ preventScroll: true });
        refocusing = false;
      };
      setTimeout(run, 0);
    };
    window.addEventListener('focusin', (e) => {
      if (refocusing) return;
      const video = findVideo(e);
      if (video && video.controls) refocus(video);
    }, true);
    // Clicking the timeline again while the video already has focus fires no focusin.
    window.addEventListener('seeking', (e) => {
      const video = e.target;
      if (video instanceof HTMLVideoElement && video.controls && video.matches(':active')) refocus(video);
    }, true);

    window.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const video = findVideo(e);
      if (!video || !video.controls) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      const step = e.shiftKey ? SHIFT_STEP : STEP;
      seek(video, e.key === 'ArrowRight' ? step : -step);
    }, true);

    let wheelAcc = 0;
    let wheelTarget = null;
    let wheelShift = false;
    const wheelDirection = (e, target) => {
      if (target !== wheelTarget || e.shiftKey !== wheelShift) {
        wheelTarget = target;
        wheelShift = e.shiftKey;
        wheelAcc = 0;
      }
      const unit = e.deltaMode === 0 ? 1 : WHEEL_NOTCH;
      // Chromium turns Shift+wheel into horizontal scroll, so the delta arrives in deltaX.
      const delta = (e.shiftKey ? (e.deltaY || e.deltaX) : e.deltaY) * unit;
      // Mouse notches arrive as one event of varying size (100, 120, ...): exactly one step each, or leftovers add extra steps.
      if (Math.abs(delta) >= WHEEL_NOTCH / 2) {
        wheelAcc = 0;
        return delta < 0;
      }
      if (Math.sign(delta) !== Math.sign(wheelAcc)) wheelAcc = 0;
      wheelAcc += delta;
      if (Math.abs(wheelAcc) < WHEEL_NOTCH) return null;
      const up = wheelAcc < 0;
      wheelAcc = 0;
      return up;
    };

    const onMediaChromeWheel = (e) => {
      const path = e.composedPath();
      const controller = path.find((n) => n instanceof Element && n.localName === 'media-controller');
      if (!controller) return false;
      const media = controller.querySelector('[slot="media"]');
      if (!media) return false;
      const onTime = path.some((n) => n instanceof Element && /-time-range$/.test(n.localName));
      const onVolume = !onTime && path.some((n) => n instanceof Element
        && (n.localName === 'media-volume-range' || n.localName === 'media-mute-button'));
      if (!onTime && !onVolume) return false;

      e.preventDefault();
      e.stopImmediatePropagation();
      const up = wheelDirection(e, media);
      if (up === null) return true;
      if (onTime) {
        const step = e.shiftKey ? SHIFT_STEP : STEP;
        seek(media, up ? step : -step);
      } else {
        changeVolume(media, up);
      }
      return true;
    };

    window.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (onMediaChromeWheel(e)) return;
      const video = findVideo(e);
      if (!video || !video.controls) return;
      const rect = video.getBoundingClientRect();
      const onVolume = isOverVolume(video, e);
      if (!onVolume && (e.clientY < rect.bottom - TIMELINE_BAND || e.clientY > rect.bottom)) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      const up = wheelDirection(e, video);
      if (up === null) return;
      if (onVolume) {
        changeVolume(video, up);
        saveVolume(video);
        return;
      }
      const step = e.shiftKey ? SHIFT_STEP : STEP;
      seek(video, up ? step : -step);
    }, { capture: true, passive: false });
  };

  const VOLUME_KEY = 'volume';
  const PLAYBACK_START_MS = 500;
  const DRAG_GAP_MS = 1500;
  const known = new WeakMap();
  const startedAt = new WeakMap();
  let userChangedAt = -Infinity;

  const remember = (video) => known.set(video, { volume: video.volume, muted: video.muted });

  // Only the part that changed is saved: muting a video the site turned down must not save the site's level.
  const saveVolume = (video) => {
    const before = known.get(video);
    if (!before) return;
    const saved = { volume: 1, muted: false, ...GM_getValue(VOLUME_KEY, null) };
    if (video.volume !== before.volume) saved.volume = video.volume;
    if (video.muted !== before.muted) saved.muted = video.muted;
    remember(video);
    GM_setValue(VOLUME_KEY, saved);
  };

  // Clicks on the native controls never reach the page; they only show up as focus on the video plus user activation.
  const isUserChange = (video) => {
    const now = performance.now();
    if (video.getRootNode().activeElement !== video) return false;
    // Sites often set their own volume as soon as playback starts, right after the user's click on play.
    if (now - (startedAt.get(video) ?? -Infinity) < PLAYBACK_START_MS) return false;
    // Activation runs out after a few seconds, also in the middle of a long drag on the slider.
    const active = navigator.userActivation?.isActive ?? true;
    if (!active && now - userChangedAt > DRAG_GAP_MS) return false;
    userChangedAt = now;
    return true;
  };

  const autoplayBlocked = new WeakSet();
  const prepare = (video) => {
    if (!video.controls || video.dataset.bnvReady) return;
    video.dataset.bnvReady = '1';
    remember(video);
    if (video.autoplay) {
      video.autoplay = false;
      // Without autoplay, Chromium stops buffering a paused video after a few seconds of data.
      video.preload = 'auto';
      autoplayBlocked.add(video);
    }
    const saved = GM_getValue(VOLUME_KEY, null);
    if (saved) {
      video.volume = saved.volume;
      video.muted = saved.muted;
    }
  };
  for (const type of ['loadstart', 'loadedmetadata', 'canplay', 'play']) {
    window.addEventListener(type, (e) => {
      if (e.target instanceof HTMLVideoElement) startedAt.set(e.target, performance.now());
    }, true);
  }
  window.addEventListener('loadstart', (e) => {
    if (e.target instanceof HTMLVideoElement) prepare(e.target);
  }, true);
  window.addEventListener('play', (e) => {
    const video = e.target;
    if (!autoplayBlocked.has(video)) return;
    if (navigator.userActivation && !navigator.userActivation.isActive) {
      video.pause();
      return;
    }
    autoplayBlocked.delete(video);
  }, true);
  window.addEventListener('volumechange', (e) => {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement) || !video.dataset.bnvReady) return;
    if (isUserChange(video)) saveVolume(video);
    else remember(video);
  }, true);
  const prepareExisting = () => document.querySelectorAll('video').forEach((v) => {
    const wasPlaying = !v.paused;
    if (v.autoplay && wasPlaying && navigator.userActivation && !navigator.userActivation.isActive) v.pause();
    prepare(v);
  });
  document.addEventListener('DOMContentLoaded', prepareExisting);
  prepareExisting();

  const deferBackgroundLoads = () => {
    const parked = new Map();
    const park = (video) => {
      if (!document.hidden || parked.has(video)) return;
      const src = video.currentSrc || video.src;
      if (!/^(https?|file):/i.test(src)) return;
      // With <source> children, dropping src would just restart source selection and load again.
      if (!video.hasAttribute('src') && video.querySelector('source')) return;
      parked.set(video, {
        src,
        autoplay: video.autoplay,
        preload: video.getAttribute('preload'),
        time: video.currentTime,
      });
      video.autoplay = false;
      video.preload = 'none';
      video.removeAttribute('src');
      video.load();
    };
    const onLoadStart = (e) => {
      if (e.target instanceof HTMLVideoElement) park(e.target);
    };
    const scan = () => document.querySelectorAll('video').forEach((v) => {
      if (v.networkState === HTMLMediaElement.NETWORK_LOADING) park(v);
    });
    const onVisible = () => {
      if (document.hidden) return;
      window.removeEventListener('loadstart', onLoadStart, true);
      document.removeEventListener('DOMContentLoaded', scan);
      document.removeEventListener('visibilitychange', onVisible);
      for (const [video, s] of parked) {
        if (s.preload === null) video.removeAttribute('preload');
        else video.setAttribute('preload', s.preload);
        video.autoplay = s.autoplay;
        video.src = s.src;
        if (s.time) video.currentTime = s.time;
        if (s.autoplay) video.play().catch(() => {});
      }
      parked.clear();
    };
    window.addEventListener('loadstart', onLoadStart, true);
    document.addEventListener('DOMContentLoaded', scan);
    document.addEventListener('visibilitychange', onVisible);
    scan();
  };
  if (document.hidden) deferBackgroundLoads();

  // Media events do not bubble; they only reach window in the capture phase.
  const onMedia = (e) => {
    const t = e.target;
    if (!(t instanceof HTMLVideoElement) && !(t instanceof Element && t.localName.endsWith('-video'))) return;
    window.removeEventListener('loadedmetadata', onMedia, true);
    window.removeEventListener('play', onMedia, true);
    install();
  };
  window.addEventListener('loadedmetadata', onMedia, true);
  window.addEventListener('play', onMedia, true);
})();
