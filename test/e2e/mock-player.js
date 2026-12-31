// Mimics the parts of YouTube's player API that main.js relies on.
(function () {
    const pl = document.getElementById('movie_player');
    const video = pl.querySelector('video');
    const listeners = [];
    const castListeners = { onVideoProgress: new Set(), onStateChange: new Set() };
    const cast = {
        on: false,
        loop: false,
        state: 1,
        current: 0,
        duration: 100,
        allowSeeking: true,
    };
    let vol = Number(localStorage.getItem('mockYtVol') || 60);
    let muted = false;
    window.mockNorm = 0.8; // loudness normalization factor
    function apply() {
        video.volume = (vol / 100) * window.mockNorm;
        video.muted = muted;
    }
    const domAdd = pl.addEventListener.bind(pl);
    pl.addEventListener = function (type, fn, opt) {
        if (type === 'onVolumeChange') {
            listeners.push(fn);
            return;
        }
        if (castListeners[type]) {
            castListeners[type].add(fn);
            return;
        }
        return domAdd(type, fn, opt);
    };
    pl.removeEventListener = function (type, fn) {
        castListeners[type]?.delete(fn);
        const i = listeners.indexOf(fn);
        if (i >= 0) {
            listeners.splice(i, 1);
        }
    };
    const emit = () => listeners.forEach((f) => f({ volume: vol, muted }));
    // While casting, YouTube forwards every volume change to the device.
    window.castVolumes = [];
    pl.setVolume = (v) => {
        vol = Math.max(0, Math.min(100, Math.round(v)));
        if (cast.on) {
            window.castVolumes.push(vol);
        }
        localStorage.setItem('mockYtVol', vol);
        apply();
        emit();
    };
    pl.getVolume = () => vol;
    pl.mute = () => {
        muted = true;
        apply();
        emit();
    };
    pl.unMute = () => {
        muted = false;
        apply();
        emit();
    };
    pl.isMuted = () => muted;
    // YouTube's loop API drives video.loop, which also backs its "Loop" context-menu item.
    window.loopApiCalls = 0;
    pl.setLoopVideo = (on) => {
        window.loopApiCalls++;
        if (cast.on) {
            cast.loop = on;
        } else {
            video.loop = on;
        }
    };
    // While casting, YouTube keeps the loop state itself and the page's <video> is left alone.
    window.castSeeks = [];
    window.mockCast = (change) => {
        Object.assign(cast, change);
        const type = 'state' in change ? 'onStateChange' : 'onVideoProgress';
        castListeners[type].forEach((fn) =>
            fn(type === 'onStateChange' ? cast.state : cast.current),
        );
    };
    pl.getOption = (module, option) =>
        module === 'remote'
            ? { casting: cast.on, currentReceiver: { key: cast.device ?? 'tv' } }[option]
            : undefined;
    window.castPlays = 0;
    pl.playVideo = () => window.castPlays++;
    pl.getPlayerState = () => cast.state;
    pl.getProgressState = () => ({ ...cast });
    pl.getVideoData = () => ({ isLive: false });
    pl.seekTo = (seconds, allowSeekAhead) => window.castSeeks.push([seconds, allowSeekAhead]);
    pl.getLoopVideo = () => (cast.on ? cast.loop : video.loop);
    window.ytKeyHits = 0;
    // YouTube's own shortcut handler (should be pre-empted by the extension).
    document.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
            window.ytKeyHits++;
            pl.setVolume(vol - 5);
        }
        if (e.key === 'ArrowUp') {
            window.ytKeyHits++;
            pl.setVolume(vol + 5);
        }
    });
    document
        .getElementById('mute')
        .addEventListener('click', () => (muted ? pl.unMute() : pl.mute()));
    apply();
})();
