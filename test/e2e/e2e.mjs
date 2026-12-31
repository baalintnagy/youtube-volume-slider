// End-to-end test of the page-world script against a mock YouTube player,
// in real Chrome. Run: npm run test:e2e   (set CHROME_PATH if Chrome isn't found)
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
};

const server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
        res.writeHead(404).end();
        return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const launch = process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : { channel: 'chrome' };
const browser = await chromium.launch({ ...launch, headless: true });
const results = [];
async function check(name, fn) {
    try {
        await fn();
        results.push(['ok', name]);
        console.log('ok   ', name);
    } catch (error) {
        results.push(['FAIL', name]);
        console.log('FAIL ', name, '\n      ', error.message.split('\n').join('\n       '));
    }
}

const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

async function open(query) {
    await page.goto(`${base}/test/e2e/mock-youtube.html?${query}`);
    await page.waitForSelector('.yvs-slider');
}
const state = () =>
    page.evaluate(() => {
        const v = document.querySelector('video');
        const native = Object.getOwnPropertyDescriptor(
            HTMLMediaElement.prototype,
            'volume',
        ).get.call(v);
        const s = document.querySelector('.yvs-slider');
        return {
            native,
            yt: v.volume,
            ytVol: document.querySelector('.html5-video-player').getVolume(),
            aria: s && Number(s.getAttribute('aria-valuenow')),
            p: s && Number(getComputedStyle(s).getPropertyValue('--yvs-p')),
            panelDisplay: getComputedStyle(
                document.querySelector('.ytp-volume-panel, .ytdVolumeControlsSliderContainer'),
            ).display,
            muted: v.muted,
            mutedClass: s && s.classList.contains('yvs-muted'),
            saved: window.savedPositions.slice(-1)[0],
            ytKeyHits: window.ytKeyHits,
        };
    });
const gainAt = (p, cfg) =>
    page.evaluate(([p, cfg]) => window.YVS_Curves.makeCurve(cfg)(p), [p, cfg]);
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
const LOG40 = { type: 'logarithmic', dbRange: 40 };

/* ---------------------------------------------------------------- tests */
await page.goto(`${base}/test/e2e/mock-youtube.html`);
await page.evaluate(() => localStorage.setItem('mockYtVol', '60'));

await check('first run: takes over at the same loudness YouTube had (60%)', async () => {
    await open('');
    const s = await state();
    assert.equal(s.ytVol, 100, 'YouTube volume pinned to 100');
    near(s.native, 0.6 * 0.8, 1e-3, 'output loudness preserved');
    near(s.yt, 0.8, 1e-9, 'getter returns what YouTube wrote');
    assert.equal(s.panelDisplay, 'none', 'native slider hidden');
    assert.ok(s.saved > 0.5 && s.saved < 1, `initial position saved: ${s.saved}`);
});

await check('stored position is applied with the log curve', async () => {
    await open('pos=0.5');
    const s = await state();
    near(s.native, 0.8 * (await gainAt(0.5, LOG40)), 1e-6, 'native = norm * f(0.5)');
    assert.equal(s.aria, 50);
});

await check('YouTube loudness-normalization writes are respected instantly', async () => {
    await page.evaluate(() => (document.querySelector('video').volume = 0.5));
    const s = await state();
    near(s.yt, 0.5, 1e-9, 'getter');
    near(s.native, 0.5 * (await gainAt(0.5, LOG40)), 1e-6, 'native');
    await page.evaluate(() => (document.querySelector('video').volume = 0.8));
});

await check('dragging the slider moves smoothly (no jumps) and lands on the curve', async () => {
    const box = await page.locator('.yvs-track').boundingBox();
    await page.evaluate(() => {
        window.__samples = [];
        const v = document.querySelector('video');
        const g = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume').get;
        v.addEventListener('volumechange', () => window.__samples.push(g.call(v)));
        return true;
    });
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const s = await state();
    near(s.p, 0.9, 0.02, 'position');
    near(s.native, 0.8 * (await gainAt(s.p, LOG40)), 1e-5, 'native after settling');
    const sm = await page.evaluate(() => window.__samples);
    assert.ok(sm.length >= 4, `ramped over several frames: ${sm.length}`);
    for (let i = 1; i < sm.length; i++) {
        assert.ok(sm[i] >= sm[i - 1] - 1e-9, 'monotonic ramp');
    }
    assert.ok(s.saved > 0.85, 'position persisted on release');
});

