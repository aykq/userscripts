// ==UserScript==
// @name         YouTube Stop Autoplay + HQ Thumbnail
// @namespace    https://github.com/aykq/userscripts
// @version      1.28
// @description  Stops YouTube videos from autoplaying and shows a high quality thumbnail until you click. Adds scroll controls for volume (up to 300%), speed (0.25x-8x) and seeking, remembers your video quality, and jumps to chapter starts with a middle click on the progress bar. Can raise YouTube's read-ahead buffer to about two minutes. Every mouse control, the look tweaks and the buffer option can be switched on or off from the userscript manager menu.
// @author       aykq
// @license      MIT
// @homepageURL  https://github.com/aykq/userscripts
// @supportURL   https://github.com/aykq/userscripts/issues
// @downloadURL  https://raw.githubusercontent.com/aykq/userscripts/main/scripts/yt-watch-stop-autoplay.user.js
// @updateURL    https://raw.githubusercontent.com/aykq/userscripts/main/scripts/yt-watch-stop-autoplay.user.js
// @match        https://www.youtube.com/*
// @run-at       document-start
// @inject-into  page
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// ==/UserScript==

(function () {
    'use strict';

    let playAllowed = false;
    let allowedVideoId = null;
    let navigating = false;
    let currentVideoId = null;
    let overlayEl = null;

    const THEATER_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

    function persistTheaterCookie() {
        const match = document.cookie.match(/(?:^|; )wide=([^;]*)/);
        if (!match) return;
        document.cookie = `wide=${match[1]}; domain=.youtube.com; path=/; max-age=${THEATER_COOKIE_MAX_AGE}; samesite=lax`;
    }

    persistTheaterCookie();
    window.addEventListener('pagehide', persistTheaterCookie);
    if (window.cookieStore) {
        cookieStore.addEventListener('change', (event) => {
            if (event.changed.some((c) => c.name === 'wide' && c.expires === null)) persistTheaterCookie();
        });
    }

    function isMainVideo(el) {
        return el instanceof HTMLMediaElement &&
            (el.closest('#movie_player') || el.closest('#shorts-player') || el.closest('#c4-player'));
    }

    function isPlayAllowed(video) {
        if (playAllowed) return true;
        if (navigating || !allowedVideoId) return false;
        const player = video.closest('#movie_player, #shorts-player, #c4-player');
        if (player?.getVideoData?.().video_id !== allowedVideoId) return false;
        // The player can still report the old id while the URL already names the next video
        const urlId = new URLSearchParams(location.search).get('v') || /^\/shorts\/([^/]+)/.exec(location.pathname)?.[1];
        return !urlId || urlId === allowedVideoId;
    }

    function isLiveVideo(video) {
        const player = video.closest('#movie_player, #shorts-player, #c4-player');
        return !!(player && typeof player.getVideoData === 'function' && player.getVideoData().isLive);
    }

    const SETTING_LABELS = {
        wheelSpeed: 'Scroll: playback speed (left column)',
        wheelSeek: 'Scroll: seek (middle column)',
        wheelVolume: 'Scroll: volume (right column)',
        clickResetSpeed: 'Click: reset speed to 1x (left column)',
        clickPlayPause: 'Click: play/pause (middle column)',
        middleChapter: 'Middle click: jump to chapter start (progress bar)',
        emptyClickToggle: 'Click on unused areas: play/pause (no YouTube icon)',
        opaque: 'Opaque overlays',
        noBlur: 'Remove blur',
        bufferBoost: 'Buffer: read further ahead (experimental)',
        bufferHighQuota: 'Buffer: higher memory quota (needs the browser flag, see README)',
    };
    const cfg = {
        wheelSpeed: true, wheelSeek: true, wheelVolume: true,
        clickResetSpeed: true, clickPlayPause: true, middleChapter: true,
        emptyClickToggle: true, opaque: false, noBlur: false,
        bufferBoost: true, bufferHighQuota: false,
        ...GM_getValue('cfg', {}),
    };

    let bufferStatus = 'searching';

    function registerMenu() {
        for (const key of Object.keys(SETTING_LABELS)) {
            const suffix = key === 'bufferBoost' ? ` [${bufferStatus}]` : '';
            GM_registerMenuCommand(`${cfg[key] ? '✔' : '✖'} ${SETTING_LABELS[key]}${suffix}`, () => {
                cfg[key] = !cfg[key];
                GM_setValue('cfg', cfg);
                applyLook();
                registerMenu();
            }, { id: key, autoClose: false });
        }
    }

    function setBufferStatus(next) {
        if (bufferStatus === next) return;
        bufferStatus = next;
        if (window === window.top) registerMenu();
    }

    if (window === window.top) registerMenu();

    const BUFFER_DEFAULT_BYTES = 20971520;
    const BUFFER_PROFILES = {
        normal: { multiplier: 6, maxBytes: 134217728 },
        high: { multiplier: 8, maxBytes: 301989888 },
    };
    const BUFFER_FIELD_FALLBACKS = ['xa', 'Ha'];
    const BUFFER_FIELD_PATTERNS = [
        /this\.([A-Za-z_$][\w$]*)=20971520;this\.[A-Za-z_$][\w$]*=8388608;this\.[A-Za-z_$][\w$]*=120;/,
        /this\.([A-Za-z_$][\w$]*)=20971520;this\.[A-Za-z_$][\w$]*=8388608;/,
        /this\.([A-Za-z_$][\w$]*)=20971520;/g,
    ];
    const bufferTrapNames = new Set();

    function scaleBufferBytes(raw) {
        const profile = cfg.bufferHighQuota ? BUFFER_PROFILES.high : BUFFER_PROFILES.normal;
        return Math.max(raw, Math.min(raw * profile.multiplier, profile.maxBytes));
    }

    function installBufferTrap(name) {
        if (bufferTrapNames.has(name)) return;
        bufferTrapNames.add(name);
        Object.defineProperty(Object.prototype, name, {
            configurable: true,
            enumerable: false,
            get() { return undefined; },
            set(value) {
                if (value === BUFFER_DEFAULT_BYTES) {
                    let raw = value;
                    Object.defineProperty(this, name, {
                        configurable: true,
                        enumerable: true,
                        get() { return cfg.bufferBoost ? scaleBufferBytes(raw) : raw; },
                        set(next) { raw = next; },
                    });
                    setBufferStatus('active');
                } else {
                    Object.defineProperty(this, name, { configurable: true, enumerable: true, writable: true, value });
                }
            },
        });
        if (bufferStatus !== 'active') setBufferStatus('ready');
    }

    function findBufferField(source) {
        for (const pattern of BUFFER_FIELD_PATTERNS) {
            if (pattern.global) {
                const all = [...source.matchAll(pattern)];
                if (all.length === 1) return all[0][1];
            } else {
                const found = source.match(pattern);
                if (found) return found[1];
            }
        }
        return null;
    }

    function readBufferCache() {
        const cache = GM_getValue('bufferFields', null);
        if (cache && cache.variants && Array.isArray(cache.previous)) return cache;
        return { hash: null, variants: {}, previous: [] };
    }

    function markBufferFieldMissing() {
        if (bufferStatus !== 'active') setBufferStatus('field not found');
    }

    async function discoverBufferField() {
        const path = window.ytcfg?.get?.('PLAYER_JS_URL') || document.querySelector('script[src*="/base.js"]')?.getAttribute('src');
        if (!path) return false;
        const match = path.match(/\/s\/player\/([^/]+)\/([^/]+)\//);
        if (!match) return false;
        const [, hash, variant] = match;
        const known = readBufferCache();
        if (known.hash === hash && variant in known.variants) {
            if (!known.variants[variant]) markBufferFieldMissing();
            return true;
        }
        try {
            const name = findBufferField(await (await fetch(path)).text());
            const cache = readBufferCache();
            if (cache.hash !== hash) {
                const old = Object.values(cache.variants).filter(Boolean);
                if (old.length) cache.previous = old;
                cache.hash = hash;
                cache.variants = {};
            }
            cache.variants[variant] = name;
            GM_setValue('bufferFields', cache);
            if (name) installBufferTrap(name);
            else markBufferFieldMissing();
        } catch (error) {}
        return true;
    }

    const startCache = readBufferCache();
    const startNames = [...Object.values(startCache.variants).filter(Boolean), ...startCache.previous];
    for (const name of new Set(startNames.length ? startNames : BUFFER_FIELD_FALLBACKS)) installBufferTrap(name);
    let bufferDiscoveryTries = 0;
    (function pollBufferDiscovery() {
        discoverBufferField().then((done) => {
            if (!done && ++bufferDiscoveryTries < 60) setTimeout(pollBufferDiscovery, 250);
        });
    })();

    const OPAQUE_CSS = `
        html { --yt-sys-color-baseline--overlay-background-medium-light: rgb(0,0,0) !important; --yt-sys-color-baseline--overlay-background-medium: rgb(0,0,0) !important; }
        html, [light] { --yt-frosted-glass-desktop: rgba(255,255,255,1) !important; }
        html[dark], [dark] { --yt-frosted-glass-desktop: rgba(15,15,15,1) !important; }
        html[dark] #frosted-glass { background-color: rgb(15,15,15) !important; }
        html:not([dark]) #frosted-glass { background-color: rgb(255,255,255) !important; }
        .ytPlayerQuickActionButtonsHost,
        .ytp-suggested-action-badge,
        .ytp-featured-product.ytp-suggested-action-badge,
        .ytTooltipContainerPlayerTooltipContentBlurred,
        .ytPlayerOverlayVideoDetailsRendererFrostedGlass { background-color: rgb(0,0,0) !important; }
        .ytChannelAttributionViewModelHost { background-color: rgb(40,40,40) !important; }
    `;
    const NO_BLUR_CSS = `
        * { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
    `;
    const RED_BARS_CSS = `
        html, [light], html[dark], [dark] { --yt-spec-red-indicator: #FF0000 !important; }
        .ytp-play-progress,
        .ytChapteredProgressBarChapteredPlayerBarChapterSeen,
        .ytChapteredProgressBarChapteredPlayerBarFill,
        .ytFocusedChapterProgressBarLineProgressBarPlayed,
        .ytProgressBarLineProgressBarPlayed,
        .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment,
        .ytwThumbnailOverlayResumePlaybackRendererThumbnailOverlayResumePlaybackProgress,
        #progress.yt-page-navigation-progress,
        ytd-thumbnail-overlay-resume-playback-renderer #progress.ytd-thumbnail-overlay-resume-playback-renderer { background: #FF0000 !important; }
        .ytp-scrubber-button,
        .ytProgressBarPlayheadProgressBarPlayheadDot { background-color: #FF0000 !important; }
    `;

    const opaqueStyle = document.createElement('style');
    opaqueStyle.id = 'yt-stop-autoplay-opaque';
    function applyLook() {
        opaqueStyle.textContent = (cfg.opaque ? OPAQUE_CSS : '') + (cfg.noBlur ? NO_BLUR_CSS : '') + RED_BARS_CSS;
    }
    applyLook();
    (document.head || document.documentElement).appendChild(opaqueStyle);

    const nativePlay = HTMLMediaElement.prototype.play;

    HTMLMediaElement.prototype.play = function (...args) {
        if (isMainVideo(this) && !isPlayAllowed(this)) {
            watchForPlayer();
            return Promise.reject(new DOMException('play() blocked', 'NotAllowedError'));
        }
        return nativePlay.apply(this, args);
    };

    document.addEventListener('play', (event) => {
        const target = event.target;
        if (isMainVideo(target) && !isPlayAllowed(target)) {
            target.pause();
            if (!isLiveVideo(target)) target.currentTime = 0;
            watchForPlayer();
        }
    }, true);

    function findActivePlayer() {
        const ids = location.pathname?.startsWith('/shorts/')
            ? ['shorts-player', 'movie_player', 'c4-player']
            : ['movie_player', 'shorts-player', 'c4-player'];
        let hidden = null;
        for (const id of ids) {
            const player = document.getElementById(id);
            if (!player || typeof player.getVideoData !== 'function') continue;
            const videoId = player.getVideoData().video_id;
            if (!videoId) continue;
            const video = player.querySelector('video.html5-main-video');
            if (!video) continue;
            // YouTube keeps the players of earlier pages in the DOM, hidden and still holding their video id
            if (player.getBoundingClientRect().width > 0) return { player, video, videoId };
            hidden = hidden || { player, video, videoId };
        }
        return hidden;
    }

    function removeOverlay() {
        if (overlayEl) {
            overlayEl.remove();
            overlayEl = null;
        }
    }

    function buildThumbnailUrl(videoId, quality) {
        return `https://i.ytimg.com/vi/${videoId}/${quality}.jpg`;
    }

    function showOverlay(player, videoId) {
        removeOverlay();

        const overlay = document.createElement('div');
        overlay.id = 'ytp-custom-thumbnail-overlay';
        Object.assign(overlay.style, {
            position: 'absolute',
            top: '0',
            left: '0',
            width: '100%',
            height: '100%',
            zIndex: '9999',
            cursor: 'pointer',
            backgroundColor: '#000',
        });

        const img = document.createElement('img');
        Object.assign(img.style, {
            width: '100%',
            height: '100%',
            objectFit: 'contain',
        });
        img.src = buildThumbnailUrl(videoId, 'maxresdefault');
        img.addEventListener('error', function onError() {
            img.removeEventListener('error', onError);
            img.src = buildThumbnailUrl(videoId, 'hqdefault');
        }, { once: true });
        img.addEventListener('load', function onLoad() {
            img.removeEventListener('load', onLoad);
            if (img.naturalWidth === 120 && img.naturalHeight === 90) {
                img.src = buildThumbnailUrl(videoId, 'hqdefault');
            }
        }, { once: true });

        overlay.appendChild(img);
        overlayEl = overlay;

        overlay.addEventListener('click', () => {
            playAllowed = true;
            allowedVideoId = videoId;
            removeOverlay();

            const video = player.querySelector('video.html5-main-video');
            if (video) tryEnsureAudioGraph(video);

            if (typeof player.playVideo === 'function') {
                player.playVideo();
            } else if (video) {
                video.play();
            }
            if (video && isLiveVideo(video) && typeof player.seekToLiveHead === 'function') {
                player.seekToLiveHead();
            }
        }, { once: true });

        if (!player.style.position) {
            player.style.position = 'relative';
        }
        player.appendChild(overlay);
    }

    const PRELOAD_THUMBNAILS = true;
    const PRELOAD_IDLE_MS = 200;
    const PRELOAD_GAP_MS = 50;
    const PRELOAD_MAX_HELD = 24;

    function setupThumbnailPreload() {
        const CARD_LINKS = 'ytd-thumbnail a[href], a.ytLockupViewModelContentImage';
        const warmed = new Set();
        const held = [];
        let lastScroll = performance.now();
        let scanTimer = 0;
        let pending = [];
        let pumping = false;

        const inViewport = (el) => {
            const r = el.getBoundingClientRect();
            return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
        };

        const loadThumb = (videoId, quality) => new Promise((resolve) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = () => resolve(null);
            im.src = buildThumbnailUrl(videoId, quality);
            held.push(im);
            if (held.length > PRELOAD_MAX_HELD) held.shift();
            setTimeout(() => resolve(null), 8000);
        });

        const warm = async (videoId) => {
            const im = await loadThumb(videoId, 'maxresdefault');
            if (!im || (im.naturalWidth === 120 && im.naturalHeight === 90)) {
                await loadThumb(videoId, 'hqdefault');
            }
        };

        const pump = async () => {
            if (pumping) return;
            pumping = true;
            while (pending.length && !document.hidden && performance.now() - lastScroll > PRELOAD_IDLE_MS) {
                const videoId = pending.shift();
                warmed.add(videoId);
                await warm(videoId);
                await new Promise((r) => setTimeout(r, PRELOAD_GAP_MS));
            }
            pumping = false;
        };

        const scan = () => {
            const ids = new Set();
            for (const a of document.querySelectorAll(CARD_LINKS)) {
                if (a.hostname !== location.hostname) continue;
                const id = a.pathname === '/watch'
                    ? new URLSearchParams(a.search).get('v')
                    : /^\/shorts\/([\w-]{11})/.exec(a.pathname)?.[1];
                if (id && !warmed.has(id) && inViewport(a)) ids.add(id);
            }
            pending = [...ids];
            pump();
        };

        window.addEventListener('scroll', () => {
            lastScroll = performance.now();
            clearTimeout(scanTimer);
            scanTimer = setTimeout(scan, PRELOAD_IDLE_MS);
        }, { capture: true, passive: true });
        document.addEventListener('yt-navigate-finish', () => setTimeout(scan, 1500));
        setTimeout(scan, 2000);
    }

    if (PRELOAD_THUMBNAILS) setupThumbnailPreload();

    const MAX_VOLUME_PERCENT = 300;
    const VOLUME_STEP_PERCENT = 5;
    let audioCtx = null;
    let gainNode = null;
    const audioGraphs = new WeakMap();
    let currentVolumePercent = 100;

    function ensureAudioGraph(video) {
        const existing = audioGraphs.get(video);
        if (existing) {
            gainNode = existing;
            return;
        }

        audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
        if (!audioCtx.__ytStopAutoplayResumeWatched) {
            audioCtx.__ytStopAutoplayResumeWatched = true;
            audioCtx.addEventListener('statechange', () => {
                if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
            });
        }
        // A media element gets one source node for life: disconnecting it would leave the video silent for good
        const source = audioCtx.createMediaElementSource(video);
        const gain = audioCtx.createGain();
        gain.gain.value = 1;
        source.connect(gain).connect(audioCtx.destination);
        audioGraphs.set(video, gain);
        gainNode = gain;
    }

    function tryEnsureAudioGraph(video) {
        try {
            ensureAudioGraph(video);
        } catch (e) {}
    }

    function syncVolumeFromPlayer(player) {
        const nativeNow = player.getVolume();
        if (typeof nativeNow !== 'number' || Number.isNaN(nativeNow)) return;

        const boostNow = gainNode ? gainNode.gain.value : 1;
        const live = (boostNow > 1 && nativeNow >= 100) ? 100 * boostNow : nativeNow;

        if (Math.abs(live - currentVolumePercent) > 1) {
            currentVolumePercent = live;
        }
    }

    function stepVolume(current, direction) {
        const s = VOLUME_STEP_PERCENT;
        const next = direction > 0
            ? Math.floor(current / s) * s + s
            : Math.ceil(current / s) * s - s;
        return Math.min(MAX_VOLUME_PERCENT, Math.max(0, next));
    }

    function persistVolume(percent) {
        const volume = Math.min(100, Math.round(percent));
        const now = Date.now();
        const write = (storage, withExpiry) => {
            try {
                const raw = storage.getItem('yt-player-volume');
                const stored = raw ? JSON.parse(raw) : null;
                const data = stored && stored.data ? JSON.parse(stored.data) : { muted: false };
                data.volume = volume;
                const entry = { data: JSON.stringify(data), creation: (stored && stored.creation) || now };
                if (withExpiry) entry.expiration = (stored && stored.expiration) || now + 2592000000;
                storage.setItem('yt-player-volume', JSON.stringify(entry));
            } catch (e) {}
        };
        write(localStorage, true);
        write(sessionStorage, false);
    }

    function applyVolumePercent(player, video, percent) {
        const nativeVolume = Math.min(100, percent);
        if (player.getVolume() !== nativeVolume) {
            player.setVolume(nativeVolume);
        }
        persistVolume(nativeVolume);

        if (percent > 100) {
            tryEnsureAudioGraph(video);
        }
        if (!gainNode) return;

        if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
        gainNode.gain.value = percent > 100 ? percent / 100 : 1;
    }

    function stopCurrentVideo(video) {
        try {
            video.pause();
            if (!isLiveVideo(video)) video.currentTime = 0;
        } catch (e) {}
    }

    const QUALITY_STORAGE_KEY = 'ytStopAutoplay_forcedQuality';
    const QUALITY_ORDER = ['tiny', 'small', 'medium', 'large', 'hd720', 'hd1080', 'hd1440', 'hd2160', 'highres'];
    const QUALITY_BY_HEIGHT = {
        144: 'tiny', 240: 'small', 360: 'medium', 480: 'large', 720: 'hd720',
        1080: 'hd1080', 1440: 'hd1440', 2160: 'hd2160', 4320: 'highres',
    };

    function getStoredQuality() {
        try {
            return localStorage.getItem(QUALITY_STORAGE_KEY);
        } catch (e) {
            return null;
        }
    }

    function setStoredQuality(quality) {
        try {
            localStorage.setItem(QUALITY_STORAGE_KEY, quality);
        } catch (e) {}
    }

    function clearStoredQuality() {
        try {
            localStorage.removeItem(QUALITY_STORAGE_KEY);
        } catch (e) {}
    }

    function pickQuality(stored, available) {
        const real = available.filter((q) => QUALITY_ORDER.includes(q));
        if (!real.length || real.includes(stored)) return stored;
        const limit = QUALITY_ORDER.indexOf(stored);
        const fitting = real.filter((q) => QUALITY_ORDER.indexOf(q) <= limit);
        if (!fitting.length) return null;
        return fitting.reduce((a, b) => (QUALITY_ORDER.indexOf(a) > QUALITY_ORDER.indexOf(b) ? a : b));
    }

    function forceStoredQuality(player) {
        const stored = getStoredQuality();
        if (!QUALITY_ORDER.includes(stored) || typeof player.setPlaybackQualityRange !== 'function') return;

        const available = typeof player.getAvailableQualityLevels === 'function'
            ? player.getAvailableQualityLevels() : [];
        const target = pickQuality(stored, available);
        if (!target) return;

        player.setPlaybackQualityRange(target, target);
    }

    document.addEventListener('click', (event) => {
        const item = event.target instanceof Element && event.target.closest('.ytp-quality-menu .ytp-menuitem');
        if (!item) return;
        const height = /^\s*(\d{3,4})p/.exec(item.textContent || '')?.[1];
        const quality = height && QUALITY_BY_HEIGHT[height];
        if (quality) {
            setStoredQuality(quality);
        } else {
            clearStoredQuality();
        }
    }, true);

    const SPEED_WHEEL = { setting: 'wheelSpeed', run: adjustPlaybackSpeed };
    const SEEK_WHEEL = { setting: 'wheelSeek', run: seekVideo };
    const VOLUME_WHEEL = { setting: 'wheelVolume', run: adjustVolume };
    const ZONE_HANDLERS = {
        '0-0': SPEED_WHEEL,
        '1-0': SPEED_WHEEL,
        '0-1': SEEK_WHEEL,
        '1-1': SEEK_WHEEL,
        '0-2': VOLUME_WHEEL,
        '1-2': VOLUME_WHEEL,
    };

    function getZoneKey(event, player) {
        const rect = player.getBoundingClientRect();
        const relX = (event.clientX - rect.left) / rect.width;
        const relY = (event.clientY - rect.top) / rect.height;
        const col = Math.min(2, Math.max(0, Math.floor(relX * 3)));
        const row = Math.min(2, Math.max(0, Math.floor(relY * 3)));
        return `${row}-${col}`;
    }

    const YT_PLAYER_STATE_PLAYING = 1;
    const YT_PLAYER_STATE_BUFFERING = 3;

    const MIN_PLAYBACK_RATE = 0.25;
    const MAX_PLAYBACK_RATE = 8;
    let desiredPlaybackRate = 1;

    const PLAYBACK_RATE_STEP = 0.25;

    let ytRateWhenForced = null;

    function applyPlaybackRate(player, video, rate) {
        if (rate <= 2) {
            player.setPlaybackRate(rate);
            ytRateWhenForced = null;
        } else {
            ytRateWhenForced = player.getPlaybackRate();
        }
        video.playbackRate = rate;
    }

    const rateGuardedVideos = new WeakSet();

    function guardPlaybackRate(video) {
        if (rateGuardedVideos.has(video)) return;
        rateGuardedVideos.add(video);
        video.addEventListener('ratechange', () => {
            if (desiredPlaybackRate <= 2 || video.playbackRate === desiredPlaybackRate) return;
            const active = findActivePlayer();
            if (active && active.player.getPlaybackRate() !== ytRateWhenForced) {
                desiredPlaybackRate = video.playbackRate;
                ytRateWhenForced = null;
                return;
            }
            video.playbackRate = desiredPlaybackRate;
        });
    }

    const WHEEL_NOTCH = 100;
    let wheelAcc = 0;
    let wheelControl = null;

    function wheelDirection(event, control) {
        if (control !== wheelControl) {
            wheelControl = control;
            wheelAcc = 0;
        }
        const delta = event.deltaY * (event.deltaMode === 0 ? 1 : WHEEL_NOTCH);
        // Mouse notches vary in size (100, 120, ...): exactly one step each, or leftovers add extra steps
        if (Math.abs(delta) >= WHEEL_NOTCH / 2) {
            wheelAcc = 0;
            return delta < 0 ? 1 : -1;
        }
        if (Math.sign(delta) !== Math.sign(wheelAcc)) wheelAcc = 0;
        wheelAcc += delta;
        if (Math.abs(wheelAcc) < WHEEL_NOTCH) return 0;
        const direction = wheelAcc < 0 ? 1 : -1;
        wheelAcc = 0;
        return direction;
    }

    const SPEED_WHEEL_MIN_INTERVAL_MS = 80;
    let lastSpeedWheelAt = 0;

    function syncPlaybackRateFromVideo(video) {
        const live = video.playbackRate;
        if (typeof live !== 'number' || Number.isNaN(live) || live <= 0) return;

        if (Math.abs(live - desiredPlaybackRate) > 0.01) {
            desiredPlaybackRate = live;
        }
    }

    function stepPlaybackRate(current, direction) {
        const s = PLAYBACK_RATE_STEP;
        const next = direction > 0
            ? Math.floor(current / s) * s + s
            : Math.ceil(current / s) * s - s;
        return Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, Math.round(next * 100) / 100));
    }

    function adjustPlaybackSpeed(event, player) {
        if (player.getPlayerState() !== YT_PLAYER_STATE_PLAYING) return;

        event.preventDefault();
        event.stopPropagation();

        const direction = wheelDirection(event, 'speed');
        if (!direction) return;

        const now = performance.now();
        if (now - lastSpeedWheelAt < SPEED_WHEEL_MIN_INTERVAL_MS) return;
        lastSpeedWheelAt = now;

        const video = player.querySelector('video.html5-main-video');
        if (!video) return;

        syncPlaybackRateFromVideo(video);

        const next = stepPlaybackRate(desiredPlaybackRate, direction);

        if (next !== desiredPlaybackRate) {
            desiredPlaybackRate = next;
            applyPlaybackRate(player, video, next);
            showIndicator(player, `${next}x`);
        }
    }

    function resetPlaybackSpeed(event, player) {
        if (player.getPlayerState() !== YT_PLAYER_STATE_PLAYING) {
            toggleWatchPlayback(event, player);
            return;
        }

        event.preventDefault();
        event.stopPropagation();

        const video = player.querySelector('video.html5-main-video');
        desiredPlaybackRate = 1;
        ytRateWhenForced = null;
        player.setPlaybackRate(1);
        if (video) video.playbackRate = 1;
        showIndicator(player, '1x');
    }

    const SPEED_CLICK = { setting: 'clickResetSpeed', run: resetPlaybackSpeed };
    const PLAYPAUSE_CLICK = { setting: 'clickPlayPause', run: toggleWatchPlayback };
    const ZONE_CLICK_HANDLERS = {
        '0-0': SPEED_CLICK,
        '1-0': SPEED_CLICK,
        '0-1': PLAYPAUSE_CLICK,
        '1-1': PLAYPAUSE_CLICK,
    };

    const SEEK_STEP = 5;
    const INDICATOR_MS = 700;
    let seekTotal = 0;
    let lastSeekAt = 0;

    function seekVideo(event, player) {
        const state = player.getPlayerState();
        if (state !== YT_PLAYER_STATE_PLAYING && state !== YT_PLAYER_STATE_BUFFERING) return;

        event.preventDefault();
        event.stopPropagation();

        const direction = wheelDirection(event, 'seek');
        if (!direction) return;

        const current = player.getCurrentTime();
        const next = Math.min(player.getDuration(), Math.max(0, current + direction * SEEK_STEP));
        player.seekTo(next, true);

        const now = performance.now();
        if (now - lastSeekAt > INDICATOR_MS) seekTotal = 0;
        lastSeekAt = now;
        seekTotal += next - current;
        const seconds = Math.round(seekTotal);
        showIndicator(player, `${seconds > 0 ? '+' : ''}${seconds}s`);
    }

    function toggleWatchPlayback(event, player) {
        event.preventDefault();
        event.stopPropagation();

        if (player.getPlayerState() === YT_PLAYER_STATE_PLAYING) {
            player.pauseVideo();
        } else {
            player.playVideo();
        }
    }

    function adjustVolume(event, player) {
        if (player.getPlayerState() !== YT_PLAYER_STATE_PLAYING) return;
        if (typeof player.getVolume !== 'function' || typeof player.setVolume !== 'function') return;

        const video = player.querySelector('video.html5-main-video');
        if (!video) return;

        event.preventDefault();
        event.stopPropagation();

        const direction = wheelDirection(event, 'volume');
        if (!direction) return;

        syncVolumeFromPlayer(player);

        const next = stepVolume(currentVolumePercent, direction);

        if (next !== currentVolumePercent) {
            currentVolumePercent = next;
            applyVolumePercent(player, video, next);
            showIndicator(player, `${next}%`);
        }
    }

    let indicatorEl = null;
    let indicatorTimeout = null;

    function showIndicator(player, text) {
        if (!indicatorEl) {
            indicatorEl = document.createElement('div');
            Object.assign(indicatorEl.style, {
                position: 'absolute',
                top: '16px',
                left: '50%',
                transform: 'translateX(-50%)',
                padding: '6px 14px',
                borderRadius: '4px',
                backgroundColor: 'rgba(0, 0, 0, 0.75)',
                color: '#fff',
                fontSize: '14px',
                fontFamily: 'Roboto, Arial, sans-serif',
                zIndex: '10000',
                pointerEvents: 'none',
                transition: 'opacity 0.2s ease',
            });
        }
        if (indicatorEl.parentElement !== player) player.appendChild(indicatorEl);

        indicatorEl.textContent = text;
        indicatorEl.style.opacity = '1';

        clearTimeout(indicatorTimeout);
        indicatorTimeout = setTimeout(() => {
            if (indicatorEl) indicatorEl.style.opacity = '0';
        }, INDICATOR_MS);
    }

    function resolveZone(event) {
        if (overlayEl) return null;

        const active = findActivePlayer();
        if (!active) return null;
        const { player, video } = active;

        const target = event.target;
        const onSurface = target === video || target === player ||
            (target instanceof Element && target.matches('.ytp-iv-video-content, .ytp-iv-player-content'));
        if (!onSurface) return null;

        const rect = player.getBoundingClientRect();
        const insidePlayer =
            event.clientX >= rect.left && event.clientX <= rect.right &&
            event.clientY >= rect.top && event.clientY <= rect.bottom;
        if (!insidePlayer) return null;

        return { player, zoneKey: getZoneKey(event, player) };
    }

    window.addEventListener('wheel', (event) => {
        // Must be read before deltaX/deltaY: otherwise Firefox reports mouse notches in pixels, too small to count as a step
        void event.deltaMode;
        // Ctrl+wheel is the browser's zoom; sideways scrolling (Shift+wheel too) carries no up or down
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;

        const zone = resolveZone(event);
        if (!zone) return;

        const entry = ZONE_HANDLERS[zone.zoneKey];
        if (entry && cfg[entry.setting]) entry.run(event, zone.player);
    }, { passive: false, capture: true });

    window.addEventListener('click', (event) => {
        const zone = resolveZone(event);
        if (!zone) return;

        const entry = ZONE_CLICK_HANDLERS[zone.zoneKey];
        if (!entry) {
            if (cfg.emptyClickToggle) toggleWatchPlayback(event, zone.player);
        } else if (cfg[entry.setting]) {
            entry.run(event, zone.player);
        }
    }, { capture: true });

    function findChapterStarts(node, seen = new Set()) {
        if (!node || typeof node !== 'object' || seen.has(node)) return null;
        seen.add(node);
        if (Array.isArray(node.chapters) && node.chapters[0]?.chapterRenderer) {
            return node.chapters.map((c) => c.chapterRenderer.timeRangeStartMillis / 1000);
        }
        for (const key of Object.keys(node)) {
            const found = findChapterStarts(node[key], seen);
            if (found) return found;
        }
        return null;
    }

    function getChapterStarts(player) {
        const data = document.querySelector('ytd-watch-flexy')?.data;
        if (data?.currentVideoEndpoint?.watchEndpoint?.videoId !== player.getVideoData().video_id) return null;
        return findChapterStarts(data);
    }

    function getSponsorBlockStarts(player) {
        const chapterBar = player.querySelector('.sponsorBlockChapterBar');
        if (!chapterBar || chapterBar.style.display === 'none') return null;
        const sections = [...chapterBar.querySelectorAll('.ytp-chapter-hover-container[decimal-width]')];
        if (sections.length < 2) return null;

        const duration = player.getDuration();
        let passed = 0;
        return sections.map((section) => {
            const start = passed * duration;
            passed += Number(section.getAttribute('decimal-width'));
            return start;
        });
    }

    window.addEventListener('mousedown', (event) => {
        if (event.button !== 1 || !cfg.middleChapter) return;
        if (!(event.target instanceof Element) || !event.target.closest('#movie_player .ytp-progress-bar-container')) return;

        const player = document.getElementById('movie_player');
        const bar = player && player.querySelector('.ytp-progress-bar');
        if (!bar || typeof player.seekTo !== 'function') return;
        const starts = getChapterStarts(player) || getSponsorBlockStarts(player);
        if (!starts || !starts.length) return;

        event.preventDefault();
        event.stopPropagation();

        const rect = bar.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        const time = ratio * player.getDuration();
        const start = starts.filter((s) => s <= time).pop() ?? 0;
        player.seekTo(start, true);
    }, { capture: true });

    let playerPoll = null;
    let playerPollEnd = null;

    function watchForPlayer() {
        if (!playerPoll && !overlayEl) handleVideoChange();
    }

    function stopPlayerPoll() {
        clearInterval(playerPoll);
        clearTimeout(playerPollEnd);
        playerPoll = null;
    }

    function handleVideoChange() {
        stopPlayerPoll();
        playerPoll = setInterval(() => {
            const active = findActivePlayer();
            if (!active || active.videoId === currentVideoId) return;
            stopPlayerPoll();

            currentVideoId = active.videoId;
            playAllowed = false;
            allowedVideoId = null;
            const { player, video, videoId } = active;
            stopCurrentVideo(video);
            showOverlay(player, videoId);
            forceStoredQuality(player);
            setTimeout(() => forceStoredQuality(player), 800);
            currentVolumePercent = Math.min(100, player.getVolume());
            if (gainNode) gainNode.gain.value = 1;

            desiredPlaybackRate = 1;
            ytRateWhenForced = null;
            if (typeof player.setPlaybackRate === 'function') player.setPlaybackRate(1);
            video.playbackRate = 1;
            guardPlaybackRate(video);
        }, 100);

        playerPollEnd = setTimeout(stopPlayerPoll, 15000);
    }

    document.addEventListener('yt-navigate-start', () => {
        playAllowed = false;
        navigating = true;
    });
    document.addEventListener('yt-navigate-finish', () => {
        navigating = false;
        handleVideoChange();
    });
    document.addEventListener('DOMContentLoaded', handleVideoChange);
    handleVideoChange();
})();
