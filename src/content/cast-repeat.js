/*
 * Repeats the video on a cast device. YouTube has no loop command for casting: its loop state only
 * drives the page's own <video>. Seeking does reach the device, so while loop is on this seeks
 * back to the start just before the end, before the device can autoplay the next video.
 */
(function (root) {
    'use strict';

    const ENDED = 0;
    const PLAYING = 1;
    // Devices act on a seek after anything from 0.2 s to over 4 s, and some ignore every command
    // once the video has ended. So start with a safe lead, lengthen it as soon as a device proves
    // slow, and shorten it only for devices that answered several restarts quickly.
    const SAFE_LEAD_S = 5;
    const MIN_LEAD_S = 1.5; // covers the 1 s timer alignment of background tabs
    const MAX_LEAD_S = 7;
    const DELAY_SAMPLES = 5;
    // Times the slowest recent answer, since slow devices also vary the most.
    const LEAD_FACTOR = 2;
    // For very short videos: never cut more than this share, or a larger one on slow devices, where
    // the video would otherwise stop for good.
    const MAX_LEAD_SHARE = 0.25;
    const MAX_LEAD_SHARE_SLOW = 0.4;
    // Until the device confirms a restart, YouTube may report the old position. Then try again.
    const RESTART_TIMEOUT_MS = 8000;

    class CastRepeat {
        /**
         * @param player YouTube's player element (`.html5-video-player`).
         * @param onUpdate called when the player reports progress or a state change.
         */
        constructor(player, onUpdate) {
            this.player = player;
            this._timer = 0;
            this._delayMs = 0;
            this._restartedAt = null; // set until the device confirms the restart
            this._delays = []; // seconds the device took for the latest restarts
            this._device = null;
            this._onProgress = () => {
                onUpdate();
                this._confirmRestart();
                this._schedule();
            };
            this._onState = () => {
                onUpdate();
                this._handleState();
            };
            // Chrome runs chained timers of hidden tabs only once a minute. Setting the timer from
            // a message instead of from YouTube's own timer keeps it out of such a chain.
            this._channel = new MessageChannel();
            this._channel.port1.onmessage = () => this._startTimer();
            player.addEventListener('onVideoProgress', this._onProgress);
            player.addEventListener('onStateChange', this._onState);
        }

        static isCasting(player) {
            return player.getOption?.('remote', 'casting') === true;
        }

        isCasting() {
            return CastRepeat.isCasting(this.player);
        }

        /** YouTube's loop state, which the page's <video> need not reflect while casting. */
        isLooping() {
            return this.player.getLoopVideo?.() === true;
        }

        destroy() {
            this.player.removeEventListener('onVideoProgress', this._onProgress);
            this.player.removeEventListener('onStateChange', this._onState);
            this._cancel();
            this._channel.port1.close();
        }

        _isActive() {
            return this.isCasting() && this.isLooping();
        }

        _handleState() {
            const state = this.player.getPlayerState?.();
            if (state !== PLAYING) {
                this._cancel();
            }
            if (state === ENDED && this._isActive()) {
                // The lead was too short, or the device missed the seek.
                this._restartedAt = null;
                this._delays = [MAX_LEAD_S / LEAD_FACTOR];
                this._restart();
                this.player.playVideo?.();
            }
        }

        _schedule() {
            this._cancel();
            if (!this._isActive() || this.player.getPlayerState() !== PLAYING) {
                return;
            }
            const remaining = this._secondsToRestart();
            if (remaining !== null) {
                this._delayMs = Math.max(0, remaining * 1000);
                this._channel.port2.postMessage(null);
            }
        }

        /** Null when the video can't be restarted now: an ad, a live stream or no duration yet. */
        _secondsToRestart() {
            const progress = this.player.getProgressState?.();
            const duration = progress?.duration;
            if (!progress?.allowSeeking || !(duration > 0) || this.player.getVideoData?.().isLive) {
                return null;
            }
            const lead = this._lead();
            const share = lead > SAFE_LEAD_S ? MAX_LEAD_SHARE_SLOW : MAX_LEAD_SHARE;
            return duration - Math.min(lead, duration * share) - progress.current;
        }

        _lead() {
            const device = this.player.getOption('remote', 'currentReceiver')?.key ?? null;
            if (device !== this._device) {
                this._device = device;
                this._delays = [];
            }
            const needed = Math.max(0, ...this._delays) * LEAD_FACTOR;
            const min = this._delays.length < DELAY_SAMPLES ? SAFE_LEAD_S : MIN_LEAD_S;
            return Math.min(MAX_LEAD_S, Math.max(min, needed));
        }

        /** The restart arrived once the video plays near its start again. */
        _confirmRestart() {
            if (this._restartedAt === null || this.player.getPlayerState?.() !== PLAYING) {
                return;
            }
            const progress = this.player.getProgressState?.();
            if (!(progress?.current < progress?.duration / 2)) {
                return; // still the old position
            }
            const delay = (performance.now() - this._restartedAt) / 1000;
            this._delays = [...this._delays, delay].slice(-DELAY_SAMPLES * 2);
            this._restartedAt = null;
        }

        _startTimer() {
            clearTimeout(this._timer);
            if (this._delayMs === null) {
                return;
            }
            this._timer = setTimeout(() => {
                if (this._isActive() && this.player.getPlayerState() === PLAYING) {
                    this._restart();
                }
            }, this._delayMs);
        }

        _cancel() {
            clearTimeout(this._timer);
            this._delayMs = null;
        }

        _restart() {
            const now = performance.now();
            if (this._restartedAt !== null && now - this._restartedAt < RESTART_TIMEOUT_MS) {
                return;
            }
            this._restartedAt = now;
            this.player.seekTo(0, true);
        }
    }

    root.YVS_CastRepeat = CastRepeat;
})(globalThis);
