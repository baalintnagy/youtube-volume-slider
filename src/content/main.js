/*
 * Page-world content script: replaces YouTube's volume slider and applies the
 * selected volume curve. YouTube's own volume is pinned at 100; the audible
 * gain is applied per <video> element by VolumeGain (see gain.js).
 * While casting, YouTube sends its volume to the device. The slider then shows and sets that
 * volume directly, without the curve, and the position for this computer is kept for later.
 */
(function () {
    'use strict';

    if (window.__yvsMainLoaded) {
        return;
    }
    window.__yvsMainLoaded = true;

    const C = window.YVS_Curves;
    const F = window.YVS_Format;
    const Slider = window.YVS_Slider;
    const VolumeGain = window.YVS_VolumeGain;
    const PlayerTheme = window.YVS_PlayerTheme;
    const CastRepeat = window.YVS_CastRepeat;
    const CastVolume = window.YVS_CastVolume;
    const RepeatSwitch = window.YVS_RepeatSwitch;
    if (
        !C ||
        !F ||
        !Slider ||
        !VolumeGain ||
        !PlayerTheme ||
        !CastRepeat ||
        !CastVolume ||
        !RepeatSwitch
    ) {
        return;
    }

    const { clamp01 } = C;
    const PLAYER = '.html5-video-player';
    const SHORTS_PLAYER = '#shorts-player';
    const SHORTS_ITEM = 'ytd-reel-video-renderer, ytd-shorts';
    const SHORTS_VOLUME_AREA = '.ytdVolumeControlsVolumeControlsContainer';
    const VOLUME_PANEL = '.ytp-volume-panel, .ytdVolumeControlsSliderContainer';
    const SCAN_DELAY_MS = 120;
    const SAFETY_SCAN_MS = 2500;
    const OSD_MS = 900;
    const PLAYER_SETTLE_MS = 1500;
    const MAX_EXTERNAL_STEP = 0.2;
    const isEmbed =
        location.pathname.startsWith('/embed/') ||
        location.hostname.includes('youtube-nocookie.com');

    let settings = null;
    let gainFn = (p) => p;
    let position = null; // slider position 0..1 (null until known)
    let gotInitialState = false;
    let active = false;

    const players = new Map(); // player element -> PlayerState
    let observer = null;
    let scanTimer = 0;
    let safetyTimer = 0;

    const gain = new VolumeGain({
        smoothingMs: () => (settings ? settings.behavior.smoothingMs : 0),
        onVolumeChange: (video) => playerStateOf(video)?.slider?.setMuted(video.muted),
    });

    function safe(fn, fallback) {
        try {
            return fn();
        } catch {
            return fallback;
        }
    }

    function playerOf(el) {
        return el?.closest?.(PLAYER) || null;
    }

    function playerStateOf(el) {
        const pl = playerOf(el);
        return pl ? players.get(pl) : undefined;
    }

    function shouldGain(video) {
        if (!isEmbed) {
            return true;
        }
        return players.has(playerOf(video));
    }

    function trackIfNeeded(video) {
        if (shouldGain(video)) {
            gain.track(video);
        }
    }

    // Position

    function setPosition(p, source) {
        position = clamp01(p);
        players.forEach((ps) => {
            if (ps.slider && !ps.casting && ps.slider.value !== position) {
                ps.slider.setValue(position);
            }
        });
        gain.setTarget(gainFn(position), source === 'init');
    }

    function savePosition() {
        if (position === null) {
            return;
        }
        document.dispatchEvent(new CustomEvent('yvs:save-position', { detail: String(position) }));
    }

    function unmuteIfNeeded(pl) {
        const video = pl.querySelector('video');
        const muted = safe(
            () => (typeof pl.isMuted === 'function' ? pl.isMuted() : video?.muted),
            false,
        );
        if (!muted) {
            return;
        }
        if (typeof pl.unMute === 'function') {
            safe(() => pl.unMute());
        } else if (video) {
            video.muted = false;
        }
    }

    function userSet(pl, p, source) {
        if (p > 0) {
            unmuteIfNeeded(pl);
        }
        if (isCasting(pl)) {
            players.get(pl)?.castVolume.set(Math.round(p * 100));
            return;
        }
        setPosition(p, source);
    }

    function format(p) {
        return F.sliderText(p, gainFn(p), settings.appearance.label);
    }

    /* The curve and dB values don't apply to a cast device's own volume. */
    function formatDevice(p) {
        const text = F.position(p);
        return { label: settings.appearance.label === 'none' ? '' : text, tooltip: text };
    }

    // Players

    function isPlayerReady(pl) {
        return typeof pl.setVolume === 'function' && typeof pl.getVolume === 'function';
    }

    function isCasting(pl) {
        return safe(() => CastRepeat.isCasting(pl), false);
    }

    function isShorts(pl) {
        return pl.matches(SHORTS_PLAYER);
    }

    /* Shorts keep their volume control next to the player instead of inside it. */
    function volumeAreaOf(pl) {
        return isShorts(pl)
            ? pl.closest(SHORTS_ITEM)?.querySelector(SHORTS_VOLUME_AREA)
            : pl.querySelector('.ytp-volume-area');
    }

    function pinYouTubeVolume(pl) {
        if (isCasting(pl)) {
            return; // it would set the device to full volume
        }
        safe(() => {
            if (pl.getVolume() !== 100) {
                pl.setVolume(100);
            }
        });
    }

    function adoptPlayer(pl) {
        const area = volumeAreaOf(pl);
        if (!area || !isPlayerReady(pl)) {
            return;
        }
        let ps = players.get(pl);
        if (!ps) {
            ps = createPlayerState(pl);
        }
        syncCasting(pl, ps);
        if (!ps.slider || !ps.slider.el.isConnected || ps.area !== area) {
            if (!ps.casting) {
                takeOverVolume(pl, ps);
            }
            mountSlider(pl, ps, area);
        }
        syncRepeatSwitch(pl, ps);
    }

    /* Switches the slider between this computer's volume and the cast device's. */
    function syncCasting(pl, ps) {
        const casting = isCasting(pl);
        if (casting === ps.casting) {
            return;
        }
        ps.casting = casting;
        if (casting) {
            showDeviceVolume(pl, ps);
            return;
        }
        ps.castVolume.cancel();
        takeOverVolume(pl, ps);
        ps.slider?.setValue(position);
        ps.slider?.setMuted(pl.querySelector('video')?.muted);
    }

    function showDeviceVolume(pl, ps) {
        if (!ps.slider || ps.slider.dragging || ps.castVolume.pending) {
            return;
        }
        const volume = safe(() => pl.getVolume(), 100);
        // Keep the finer position the user set, e.g. while scrolling on a trackpad.
        if (Math.round(ps.slider.value * 100) !== volume) {
            ps.slider.setValue(volume / 100);
        }
        ps.slider.refreshText();
        ps.slider.setMuted(safe(() => pl.isMuted(), false));
    }

    function createPlayerState(pl) {
        const ps = {
            area: null,
            slider: null,
            repeat: null,
            osd: null,
            osdTimer: 0,
            adoptedAt: 0,
            casting: false,
            castVolume: new CastVolume((volume) => {
                if (isCasting(pl)) {
                    safe(() => pl.setVolume(volume));
                }
            }),
        };
        ps.listener = (e) => onPlayerVolume(pl, ps, e);
        players.set(pl, ps);
        safe(() => pl.addEventListener('onVolumeChange', ps.listener));
        // Casting starts and ends with a state change.
        safe(() => pl.addEventListener('onStateChange', scheduleScan));
        pl.querySelectorAll('video').forEach((v) => gain.track(v));
        return ps;
    }

    function takeOverVolume(pl, ps) {
        ps.adoptedAt = performance.now();
        if (position === null) {
            // First run: start where YouTube's own slider was, at the same loudness.
            const ytVolume = Number(safe(() => pl.getVolume(), 100)) || 0;
            setPosition(C.invert(gainFn, ytVolume / 100), 'init');
            savePosition();
        }
        pinYouTubeVolume(pl);
    }

    function releasePlayer(pl, restoreVolume) {
        const ps = players.get(pl);
        if (!ps) {
            return;
        }
        safe(() => pl.removeEventListener('onVolumeChange', ps.listener));
        safe(() => pl.removeEventListener('onStateChange', scheduleScan));
        if (restoreVolume && position !== null && !isCasting(pl)) {
            // Hand YouTube back the loudness of the curve in use.
            const g = gainFn(position);
            safe(() => pl.setVolume(g > 0 ? Math.max(1, Math.round(g * 100)) : 0));
        }
        ps.castVolume.cancel();
        unmountSlider(ps);
        ps.repeat?.destroy();
        ps.osd?.remove();
        clearTimeout(ps.osdTimer);
        players.delete(pl);
    }

    function onPlayerVolume(pl, ps, e) {
        if (!active) {
            return;
        }
        const wasCasting = ps.casting;
        syncCasting(pl, ps);
        if (ps.casting) {
            showDeviceVolume(pl, ps);
            return;
        }
        if (wasCasting || !ps.slider) {
            return; // the device's volume, not a change to ours
        }
        const volume = typeof e?.volume === 'number' ? e.volume : safe(() => pl.getVolume(), 100);
        if (volume === 100) {
            return;
        }
        // Something inside YouTube changed its own volume (e.g. a shortcut we did
        // not intercept). Translate small steps into slider movement, then re-pin.
        const delta = (volume - 100) / 100;
        const settled = performance.now() - ps.adoptedAt > PLAYER_SETTLE_MS;
        if (settled && delta < 0 && delta >= -MAX_EXTERNAL_STEP && position !== null) {
            setPosition(position + delta, 'external');
            savePosition();
            ps.slider?.flash();
        }
        queueMicrotask(() => pinYouTubeVolume(pl));
    }

    function insertSlider(area, sliderEl) {
        const panel = area.querySelector(VOLUME_PANEL);
        const mute = area.querySelector('.ytp-mute-button');
        if (panel?.parentNode === area) {
            area.insertBefore(sliderEl, panel);
        } else if (mute?.parentNode === area) {
            area.insertBefore(sliderEl, mute.nextSibling);
        } else {
            area.appendChild(sliderEl);
        }
    }

    /* Shows YouTube's own volume slider again. */
    function unmountSlider(ps) {
        ps.slider?.destroy();
        ps.slider = null;
        ps.area?.classList.remove('yvs-host');
        ps.area = null;
    }

    function mountSlider(pl, ps, area) {
        ps.slider?.destroy();
        const slider = new Slider({
            ariaLabel: 'Volume',
            onInput: (p, source) => userSet(pl, p, source),
            onCommit: savePosition,
            format: (p) => (ps.casting ? formatDevice(p) : format(p)),
            getStep: (kind) => Slider.stepFor(settings.behavior, kind),
        });
        slider.setAppearance(settings.appearance);
        slider.setValue(position ?? 1);
        insertSlider(area, slider.el);
        slider.setTooltipHost(isShorts(pl) ? area : pl.querySelector('.ytp-chrome-bottom') || pl);
        area.classList.add('yvs-host');
        ps.area = area;
        ps.slider = slider;
        slider.setMuted(pl.querySelector('video')?.muted);
        if (ps.casting) {
            showDeviceVolume(pl, ps);
        }
    }

    // Repeat switch

    /* Next to YouTube's autoplay switch, or first in the right-hand controls without one. */
    function insertRepeatSwitch(pl, switchEl) {
        const autoplay = pl.querySelector('.ytp-autonav-toggle-button')?.closest('.ytp-button');
        if (autoplay?.parentNode) {
            autoplay.parentNode.insertBefore(switchEl, autoplay);
            return;
        }
        pl.querySelector('.ytp-right-controls')?.prepend(switchEl);
    }

    function syncRepeatSwitch(pl, ps) {
        // Shorts always loop and have no player bar for the switch.
        if (!settings.repeat?.enabled || isShorts(pl)) {
            ps.repeat?.destroy();
            ps.repeat = null;
            return;
        }
        ps.repeat ??= new RepeatSwitch(pl);
        ps.repeat.attach(pl.querySelector('video'));
        if (!ps.repeat.el.isConnected) {
            insertRepeatSwitch(pl, ps.repeat.el);
        }
    }

    function showOsd(pl, ps) {
        if (!ps.osd?.isConnected) {
            ps.osd = document.createElement('div');
            ps.osd.className = 'yvs-osd';
            pl.appendChild(ps.osd);
        }
        const text = ps.casting && ps.slider ? formatDevice(ps.slider.value) : format(position);
        ps.osd.textContent = `Volume ${text.tooltip}`;
        ps.osd.classList.add('yvs-osd-show');
        clearTimeout(ps.osdTimer);
        ps.osdTimer = setTimeout(() => ps.osd?.classList.remove('yvs-osd-show'), OSD_MS);
    }

    // Keyboard

    function isEditable(t) {
        if (t?.nodeType !== Node.ELEMENT_NODE) {
            return false;
        }
        return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
    }

    function playerForKey(target) {
        const fromTarget = playerOf(target);
        if (players.has(fromTarget)) {
            return fromTarget;
        }
        const fs = document.fullscreenElement;
        const fromFullscreen = fs && (fs.matches(PLAYER) ? fs : fs.querySelector(PLAYER));
        if (players.has(fromFullscreen)) {
            return fromFullscreen;
        }
        return isEmbed ? (players.keys().next().value ?? null) : null;
    }

    function isVolumeKey(e) {
        return (
            (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
            !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey)
        );
    }

    function onKeyDown(e) {
        if (!active || !settings.behavior.arrowKeys || !isVolumeKey(e)) {
            return;
        }
        const target = e.target;
        if (isEditable(target) || target?.closest?.('.yvs-slider')) {
            return; // text input, or the slider handles its own keys
        }
        const pl = playerForKey(target);
        // In Shorts, the arrow keys move between videos.
        if (!pl || position === null || isShorts(pl)) {
            return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        const step = settings.behavior.keyStep / 100;
        const change = e.key === 'ArrowUp' ? step : -step;
        const ps = players.get(pl);
        if (ps?.casting && ps.slider) {
            ps.slider.setValue(clamp01(ps.slider.value + change));
            userSet(pl, ps.slider.value, 'key');
        } else {
            userSet(pl, position + change, 'key');
            savePosition();
        }
        if (ps) {
            ps.slider?.flash();
            showOsd(pl, ps);
        }
    }

    // Scanning

    function scan() {
        if (!active) {
            return;
        }
        document.querySelectorAll(PLAYER).forEach(adoptPlayer);
        Array.from(players.keys())
            .filter((pl) => !pl.isConnected)
            .forEach((pl) => releasePlayer(pl, false));
        document.querySelectorAll('video').forEach(trackIfNeeded);
        gain.prune();
    }

    function scheduleScan() {
        if (scanTimer) {
            return;
        }
        scanTimer = setTimeout(() => {
            scanTimer = 0;
            scan();
        }, SCAN_DELAY_MS);
    }

    function onMutations(records) {
        const added = records
            .flatMap((r) => Array.from(r.addedNodes))
            .filter((n) => n.nodeType === Node.ELEMENT_NODE);
        // Track new <video> elements synchronously, before they can make a sound.
        added.forEach((n) => {
            if (n.nodeName === 'VIDEO') {
                trackIfNeeded(n);
            } else if (n.firstElementChild) {
                Array.from(n.getElementsByTagName('video')).forEach(trackIfNeeded);
            }
        });
        if (added.length) {
            scheduleScan();
        }
    }

    const NAVIGATION_EVENTS = ['yt-navigate-finish', 'yt-player-updated'];

    function start() {
        active = true;
        gain.reset(position === null ? 1 : gainFn(position));
        observer = new MutationObserver(onMutations);
        observer.observe(document.documentElement || document, { childList: true, subtree: true });
        window.addEventListener('keydown', onKeyDown, true);
        NAVIGATION_EVENTS.forEach((type) => document.addEventListener(type, scheduleScan));
        safetyTimer = setInterval(scan, SAFETY_SCAN_MS);
        scan();
    }

    function stop() {
        active = false;
        observer?.disconnect();
        observer = null;
        window.removeEventListener('keydown', onKeyDown, true);
        NAVIGATION_EVENTS.forEach((type) => document.removeEventListener(type, scheduleScan));
        clearInterval(safetyTimer);
        clearTimeout(scanTimer);
        scanTimer = 0;
        gain.untrackAll();
        Array.from(players.keys()).forEach((pl) => releasePlayer(pl, true));
    }

    // Settings

    function isValidSettings(s) {
        return (
            s !== null &&
            typeof s === 'object' &&
            Boolean(s.curve && s.appearance && s.behavior) &&
            typeof s.maxVolume === 'number' &&
            typeof s.enabled === 'boolean'
        );
    }

    function refreshPlayers() {
        players.forEach((ps, pl) => {
            ps.slider?.setAppearance(settings.appearance);
            ps.slider?.refreshText();
            syncRepeatSwitch(pl, ps);
        });
    }

    function applySettings(s) {
        PlayerTheme.apply(s);
        // Disable first, so YouTube gets back the loudness of the curve in use.
        if (!s.enabled && active) {
            stop();
        }
        settings = s;
        const curve = C.makeCurve(s.curve);
        const max = clamp01(s.maxVolume / 100);
        gainFn = (p) => clamp01(curve(p) * max);
        if (s.enabled && !active) {
            start();
            return;
        }
        if (!active) {
            return;
        }
        refreshPlayers();
        if (position !== null) {
            gain.setTarget(gainFn(position), false);
        }
    }

    function parseState(detail) {
        try {
            const d = JSON.parse(detail);
            return d && typeof d === 'object' ? d : null;
        } catch {
            return null;
        }
    }

    function isValidPosition(p) {
        return typeof p === 'number' && p >= 0 && p <= 1;
    }

    document.addEventListener('yvs:state', (e) => {
        const d = parseState(e.detail);
        if (!d) {
            return;
        }
        if (!gotInitialState && 'position' in d) {
            gotInitialState = true;
            if (isValidPosition(d.position)) {
                position = d.position;
            }
        }
        if (isValidSettings(d.settings)) {
            applySettings(d.settings);
        }
    });

    document.dispatchEvent(new CustomEvent('yvs:hello'));
})();
