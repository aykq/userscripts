// ==UserScript==
// @name         Better Native Video
// @namespace    https://github.com/aykq/userscripts
// @version      1.18
// @description  Left/Right arrows and the mouse wheel over the timeline seek 10 seconds (30 with Shift) on native HTML5 video controls, which no longer autoplay and remember the last volume; the wheel over the mute button and volume slider changes volume, a button next to them sets the playback speed, and in Firefox videos opened in background tabs wait to download until the tab is shown. On media-chrome players (Immich) the wheel seeks over the timeline and changes volume over the volume control.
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
  const CR_ROW_BOTTOM = 30;
  const CR_MIN_WIDTH_WITH_VOLUME = 380;
  const CR_LAYOUTS = [
    { button: 48, padding: 0, pill: 116, pillHeight: 36, pillGap: 4, rowTop: 66 },
    { button: 64, padding: 16, pill: 132, pillHeight: 44, pillGap: 8, rowTop: 82 },
  ];
  const crLayout = (width) => CR_LAYOUTS[width >= 1441 ? 1 : 0];
  const hasFullscreenButton = (video) => document.fullscreenEnabled && !video.controlsList?.contains('nofullscreen');

  const SPEED_MIN_VIDEO_WIDTH = 440;
  const SPEED_STEP = 0.25;
  const SPEED_MAX = 4;
  const SPEED_FONT = 'Roboto, "Segoe UI", system-ui, sans-serif';
  const speedText = (video) => `${Math.round(video.playbackRate * 100) / 100}x`;
  const changeSpeed = (video, up) => {
    video.playbackRate = Math.min(SPEED_MAX, Math.max(SPEED_STEP, video.playbackRate + (up ? SPEED_STEP : -SPEED_STEP)));
  };

  // Chromium only lets a page style its controls: the label is the list marker of an empty part of the bar, and a layer outside the bar takes the clicks.
  const SPEED_ATTRIBUTE = 'data-bnv-speed';
  const SPEED_HOVER_ATTRIBUTE = 'data-bnv-speed-hover';
  const speedCss = ({ button, pillHeight, pillGap: gap, rowTop }) => {
    const video = `video[${SPEED_ATTRIBUTE}="${button}"]`;
    const part = '::-webkit-media-controls-volume-control-';
    const color = 'rgba(32, 33, 36, 0.71)';
    const r = pillHeight / 2;
    // No width at all while the volume control is as narrow as its button, which means closed.
    const width = (full) => `clamp(0px, (100% - ${button + 1}px) * 99, ${full}) ${pillHeight}px no-repeat`;
    const cap = (center) => `radial-gradient(circle ${r}px at ${center} 50%, ${color} ${r - 0.5}px, transparent ${r}px)`;
    // Chromium forces the first background layer of this part to none, so the first one here is a dummy.
    return `${video}${part}container {
      margin-right: ${button}px !important;
      background: none, ${cap(`${r}px`)} left 50% / ${width(`${r}px`)},
        ${cap('0')} right ${gap}px top 50% / ${width(`${r}px`)},
        linear-gradient(${color}, ${color}) ${r}px 50% / ${width(`100% - ${pillHeight + gap}px`)} !important;
    }
    ${video}${part}hover-background {
      display: list-item !important; list-style: var(--bnv-speed, "1x") inside !important;
      box-sizing: border-box !important; inset: ${(button - pillHeight) / 2}px auto auto calc(100% + 2px) !important;
      width: ${button - 4}px !important; height: ${pillHeight}px !important; margin: 0 !important; padding: 0 !important;
      border-radius: ${r}px !important; opacity: 1 !important; pointer-events: none !important;
      background: rgba(32, 33, 36, 0) !important; transition: background-color 0.25s ease !important;
      color: #fff !important; font: 400 ${button > 48 ? 16 : 14}px/${pillHeight}px Roboto-Regular, Roboto, sans-serif !important;
      text-align: center !important; text-indent: 0 !important; letter-spacing: normal !important; white-space: nowrap !important;
    }
    ${video}[${SPEED_HOVER_ATTRIBUTE}]${part}hover-background { background: ${color} !important; }
    ${video}::-webkit-media-controls-overlay-enclosure {
      display: block !important; position: absolute !important; z-index: 1 !important; cursor: pointer !important;
      inset: auto var(--bnv-speed-right, ${button * 2}px) ${CR_ROW_BOTTOM}px auto !important;
      width: ${button}px !important; height: ${rowTop - CR_ROW_BOTTOM}px !important; pointer-events: auto !important;
    }
    ${video}[${SPEED_HOVER_ATTRIBUTE}="rest"]::-webkit-media-controls-overlay-enclosure { display: none !important; }`;
  };
  let speedSheet = null;
  const updateSpeedLabel = (video) => {
    if (IS_FIREFOX) return;
    const { width } = video.getBoundingClientRect();
    if (!video.controls || width < SPEED_MIN_VIDEO_WIDTH) {
      video.removeAttribute(SPEED_ATTRIBUTE);
      return;
    }
    if (!speedSheet) {
      speedSheet = new CSSStyleSheet();
      speedSheet.replaceSync(CR_LAYOUTS.map(speedCss).join('\n'));
    }
    const root = video.getRootNode();
    if (root.adoptedStyleSheets && !root.adoptedStyleSheets.includes(speedSheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, speedSheet];
    const layout = crLayout(width);
    const size = String(layout.button);
    if (video.getAttribute(SPEED_ATTRIBUTE) !== size) video.setAttribute(SPEED_ATTRIBUTE, size);
    const values = { '--bnv-speed': `"${speedText(video)}"`, '--bnv-speed-right': `${crSpeedRight(video, layout)}px` };
    for (const [name, value] of Object.entries(values)) {
      if (video.style.getPropertyValue(name) !== value) video.style.setProperty(name, value);
    }
  };
  const crSpeedRight = (video, layout) => layout.padding + layout.button * (hasFullscreenButton(video) ? 2 : 1);
  const isInChromiumRow = (e, rect, layout) => e.clientY >= rect.bottom - layout.rowTop && e.clientY <= rect.bottom - CR_ROW_BOTTOM;
  const isOverChromiumSpeed = (video, e) => {
    if (!video.hasAttribute(SPEED_ATTRIBUTE)) return false;
    const rect = video.getBoundingClientRect();
    const layout = crLayout(rect.width);
    const right = rect.right - crSpeedRight(video, layout);
    return isInChromiumRow(e, rect, layout) && e.clientX <= right && e.clientX > right - layout.button;
  };
  const isOverChromiumVolume = (video, e) => {
    const rect = video.getBoundingClientRect();
    if (rect.width < CR_MIN_WIDTH_WITH_VOLUME) return false;
    const layout = crLayout(rect.width);
    const right = rect.right - crSpeedRight(video, layout) - (video.hasAttribute(SPEED_ATTRIBUTE) ? layout.button : 0);
    return isInChromiumRow(e, rect, layout) && e.clientX <= right && e.clientX >= right - layout.pill;
  };
  const isOverVolume = (video, e) => (IS_FIREFOX ? isOverFirefoxVolume(video, e) : isOverChromiumVolume(video, e));

  const createChromiumSpeed = () => {
    let hovered = null;
    let restTimer = 0;
    let last = null;
    // Chromium hides the bar unless the mouse is over it 2.5 seconds after the last move, so the click layer steps aside at that moment.
    const setLayer = (video, state, next, ms) => {
      if (video.getAttribute(SPEED_HOVER_ATTRIBUTE) !== state) video.setAttribute(SPEED_HOVER_ATTRIBUTE, state);
      restTimer = next && setTimeout(next, ms);
    };
    const setHovered = (video) => {
      clearTimeout(restTimer);
      if (video !== hovered) hovered?.removeAttribute(SPEED_HOVER_ATTRIBUTE);
      hovered = video;
      if (video) setLayer(video, '', () => setLayer(video, 'rest', () => setLayer(video, ''), 250), 2350);
    };
    // These start the 2.5 seconds again.
    for (const type of ['play', 'seeking', 'keydown', 'click']) window.addEventListener(type, () => setHovered(hovered), true);
    document.addEventListener('mouseleave', () => setHovered(null));
    return {
      videoAt: (e, video) => (video && isOverChromiumSpeed(video, e) ? video : null),
      onMove: (e, video) => {
        if (video) updateSpeedLabel(video);
        // The layer stepping aside can itself cause a mousemove, at the same place.
        if (hovered && last && e.clientX === last.clientX && e.clientY === last.clientY) return;
        last = e;
        setHovered(video && isOverChromiumSpeed(video, e) ? video : null);
      },
    };
  };

  const FF_SPEED_WIDTH = 48;
  const FF_SPEED_HEIGHT = 36;
  const FF_IDLE_MS = 2000;
  const FF_FADE_MS = 150;

  // Firefox's controls cannot be styled, and only a popover can be shown above a fullscreen <video>.
  const createFirefoxSpeed = () => {
    const host = document.createElement('div');
    host.popover = 'manual';
    host.style.cssText = `all:initial;position:fixed;inset:auto;margin:0;padding:0;border:0;background:none;overflow:visible;width:${FF_SPEED_WIDTH}px;height:${FF_SPEED_HEIGHT}px;z-index:2147483647`;
    const root = host.attachShadow({ mode: 'closed' });
    const resting = 'rgba(32, 33, 36, 0.68)';
    const hovered = 'rgba(75, 78, 84, 0.9)';
    const button = document.createElement('div');
    button.style.cssText = `box-sizing:border-box;width:100%;height:100%;display:flex;align-items:center;justify-content:center;border-radius:18px;color:#fff;font:500 14px/1 ${SPEED_FONT};cursor:pointer;user-select:none;transition:opacity ${FF_FADE_MS}ms ease,background-color ${FF_FADE_MS}ms ease`;
    root.append(button);

    let video = null;
    let hideTimer = 0;
    let fadeTimer = 0;
    let follow = 0;
    let last = null;

    const showLabel = () => { button.textContent = speedText(video); };
    const setVisible = (visible) => {
      button.style.opacity = visible ? '1' : '0';
      host.style.pointerEvents = visible ? 'auto' : 'none';
    };

    const isUnder = (e) => {
      const r = host.getBoundingClientRect();
      return r.width > 0 && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    };
    // While a <video> is fullscreen, the mouse goes to it even over this popover, so there only the position tells.
    const owns = (e) => follow !== 0
      && (e.composedPath().includes(host) || (document.fullscreenElement === video && isUnder(e)));

    const fits = () => {
      const r = video.getBoundingClientRect();
      return video.isConnected && video.controls && r.width >= SPEED_MIN_VIDEO_WIDTH
        && r.bottom <= window.innerHeight + 1 && r.bottom >= FF_SPEED_HEIGHT;
    };
    const place = () => {
      if (!fits()) {
        hide();
        return;
      }
      const r = video.getBoundingClientRect();
      host.style.left = `${r.right - FF_BAR_PADDING - FF_SPEED_WIDTH}px`;
      host.style.top = `${r.bottom - FF_BAR_HEIGHT - 4 - FF_SPEED_HEIGHT}px`;
    };

    const stop = () => {
      clearTimeout(hideTimer);
      clearTimeout(fadeTimer);
      clearInterval(follow);
      follow = 0;
    };
    const close = () => {
      stop();
      if (host.matches(':popover-open')) host.hidePopover();
    };
    const hide = () => {
      if (!follow) return;
      stop();
      setVisible(false);
      fadeTimer = setTimeout(close, FF_FADE_MS);
    };
    // The bar also stays while the mouse is on it, and until the video is first played.
    const isBarKept = () => (video.paused && video.played.length === 0) || isUnder(last)
      || last.clientY >= video.getBoundingClientRect().bottom - FF_BAR_HEIGHT;
    const hideWhenIdle = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (isBarKept()) hideWhenIdle();
        else hide();
      }, FF_IDLE_MS);
    };
    const show = (next) => {
      if (video !== next) {
        video?.removeEventListener('ratechange', showLabel);
        video = next;
        video.addEventListener('ratechange', showLabel);
      }
      if (!fits()) {
        hide();
        return;
      }
      clearTimeout(fadeTimer);
      if (!host.isConnected) document.documentElement.append(host);
      if (!host.matches(':popover-open')) {
        setVisible(false);
        host.showPopover();
        // The browser has to see the hidden state first, or there is nothing to animate from.
        button.getBoundingClientRect();
      }
      setVisible(true);
      if (!follow) follow = setInterval(place, 250);
      showLabel();
      place();
      hideWhenIdle();
    };

    host.addEventListener('mousedown', (e) => e.preventDefault());
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) {
      host.addEventListener(type, (e) => e.stopPropagation());
    }
    // Not faded: a popover left open would end up under the fullscreen video.
    document.addEventListener('fullscreenchange', close);
    document.addEventListener('mouseleave', hide);

    return {
      videoAt: (e) => (owns(e) ? video : null),
      onMove: (e, over) => {
        last = e;
        const target = owns(e) ? video : over;
        if (!target) {
          hide();
          return;
        }
        show(target);
        button.style.backgroundColor = owns(e) ? hovered : resting;
      },
    };
  };

  const install = () => {
    const speed = IS_FIREFOX ? createFirefoxSpeed() : createChromiumSpeed();
    const pointer = { x: NaN, y: NaN };
    let menuVideo = null;
    window.addEventListener('mousemove', (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      const video = findVideo(e);
      const native = video && video.controls ? video : null;
      speed.onMove(e, native);
    }, true);
    const updateAllSpeedLabels = () => document.querySelectorAll('video').forEach(updateSpeedLabel);
    for (const type of ['loadedmetadata', 'ratechange']) {
      window.addEventListener(type, (e) => {
        if (e.target instanceof HTMLVideoElement) updateSpeedLabel(e.target);
      }, true);
    }
    // Without this, a click on the speed would also play or pause the video, also when the mouse is let go beside it.
    let pressed = null;
    window.addEventListener('pointerdown', (e) => { pressed = speed.videoAt(e, findVideo(e)); }, true);
    window.addEventListener('click', (e) => {
      const video = speed.videoAt(e, findVideo(e));
      const wasPressed = pressed;
      pressed = null;
      if (!video && !wasPressed) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (video) video.playbackRate = 1;
    }, true);
    window.addEventListener('resize', updateAllSpeedLabels);
    document.addEventListener('fullscreenchange', updateAllSpeedLabels);
    updateAllSpeedLabels();

    const isPointerOverMenuButton = (video) => {
      const r = video.getBoundingClientRect();
      const { button, padding, rowTop } = crLayout(r.width);
      return !IS_FIREFOX && pointer.x >= r.right - padding - button && pointer.x <= r.right - padding
        && pointer.y >= r.bottom - rowTop && pointer.y <= r.bottom - CR_ROW_BOTTOM;
    };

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
      if (!video || !video.controls) return;
      // Chromium's three-dot menu closes when it loses focus, so focus stays there until something is picked.
      if (isPointerOverMenuButton(video)) menuVideo = video;
      else refocus(video);
    }, true);
    window.addEventListener('ratechange', (e) => {
      if (e.target !== menuVideo) return;
      menuVideo = null;
      refocus(e.target);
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
      const video = findVideo(e);
      const speedVideo = speed.videoAt(e, video);
      if (speedVideo) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const up = wheelDirection(e, speed);
        if (up !== null) changeSpeed(speedVideo, up);
        return;
      }
      if (onMediaChromeWheel(e)) return;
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
