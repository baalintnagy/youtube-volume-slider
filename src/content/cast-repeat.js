/*
 * Repeats the video on a cast device. YouTube has no loop command for casting: its loop state only
 * drives the page's own <video>. Seeking does reach the device, so while loop is on this seeks
 * back to the start just before the end, before the device can autoplay the next video.
 */
(function (root) {
    'use strict';

    const ENDED = 0;
    const PLAYING = 1;
    // Covers the 1 s timer alignment of background tabs, plus the trip to the device.
    const LEAD_S = 1.5;
    // For very short videos: never cut more than this share.
    const MAX_LEAD_SHARE = 0.25;
    // YouTube reports a stale position until the device confirms the seek.
    const RESTART_COOLDOWN_MS = 3000;

    class CastRepeat {
        /**
         * @param player YouTube's player element (`.html5-video-player`).
         * @param onUpdate called when the player reports progress or a state change.
         */
        constructor(player, onUpdate) {
            this.player = player;
            this._timer = 0;
            this._delayMs = 0;
            this._restartedAt = -Infinity;
            this._onProgress = () => {
                onUpdate();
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
                this._restart();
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
            const lead = Math.min(LEAD_S, duration * MAX_LEAD_SHARE);
            return duration - lead - progress.current;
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
            if (now - this._restartedAt < RESTART_COOLDOWN_MS) {
                return;
            }
            this._restartedAt = now;
            this.player.seekTo(0, true);
        }
    }

    root.YVS_CastRepeat = CastRepeat;
})(globalThis);