await check('↑/↓ in the player move our slider and YouTube never sees them', async () => {
    await page.focus('#movie_player');
    const before = (await state()).p;
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(250);
    const s = await state();
    near(s.p, before - 0.1, 1e-6, 'two 5% steps down');
    assert.equal(s.ytKeyHits, 0, 'YouTube handler not reached');
    assert.equal(s.ytVol, 100);
    assert.ok(await page.locator('.yvs-osd').isVisible(), 'OSD shown');
});

await check('keyboard on the focused slider (←/→/Home/End)', async () => {
    await page.focus('.yvs-slider');
    await page.keyboard.press('Home');
    let s = await state();
    assert.equal(s.aria, 0);
    await page.waitForTimeout(250);
    s = await state();
    assert.equal(s.native, 0, 'silent at 0');
    await page.keyboard.press('ArrowRight');
    s = await state();
    assert.equal(s.aria, 5);
    await page.keyboard.press('End');
    await page.waitForTimeout(250);
    s = await state();
    near(s.native, 0.8, 1e-6, 'full at End');
});

await check('mouse wheel over the slider', async () => {
    const box = await page.locator('.yvs-track').boundingBox();
    await page.mouse.move(box.x + 10, box.y + 2);
    const before = (await state()).p;
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(100);
    near((await state()).p, before - 0.05, 1e-6, 'one notch = one 5% step');
});

await check('a volume change made inside YouTube is translated and re-pinned', async () => {
    await page.waitForTimeout(1500);
    const before = (await state()).p;
    await page.evaluate(() => document.getElementById('movie_player').setVolume(95));
    await page.waitForTimeout(50);
    const s = await state();
    near(s.p, before - 0.05, 1e-6, 'moved down 5%');
    assert.equal(s.ytVol, 100);
});

await check('mute state is shown and dragging unmutes', async () => {
    await page.click('#mute');
    await page.waitForTimeout(50); // volumechange is dispatched asynchronously
    let s = await state();
    assert.ok(s.muted && s.mutedClass, 'muted shown');
    const box = await page.locator('.yvs-track').boundingBox();
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);
    await page.waitForTimeout(50);
    s = await state();
    assert.ok(!s.muted && !s.mutedClass, 'unmuted by slider');
});

await check(
    'live settings change: curve switch ramps to the new gain, appearance applies',
    async () => {
        await page.evaluate(() => {
            const s = JSON.parse(JSON.stringify(window.mockSettings));
            s.curve.type = 'linear';
            s.appearance.width = 180;
            s.appearance.label = 'db';
            window.mockSend({ settings: s });
        });
        await page.waitForTimeout(300);
        const s = await state();
        near(s.native, 0.8 * s.p, 1e-5, 'linear now');
        const w = await page.locator('.yvs-track').evaluate((e) => e.getBoundingClientRect().width);
        near(w, 180, 1, 'width');
        const label = await page.locator('.yvs-label').textContent();
        assert.match(label, /dB$/);
    },
);

await check('custom + bézier curves via settings', async () => {
    for (const curve of [
        {
            type: 'custom',
            points: [
                [0, 0],
                [0.5, 0.05],
                [1, 1],
            ],
        },
        { type: 'bezier', bezier: [0.6, 0, 0.9, 0.3] },
    ]) {
        await page.evaluate((curve) => {
            const s = JSON.parse(JSON.stringify(window.mockSettings));
            s.curve = Object.assign({}, s.curve, curve);
            s.behavior.smoothingMs = 0;
            window.mockSend({ settings: s });
        }, curve);
        const s = await state();
        near(s.native, 0.8 * (await gainAt(s.p, curve)), 1e-6, curve.type);
    }
});

const sendRepeat = (repeat) =>
    page.evaluate((repeat) => {
        const s = JSON.parse(JSON.stringify(window.mockSettings));
        s.repeat = { ...s.repeat, ...repeat };
        window.mockSend({ settings: s });
    }, repeat);
const repeatState = () =>
    page.evaluate(() => {
        const sw = document.querySelector('.yvs-repeat-button');
        return {
            present: Boolean(sw),
            beforeAutoplay: sw?.nextElementSibling?.id === 'autonav',
            checked: sw?.getAttribute('aria-checked'),
            loop: document.querySelector('video').loop,
            track: sw && getComputedStyle(sw.querySelector('.yvs-repeat-track')).backgroundColor,
            trackSize: sw && sw.querySelector('.yvs-repeat-track').getBoundingClientRect().width,
            knob: sw && getComputedStyle(sw.querySelector('.yvs-repeat-knob')).backgroundColor,
            symbol: sw && getComputedStyle(sw.querySelector('.yvs-repeat-knob')).backgroundImage,
            apiCalls: window.loopApiCalls,
        };
    });

