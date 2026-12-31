/*
 * Sends the slider's volume to a cast device. Some TVs apply volume as relative steps, which
 * YouTube derives from the device's last report. During a quick drag those reports lag behind, so
 * the steps add up to a wrong, possibly much louder, volume. So only the value the user settles on
 * is sent, and the device gets time to report back before the next one.
 */
(function (root) {
    'use strict';

    const SETTLE_MS = 300;
    const MIN_INTERVAL_MS = 4500; // the slowest TV seen takes over 4 s to apply a change

    class CastVolume {
        /** @param send called with the volume (0..100) to set on the device. */
        constructor(send) {
            this._send = send;
            this._timer = 0;
            this._sentAt = -Infinity;
        }

        /** True while a volume chosen by the user has not been sent yet. */
        get pending() {
            return this._timer !== 0;
        }

        set(volume) {
            clearTimeout(this._timer);
            const nextSlot = this._sentAt + MIN_INTERVAL_MS - performance.now();
            this._timer = setTimeout(
                () => {
                    this._timer = 0;
                    this._sentAt = performance.now();
                    this._send(volume);
                },
                Math.max(SETTLE_MS, nextSlot),
            );
        }

        cancel() {
            clearTimeout(this._timer);
            this._timer = 0;
        }
    }

    root.YVS_CastVolume = CastVolume;
})(globalThis);
