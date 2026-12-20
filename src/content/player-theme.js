/*
 * Page-world helper: restyles YouTube's own seek bar, autoplay switch and loading spinner
 * by toggling classes and CSS custom properties on <html> (rules in player-theme.css).
 * Also sets the colors of the extension's repeat switch (rules in repeat-switch.css).
 */
(function (root) {
    'use strict';

    const F = root.YVS_Format;

    /* YouTube draws the autoplay knob's play/pause symbols as fixed-color SVGs
     * (paths copied from its player), so they are rebuilt in the chosen color. */
    const ICON_VIEWBOX = '0 0 36 36';
    const AUTOPLAY_ICONS = {
        play: 'm17 8.6-6.11-3.61c-1.5-.88-3.39.2-3.39 1.94v22.13c0 1.74 1.89 2.82 3.39 1.94L17 27.4zm0 0v18.8L33 18z',
        pause: 'M12.75 4.5h-3c-.6 0-1.17.23-1.6.65-.42.43-.65 1-.65 1.6v22.5c0 .59.23 1.16.65 1.59.43.42 1 .66 1.6.66h3c.59 0 1.16-.24 1.59-.66.42-.43.66-1 .66-1.59V6.75c0-.6-.24-1.17-.66-1.6-.43-.42-1-.65-1.59-.65m13.5 0h-3c-.6 0-1.17.23-1.6.65-.42.43-.65 1-.65 1.6v22.5c0 .59.23 1.16.65 1.59.43.42 1 .66 1.6.66h3c.59 0 1.16-.24 1.59-.66.42-.43.66-1 .66-1.59V6.75c0-.6-.24-1.17-.66-1.6-.43-.42-1-.65-1.59-.65',
    };

    /* Material "repeat" symbol, drawn on the repeat switch's knob like YouTube's symbols. */
    const REPEAT_ICON = 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z';
    const REPEAT_VIEWBOX = '0 0 24 24';

    function rgba(hex, alpha) {
        const [r, g, b] = F.hexToRgb(hex) || [0, 0, 0];
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    function iconUrl(path, hex, viewBox = ICON_VIEWBOX) {
        const svg = [
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">`,
            `<path fill="${hex}" d="${path}"/>`,
            '</svg>',
        ].join('');
        return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    }

    function themeVariables(s, on) {
        return {
            '--yvs-seek-color': on.seek ? s.seekBar.color : null,
            '--yvs-seek-track': on.seek ? rgba(s.seekBar.trackColor, s.seekBar.trackOpacity) : null,
            '--yvs-autoplay-on': on.autoplay ? s.autoplay.onColor : null,
            '--yvs-autoplay-knob': on.autoplay ? s.autoplay.knobColor : null,
            '--yvs-autoplay-play': on.autoplay
                ? iconUrl(AUTOPLAY_ICONS.play, s.autoplay.iconColor)
                : null,
            '--yvs-autoplay-pause': on.autoplay
                ? iconUrl(AUTOPLAY_ICONS.pause, s.autoplay.iconColor)
                : null,
            '--yvs-spinner-color': on.spinner ? s.spinner.color : null,
            '--yvs-repeat-on': on.repeat ? s.repeat.onColor : null,
            '--yvs-repeat-knob': on.repeat ? s.repeat.knobColor : null,
            '--yvs-repeat-icon-on': on.repeat
                ? iconUrl(REPEAT_ICON, s.repeat.iconColor, REPEAT_VIEWBOX)
                : null,
            '--yvs-repeat-icon-off': on.repeat
                ? iconUrl(REPEAT_ICON, s.repeat.knobColor, REPEAT_VIEWBOX)
                : null,
        };
    }

    /** Applies (or removes) the player theme for the given sanitized settings. */
    function apply(s) {
        const html = document.documentElement;
        if (!html) {
            return;
        }

        const on = {
            seek: Boolean(s.enabled && s.seekBar?.enabled),
            autoplay: Boolean(s.enabled && s.autoplay?.enabled),
            spinner: Boolean(s.enabled && s.spinner?.enabled),
            repeat: Boolean(s.enabled && s.repeat?.enabled),
        };
        html.classList.toggle('yvs-seek-theme', on.seek);
        html.classList.toggle('yvs-autoplay-theme', on.autoplay);
        html.classList.toggle('yvs-spinner-theme', on.spinner);

        Object.entries(themeVariables(s, on)).forEach(([name, value]) => {
            if (value) {
                html.style.setProperty(name, value);
            } else {
                html.style.removeProperty(name);
            }
        });
    }

    root.YVS_PlayerTheme = { apply };
})(globalThis);