await check('repeat switch: off by default, added next to autoplay when enabled', async () => {
    assert.equal((await repeatState()).present, false, 'absent by default');
    await sendRepeat({ enabled: true, onColor: '#00ff00' });
    const s = await repeatState();
    assert.ok(s.present && s.beforeAutoplay, 'inserted before the autoplay switch');
    assert.equal(s.trackSize, 30, "visible despite YouTube button styles, autoplay's size");
    assert.equal(s.knob, 'rgb(0, 255, 0)', 'off: knob in the on color, as YouTube does');
    assert.match(s.symbol, /^url\("data:image\/svg\+xml/, 'repeat symbol drawn on the knob');
    assert.equal(s.checked, 'false');
    assert.equal(s.loop, false);
});

await check('repeat switch: clicking toggles looping in its own color', async () => {
    await page.click('.yvs-repeat-button');
    await page.waitForTimeout(300); // track color transition
    let s = await repeatState();
    assert.equal(s.loop, true, 'video loops');
    assert.equal(s.apiCalls, 1, "through YouTube's loop API");
    assert.equal(s.checked, 'true');
    assert.equal(s.track, 'rgb(0, 255, 0)', 'on color');
    assert.equal(s.knob, 'rgb(0, 0, 0)', 'knob color');
    await page.click('.yvs-repeat-button');
    s = await repeatState();
    assert.equal(s.loop, false);
    assert.equal(s.checked, 'false');
});

await check('repeat switch: follows loop changes made by YouTube (context menu)', async () => {
    await page.evaluate(() => (document.querySelector('video').loop = true));
    await page.waitForTimeout(50);
    assert.equal((await repeatState()).checked, 'true');
    await page.evaluate(() => (document.querySelector('video').loop = false));
    await page.waitForTimeout(50);
    assert.equal((await repeatState()).checked, 'false');
});

// Applies cast changes in order, then waits long enough for a due restart to happen.
const castSeeksAfter = async (...changes) => {
    await page.evaluate((changes) => {
        window.castSeeks.length = 0;
        changes.forEach(window.mockCast);
    }, changes);
    await page.waitForTimeout(400);
    return page.evaluate(() => window.castSeeks);
};
const RESTART = [[0, true]];

await check('repeat switch: while casting, restarts the video on the device', async () => {
    const nearEnd = { current: 94.9 }; // 0.1 s before the safe lead of 5 s
    assert.deepEqual(await castSeeksAfter({ on: true }, nearEnd), [], 'not while repeat is off');
    await page.click('.yvs-repeat-button');
    const s = await repeatState();
    assert.equal(s.checked, 'true', "shows YouTube's loop state");
    assert.equal(s.loop, false, "not the page's <video>");

    assert.deepEqual(await castSeeksAfter({ current: 50 }), [], 'not mid-video');
    assert.deepEqual(
        await castSeeksAfter({ ...nearEnd, allowSeeking: false }),
        [],
        'not during an ad',
    );
    assert.deepEqual(
        await castSeeksAfter({ allowSeeking: true, ...nearEnd }, { state: 2 }),
        [],
        'not when paused',
    );
    // The position is reported once; the restart must come from the extension's own timer.
    assert.deepEqual(await castSeeksAfter({ state: 1 }, nearEnd), RESTART, 'near the end');
    assert.deepEqual(await castSeeksAfter(nearEnd), [], 'once, despite a stale position');

    // The device may miss that restart; the end must still trigger another one.
    assert.deepEqual(await castSeeksAfter({ state: 0 }), RESTART, 'when the end was missed');
    assert.equal(await page.evaluate(() => window.castPlays), 1, 'and plays');
    assert.deepEqual(await castSeeksAfter({ state: 1 }, { current: 0.2 }), []);
});

await check('repeat switch: restarts earlier on a device that proved slow', async () => {
    // The device missed the end in the test above.
    assert.deepEqual(await castSeeksAfter({ current: 92 }), []);
    assert.deepEqual(await castSeeksAfter({ current: 93 }), RESTART);
    assert.deepEqual(await castSeeksAfter({ current: 0.2 }), []);

    const { duration } = await page.evaluate(() =>
        document.getElementById('movie_player').getProgressState(),
    );
    assert.deepEqual(await castSeeksAfter({ duration: 10, current: 5 }), [], 'very short video');
    assert.deepEqual(await castSeeksAfter({ current: 6 }), RESTART, 'cuts up to 40%');
    assert.deepEqual(await castSeeksAfter({ current: 0.2 }), []);
    assert.deepEqual(await castSeeksAfter({ duration }), []);
});

await check('repeat switch: restarts closer to the end on a device that answers fast', async () => {
    await castSeeksAfter({ device: 'fast tv' });
    assert.deepEqual(await castSeeksAfter({ duration: 10, current: 6 }), [], 'cuts up to 25%');
    await castSeeksAfter({ duration: 100, current: 0.2 });
    // The lead adapts after five confirmed restarts.
    for (let i = 0; i < 5; i++) {
        assert.deepEqual(await castSeeksAfter({ current: 95 }), RESTART, `safe lead, round ${i}`);
        assert.deepEqual(await castSeeksAfter({ current: 0.2 }), []);
    }
    assert.deepEqual(await castSeeksAfter({ current: 95 }), [], 'lead got shorter');
    assert.deepEqual(await castSeeksAfter({ current: 98.4 }), RESTART);
    assert.deepEqual(await castSeeksAfter({ current: 0.2 }), []);
});

await check('repeat switch: stops restarting when repeat or casting ends', async () => {
    await page.click('.yvs-repeat-button');
    assert.equal((await repeatState()).checked, 'false');
    assert.deepEqual(await castSeeksAfter({ state: 1 }, { current: 99 }), []);
    assert.deepEqual(await castSeeksAfter({ loop: true, on: false, current: 99 }), []);
    assert.equal((await repeatState()).checked, 'false', "follows the page's <video> again");
});

await check('repeat switch: removed when turned off in the settings', async () => {
    await sendRepeat({ enabled: false });
    assert.equal((await repeatState()).present, false);
});

const volumeControls = () =>
    page.evaluate(() => ({
        slider: Boolean(document.querySelector('.yvs-slider')),
        youTubePanel: getComputedStyle(document.querySelector('.ytp-volume-panel')).display,
        castVolumes: window.castVolumes,
        value: Number(document.querySelector('.yvs-slider')?.getAttribute('aria-valuenow')),
        text: document.querySelector('.yvs-slider')?.getAttribute('aria-valuetext'),
    }));
const setEnabled = (enabled) =>
    page.evaluate(
        (enabled) => window.mockSend({ settings: { ...window.mockSettings, enabled } }),
        enabled,
    );

await check("casting: the slider shows and sets the TV's volume", async () => {
    // The test above stopped casting; wait until the slider shows this computer's volume again.
    await page.waitForFunction(() =>
        /dB/.test(document.querySelector('.yvs-slider')?.getAttribute('aria-valuetext')),
    );
    const before = await state();
    await page.evaluate(() => {
        window.castVolumes.length = 0;
        window.mockCast({ on: true, state: 1 });
        // As YouTube does on connecting: it adopts the device's volume.
        document.getElementById('movie_player').setVolume(30);
    });
    await page.waitForTimeout(300);
    let c = await volumeControls();
    assert.deepEqual(c.castVolumes, [30], 'not pushed to 100');
    assert.equal(c.slider, true);
    assert.equal(c.youTubePanel, 'none', "YouTube's own slider stays hidden");
    assert.equal(c.value, 30, "shows the TV's volume");
    assert.doesNotMatch(c.text, /dB/, 'no curve values');

    await page.focus('#movie_player');
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(500);
    c = await volumeControls();
    assert.deepEqual(c.castVolumes, [30, 35], 'the player shortcut sets the TV volume');
    assert.equal(c.value, 35, 'and moves the slider');

    const savedBefore = await page.evaluate(() => window.savedPositions.slice(-1)[0]);
    await page.focus('.yvs-slider');
    await page.keyboard.press('End');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('Home');
    c = await volumeControls();
    assert.deepEqual(c.castVolumes, [30, 35], 'nothing is sent while the slider still moves');
    await page.waitForTimeout(4700); // the device gets time to report back between changes
    c = await volumeControls();
    assert.deepEqual(
        c.castVolumes,
        [30, 35, 0],
        'the slider sets the TV volume, without the curve',
    );
    assert.equal(
        await page.evaluate(() => window.savedPositions.slice(-1)[0]),
        savedBefore,
        'the saved position is not touched',
    );

    await setEnabled(false);
    await setEnabled(true);
    await page.waitForTimeout(300);
    c = await volumeControls();
    assert.deepEqual(
        c.castVolumes,
        [30, 35, 0],
        'turning the extension off and on changes nothing',
    );
    assert.equal(c.value, 0, 'and the slider returns with the TV volume');

    await page.evaluate(() => window.mockCast({ on: false, state: 1 }));
    await page.waitForTimeout(300); // volume ramp
    const after = await state();
    assert.equal(after.ytVol, 100, 'pinned again');
    near(after.p, before.p, 1e-9, 'same slider position as before casting');
    near(after.native, before.native, 1e-6, 'same loudness as before casting');
    assert.deepEqual((await volumeControls()).castVolumes, [30, 35, 0]);
});

await check(
    'disabling restores YouTube slider at the same loudness, re-enabling takes over again',
    async () => {
        const before = await state();
        await page.evaluate(() => {
            const s = JSON.parse(JSON.stringify(window.mockSettings));
            s.enabled = false;
            window.mockSend({ settings: s });
        });
        const s = await page.evaluate(() => {
            const v = document.querySelector('video');
            return {
                slider: Boolean(document.querySelector('.yvs-slider')),
                own: Object.prototype.hasOwnProperty.call(v, 'volume'),
                native: v.volume,
                ytVol: document.getElementById('movie_player').getVolume(),
                panel: getComputedStyle(document.querySelector('.ytp-volume-panel')).display,
            };
        });
        assert.equal(s.slider, false);
        assert.equal(s.own, false, 'property override removed');
        assert.notEqual(s.panel, 'none');
        near(s.native, before.native, 0.006, 'same loudness (YouTube integer %)');
        await page.evaluate(() => window.mockSend({ settings: window.mockSettings }));
        await page.waitForSelector('.yvs-slider');
        const s2 = await state();
        assert.equal(s2.ytVol, 100);
    },
);

await check('new <video> elements are patched before they can play', async () => {
    const r = await page.evaluate(async () => {
        const v = document.createElement('video');
        v.volume = 1;
        document.getElementById('movie_player').appendChild(v);
        await Promise.resolve();
        const native = Object.getOwnPropertyDescriptor(
            HTMLMediaElement.prototype,
            'volume',
        ).get.call(v);
        return { own: Object.prototype.hasOwnProperty.call(v, 'volume'), native };
    });
    assert.equal(r.own, true);
    assert.ok(r.native < 1, `already attenuated: ${r.native}`);
});

// Moves the mock player into YouTube's Shorts layout, whose volume control is outside the player.
const enterShorts = () =>
    page.evaluate(() => {
        const el = (tag, className) => Object.assign(document.createElement(tag), { className });
        const pl = document.getElementById('movie_player');
        pl.querySelector('.ytp-volume-area').remove();
        pl.id = 'shorts-player';
        const item = el('ytd-reel-video-renderer', '');
        pl.replaceWith(item);
        const area = el('div', 'ytdVolumeControlsVolumeControlsContainer');
        const panel = el('div', 'ytdVolumeControlsSliderContainer');
        area.append(el('button', 'ytdVolumeControlsMuteIconButton'), panel);
        item.append(pl, area);
    });

await check('Shorts: the slider and curve replace the volume control', async () => {
    await open('pos=0.5');
    await enterShorts();
    await page.waitForSelector('.ytdVolumeControlsVolumeControlsContainer > .yvs-slider');
    const panel = await page.evaluate(
        () => getComputedStyle(document.querySelector('.ytdVolumeControlsSliderContainer')).display,
    );
    assert.equal(panel, 'none', "YouTube's slider is hidden");
    await page.focus('.yvs-slider');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(300);
    const s = await state();
    assert.equal(s.ytVol, 100);
    near(s.native, 0.8 * (await gainAt(s.p, LOG40)), 1e-6, 'curve applied');

    await sendRepeat({ enabled: true });
    assert.equal((await repeatState()).present, false, 'no repeat switch');
});

await check('Shorts: arrow keys in the player are left to YouTube', async () => {
    await page.focus('#shorts-player');
    const hits = await page.evaluate(() => window.ytKeyHits);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => window.ytKeyHits), hits + 1);
});

await check('no page errors (Trusted Types enforced)', async () => {
    assert.deepEqual(errors, []);
});

await page.screenshot({
    path: path.join(ROOT, 'test/e2e/last-run.png'),
    clip: { x: 20, y: 470, width: 600, height: 110 },
});
await browser.close();
server.close();
const failed = results.filter((r) => r[0] !== 'ok').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
