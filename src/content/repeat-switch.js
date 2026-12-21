/*
 * Page-world repeat switch for YouTube's player bar, which has none (YouTube only offers "Loop"
 * in the player's right-click menu). It toggles looping through the player API, so YouTube's
 * own loop state and menu stay in step, and it mirrors the video's `loop` property, which
 * YouTube keeps in sync. While casting, CastRepeat (cast-repeat.js) does the looping and YouTube's
 * loop state is read from the player API instead. Built with DOM APIs only (YouTube enforces
 * Trusted Types).
 */
(function (root) {
    'use strict';

    const CastRepeat = root.YVS_CastRepeat;
    const SWALLOWED_EVENTS = ['mousedown', 'mouseup', 'click', 'dblclick'];

    function createButton() {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ytp-button yvs-repeat-button';
        button.setAttribute('role', 'switch');
        button.setAttribute('aria-label', 'Repeat');

        const track = document.createElement('span');
        track.className = 'yvs-repeat-track';
        // The symbol is the knob's background (set in player-theme.js), as in YouTube's switch.
        const knob = document.createElement('span');
        knob.className = 'yvs-repeat-knob';
        track.appendChild(knob);
        button.appendChild(track);
        return button;
    }

    class RepeatSwitch {
        /** @param player YouTube's player element (`.html5-video-player`). */
        constructor(player) {
            this.player = player;
            this.video = null;
            this._shown = null; // state the button displays
            this.el = createButton();
            this._observer = new MutationObserver(() => this._sync());
            this.el.addEventListener('click', () => this.toggle());
            // Keep YouTube's player from treating clicks on the switch as its own.
            SWALLOWED_EVENTS.forEach((type) => {
                this.el.addEventListener(type, (e) => e.stopPropagation());
            });
            this._cast = new CastRepeat(player, () => this._sync());
            this._sync();
        }

        /** Follows the given <video> (or none); `loop` is a reflected attribute, so it is observed. */
        attach(video) {
            if (video === this.video) {
                return;
            }
            this._observer.disconnect();
            this.video = video || null;
            if (this.video) {
                this._observer.observe(this.video, { attributes: true, attributeFilter: ['loop'] });
            }
            this._sync();
        }

        toggle() {
            const on = !this._isOn();
            // Setting `video.loop` alone would leave YouTube's own state and menu out of step.
            if (typeof this.player.setLoopVideo === 'function') {
                this.player.setLoopVideo(on);
            } else if (this.video) {
                this.video.loop = on;
            }
            this._sync();
        }

        destroy() {
            this._observer.disconnect();
            this._cast.destroy();
            this.player = null;
            this.video = null;
            this.el.remove();
        }

        _isOn() {
            return this._cast.isCasting() ? this._cast.isLooping() : Boolean(this.video?.loop);
        }

        _sync() {
            const on = this._isOn();
            if (on === this._shown) {
                return;
            }
            this._shown = on;
            this.el.setAttribute('aria-checked', String(on));
            this.el.title = on ? 'Repeat is on' : 'Repeat is off';
        }
    }

    root.YVS_RepeatSwitch = RepeatSwitch;
})(globalThis);
