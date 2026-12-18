/*
 * Page-world helper: restyles YouTube's own seek bar, autoplay switch and loading spinner
 * by toggling classes and CSS custom properties on <html> (rules in player-theme.css).
 */
(function (root) {
    'use strict';

    const F = root.YVS_Format;

    /* YouTube draws the autoplay knob's play/pause symbols as fixed-color SVGs
     * (paths copied from its player), so they are rebuilt in the chosen color. */
    const AUTOPLAY_ICONS = {
        play: 'm17 8.6-6.11-3.61c-1.5-.88-3.39.2-3.39 1.94v22.13c0 1.74 1.89 2.82 3.39 1.94L17 27.4zm0 0v18.8L33 18z',
        pause: 'M12.75 4.5h-3c-.6 0-1.17.23-1.6.65-.42.43-.65 1-.65 1.6v22.5c0 .59.23 1.16.65 1.59.43.42 1 .66 1.6.66h3c.59 0 1.16-.24 1.59-.66.42-.43.66-1 .66-1.59V6.75c0-.6-.24-1.17-.66-1.6-.43-.42-1-.65-1.59-.65m13.5 0h-3c-.6 0-1.17.23-1.6.65-.42.43-.65 1-.65 1.6v22.5c0 .59.23 1.16.65 1.59.43.42 1 .66 1.6.66h3c.59 0 1.16-.24 1.59-.66.42-.43.66-1 .66-1.59V6.75c0-.6-.24-1.17-.66-1.6-.43-.42-1-.65-1.59-.65',
    };

    function rgba(hex, alpha) {
        const [r, g, b] = F.hexToRgb(hex) || [0, 0, 0];
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    function iconUrl(path, hex) {
        const svg = [
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36">',
            `<path fill="${hex}" d="${path}"/>`,
            '</svg>',
        ].join('');
        return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    }

    function themeVariables(s, seek, autoplay, spinner) {
        return {
            '--yvs-seek-color': seek ? s.seekBar.color : null,
            '--yvs-seek-track': seek ? rgba(s.seekBar.trackColor, s.seekBar.trackOpacity) : null,
            '--yvs-autoplay-on': autoplay ? s.autoplay.onColor : null,
            '--yvs-autoplay-knob': autoplay ? s.autoplay.knobColor : null,
            '--yvs-autoplay-play': autoplay
                ? iconUrl(AUTOPLAY_ICONS.play, s.autoplay.iconColor)
                : null,
            '--yvs-autoplay-pause': autoplay
                ? iconUrl(AUTOPLAY_ICONS.pause, s.autoplay.iconColor)
                : null,
            '--yvs-spinner-color': spinner ? s.spinner.color : null,
        };
    }

    /** Applies (or removes) the player theme for the given sanitized settings. */
    function apply(s) {
        const html = document.documentElement;
        if (!html) {
            return;
        }

        const seek = Boolean(s.enabled && s.seekBar?.enabled);
        const autoplay = Boolean(s.enabled && s.autoplay?.enabled);
        const spinner = Boolean(s.enabled && s.spinner?.enabled);
        html.classList.toggle('yvs-seek-theme', seek);
        html.classList.toggle('yvs-autoplay-theme', autoplay);
        html.classList.toggle('yvs-spinner-theme', spinner);

        Object.entries(themeVariables(s, seek, autoplay, spinner)).forEach(([name, value]) => {
            if (value) {
                html.style.setProperty(name, value);
            } else {
                html.style.removeProperty(name);
            }
        });
    }

    root.YVS_PlayerTheme = { apply };
})(globalThis);
