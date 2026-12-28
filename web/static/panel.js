import { readLink, readRows, writeLink } from './link.js';
import { POWER_RANGE, SHAPES } from './mandelbulb.js';
import { PLACES, findPlace, placeNamed } from './places.js';
import { setupSavedPlaces } from './saved.js';
import { outside } from './surface.js';
import { clamp, length, scaled } from './vector.js';

// The coefficients of cosine palettes, https://iquilezles.org/articles/palettes/
const PALETTES = {
    Standard: [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [1, 1, 1], [0.263, 0.416, 0.557]],
    Fire: [[0.5, 0.5, 0], [0.5, 0.5, 0], [0.1, 0.5, 0], [0, 0, 0]],
    Neon: [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [2, 1, 0], [0.5, 0.2, 0.25]],
    Ocean: [[0.4, 0.5, 0.6], [0.4, 0.45, 0.4], [1, 1, 1], [0.55, 0.45, 0.35]],
    Copper: [[0.6, 0.4, 0.3], [0.4, 0.35, 0.3], [1, 1, 1], [0, 0.08, 0.16]],
};
const CUSTOM = 'Custom';
// What random palettes have in common
const CUSTOM_BASE = [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5]];

const DEFAULT_COLORS = {
    density: 1.05, shift: 0.93, light: 50, rim: 0.25, shadows: 1.2, haze: 0.6, background: 1,
};
const FIRST_SHAPE = 'Mandelbulb';
// Radians per second through the powers and back
const SWEEP_SPEED = 0.1;
const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const READOUT_MS = 120;
// Safari allows 100 changes of the address in 30 seconds
const ADDRESS_MS = 500;
const COPIED_MS = 1500;
const ERROR_MS = 8000;

const $ = (id) => document.getElementById(id);
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
const phoneLayout = matchMedia('(max-width: 600px) and (orientation: portrait)');

/** Like `Zoom 1,250×`, or `Zoom 2.1 × 10⁷` where digits stop being readable. */
export function describeZoom(zoom) {
    if (zoom < 9.95) return `Zoom ${zoom.toFixed(1)}×`;
    if (zoom < 1e6) return `Zoom ${Math.round(zoom).toLocaleString('en-US')}×`;
    const exponent = Math.floor(Math.log10(zoom));
    const digits = [...String(exponent)].map((digit) => SUPERSCRIPTS[digit]).join('');
    return `Zoom ${(zoom / 10 ** exponent).toFixed(1)} × 10${digits}`;
}

let errorTimer = 0;

/** Shows `message` for a while. */
function showError(message) {
    $('error').textContent = message;
    $('error').hidden = false;
    clearTimeout(errorTimer);
    errorTimer = setTimeout(() => { $('error').hidden = true; }, ERROR_MS);
}

function download(blob, name) {
    const address = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = address;
    anchor.download = name;
    anchor.click();
    // Long enough for the download to have begun
    setTimeout(() => URL.revokeObjectURL(address), 60000);
}

function setCollapsed(collapsed) {
    const toggle = $('toggle-panel');
    $('panel').classList.toggle('collapsed', collapsed);
    toggle.textContent = collapsed ? 'Menu' : '–';
    toggle.title = collapsed ? '' : 'Hide controls';
    toggle.setAttribute('aria-expanded', String(!collapsed));
}

/** Where the middle of the view is, as shares of the window, and its scale, beside the menu. */
export function viewCenter() {
    const panel = $('panel');
    if (panel.classList.contains('collapsed')) return [0.5, 0.5, 1];
    if (phoneLayout.matches) return [0.5, 0.5 + panel.offsetHeight / innerHeight / 2, 0.8];
    if (innerWidth <= 600) return [0.5, 0.5, 1];
    return [0.5 + panel.getBoundingClientRect().right / innerWidth / 2, 0.5, 1];
}

/**
 * Fills in the menu and connects it to `object` and `camera`. `changed()` is called when there is
 * something new to draw. `thumbnail()` returns a small picture of the view as a data URL, `sizes()`
 * what `pictureSizes` does, and `takePicture({ scale, signal, progress })` a PNG of the view.
 */
export function setupPanel(object, camera, { changed, thumbnail, sizes, takePicture }) {
    const colors = { palette: 'Standard', custom: null, ...DEFAULT_COLORS };
    // The name of the shape or place shown, or '' after moving away from a place
    let location = FIRST_SHAPE;
    // How far a sweep through the powers is, in radians
    let sweep = null;
    let turnsAlone = !calmMotion.matches;
    let readoutTime = 0;
    let addressTimer = 0;
    let copiedTimer = 0;

    const startPlace = () => camera.startPlace(innerWidth / innerHeight);

    function updateReadout() {
        readoutTime = performance.now();
        $('zoom').textContent = describeZoom(camera.magnification);
        $('zoom-limit').hidden = !camera.atClosest;
    }

    function update() {
        updateReadout();
        $('location').value = location;
        $('auto-zoom').textContent = camera.isAutoZooming ? 'Stop zooming' : 'Auto zoom';
        $('auto-zoom').setAttribute('aria-pressed', String(camera.isAutoZooming));
        $('quick').textContent = camera.isAutoZooming ? 'Stop zooming' : 'Find a place';
        $('auto-turn').setAttribute('aria-pressed', String(turnsAlone));
        $('sweep').setAttribute('aria-pressed', String(sweep !== null));
        $('power').value = object.power;
        $('power-value').textContent = Number(object.power.toFixed(1));
        $('palette').value = colors.custom ? CUSTOM : colors.palette;
        for (const id of Object.keys(DEFAULT_COLORS)) $(id).value = colors[id];
    }

    // Only what isn't as usual
    function linkColors() {
        const names = Object.keys(DEFAULT_COLORS).filter((name) => colors[name] !== DEFAULT_COLORS[name]);
        return {
            ...(colors.custom ? { custom: colors.custom.slice(2) }
                : colors.palette !== 'Standard' && { palette: colors.palette }),
            ...Object.fromEntries(names.map((name) => [name, colors[name]])),
        };
    }

    const link = () => writeLink({
        settings: object,
        place: camera.place,
        distance: camera.view.distance,
        aspect: innerWidth / innerHeight,
        colors: linkColors(),
    });

    // Keeps the address up to date, so that reloading the page or copying it from there works.
    // Until the first action it stays short.
    function writeAddress() {
        clearTimeout(addressTimer);
        addressTimer = 0;
        history.replaceState(null, '', link());
    }
    const remember = () => {
        addressTimer ||= setTimeout(writeAddress, ADDRESS_MS);
    };

    const act = (action) => () => {
        action();
        update();
        changed();
        remember();
    };

    function goTo(name) {
        const shape = SHAPES[name] ?? SHAPES[FIRST_SHAPE];
        const place = name in SHAPES ? startPlace() : placeNamed(name);
        const isSame = object.power === shape.power && String(object.julia) === String(shape.julia ?? null);
        sweep = null;
        location = name;
        object.power = shape.power;
        object.julia = shape.julia ?? null;
        camera.flyTo(place, { instantly: !isSame || calmMotion.matches });
    }

    function findAnother() {
        const place = findPlace(object);
        if (!place) return;
        location = '';
        camera.flyTo(place, { instantly: calmMotion.matches });
    }

    function setPower(power) {
        object.power = power;
        camera.objectChanged();
        if (location in PLACES) location = '';
    }

    function setColors({ palette, custom, ...sliders }) {
        const waves = readRows(custom, 2);
        Object.assign(colors, DEFAULT_COLORS, {
            palette: Object.hasOwn(PALETTES, palette ?? '') ? palette : 'Standard',
            custom: waves && [...CUSTOM_BASE, ...waves],
        });
        for (const id of Object.keys(DEFAULT_COLORS)) {
            const value = sliders[id] ? Number(sliders[id]) : NaN;
            if (Number.isFinite(value)) colors[id] = clamp(value, Number($(id).min), Number($(id).max));
        }
    }

    // Shows what a link says. Returns whether it is one.
    function open(text, { instantly = false } = {}) {
        const shown = readLink(text);
        if (!shown) return false;
        const { place, aspect } = shown;
        const power = clamp(shown.settings.power ?? SHAPES[FIRST_SHAPE].power, ...POWER_RANGE);
        const { julia } = shown.settings;
        const isSame = object.power === power && String(object.julia) === String(julia);
        sweep = null;
        object.power = power;
        object.julia = julia;
        const names = Object.keys(SHAPES).filter((name) => String(SHAPES[name].julia ?? null) === String(julia));
        location = names.find((name) => SHAPES[name].power === power) ?? names[0] ?? FIRST_SHAPE;
        setColors(shown.colors);

        const farthest = 4 * object.radius;
        let { eye } = place;
        // From a wide window to a narrow one, step back to see as much of the whole shape
        if (aspect > 0 && object.distance(eye) > 0.3 * object.radius) {
            const [here, there] = [startPlace(), camera.startPlace(aspect)].map((start) => length(start.eye));
            eye = scaled(eye, Math.max(1, here / there));
        }
        if (length(eye) > farthest) eye = scaled(eye, farthest / length(eye));
        eye = outside(object, eye, 0.02 * object.radius);
        camera.flyTo({ ...place, eye }, { instantly: instantly || !isSame || calmMotion.matches });
        return true;
    }

    async function copyLink() {
        writeAddress();
        try {
            await navigator.clipboard.writeText(window.location.href);
        } catch (error) {
            console.error(error);
            showError('The link could not be copied. Copy it from the address bar instead.');
            return;
        }
        $('copy-link').textContent = 'Copied';
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => { $('copy-link').textContent = 'Copy link'; }, COPIED_MS);
    }

    let saving = null;

    function updateSizes() {
        const chosen = $('image-size').value;
        const options = sizes().map(({ scale, width, height }) => new Option(`${width} × ${height}`, scale));
        $('image-size').replaceChildren(...options);
        if (options.some(({ value }) => value === chosen)) $('image-size').value = chosen;
    }

    async function saveImage() {
        if (saving) {
            saving.abort();
            return;
        }
        saving = new AbortController();
        const button = $('save-image');
        const size = $('image-size').selectedOptions[0].text.replaceAll(' ', '').replace('×', 'x');
        const { signal } = saving;
        const progress = (share) => { button.textContent = `Cancel (${Math.floor(share * 100)}%)`; };
        progress(0);
        try {
            const image = await takePicture({ scale: Number($('image-size').value), signal, progress });
            if (image) download(image, `mandelbulb-${size}.png`);
        } catch (error) {
            console.error(error);
            showError('The image could not be saved. Try a smaller size.');
        }
        saving = null;
        button.textContent = 'Save image';
    }

    function placeName() {
        if (location in PLACES) return location;
        return location && camera.isFarAway ? location : describeZoom(camera.magnification);
    }

    const reset = () => goTo(location in SHAPES ? location : FIRST_SHAPE);
    const toggleAutoZoom = () => camera.toggleAutoZoom(Number($('zoom-speed').value));

    for (const [label, names] of [['Whole shapes', Object.keys(SHAPES)], ['Places', Object.keys(PLACES)]]) {
        const group = document.createElement('optgroup');
        group.label = label;
        group.append(...names.map((name) => new Option(name)));
        $('location').append(group);
    }
    const elsewhere = new Option('Somewhere else', '');
    elsewhere.hidden = true;
    $('location').append(elsewhere);
    $('palette').append(...Object.keys(PALETTES).map((name) => new Option(name)));
    const custom = new Option(CUSTOM);
    custom.hidden = true;
    $('palette').append(custom);
    [$('power').min, $('power').max] = POWER_RANGE;

    $('location').addEventListener('change', (event) => act(() => goTo(event.target.value))());
    $('auto-zoom').addEventListener('click', act(toggleAutoZoom));
    $('find-place').addEventListener('click', act(findAnother));
    $('quick').addEventListener('click', act(() => (camera.isAutoZooming ? camera.stop() : findAnother())));
    $('zoom-out').addEventListener('click', act(() => {
        if (camera.isAutoZooming || camera.isTurning || camera.isFlying) camera.stop();
        camera.zoom(-1.4);
    }));
    $('reset').addEventListener('click', act(reset));
    $('zoom-speed').addEventListener('change', (event) => camera.setAutoZoomSpeed(Number(event.target.value)));

    $('power').addEventListener('input', (event) => act(() => {
        sweep = null;
        if (!camera.isTurning) camera.stop();
        setPower(Number(event.target.value));
    })());
    $('sweep').addEventListener('click', act(() => {
        const [low, high] = POWER_RANGE.map(Math.log);
        const share = clamp((Math.log(object.power) - low) / (high - low), 0, 1);
        sweep = sweep === null ? Math.acos(1 - 2 * share) : null;
    }));
    $('auto-turn').addEventListener('click', act(() => {
        turnsAlone = !turnsAlone;
        if (turnsAlone) camera.startTurning();
        else if (camera.isTurning) camera.stop();
    }));

    $('palette').addEventListener('change', (event) => act(() => {
        colors.palette = event.target.value;
        colors.custom = null;
    })());
    $('random-palette').addEventListener('click', act(() => {
        const three = (make) => [make(), make(), make()];
        colors.custom = [
            ...CUSTOM_BASE, three(() => 0.6 + 0.8 * Math.random()), three(Math.random),
        ];
    }));
    for (const id of Object.keys(DEFAULT_COLORS)) {
        $(id).addEventListener('input', (event) => {
            colors[id] = Number(event.target.value);
            changed();
            remember();
        });
    }
    $('reset-colors').addEventListener('click', act(() => {
        Object.assign(colors, DEFAULT_COLORS, { palette: 'Standard', custom: null });
    }));

    $('copy-link').addEventListener('click', copyLink);
    $('save-image').addEventListener('click', saveImage);
    addEventListener('resize', updateSizes);
    updateSizes();
    const openHere = (text) => act(() => open(text))();
    setupSavedPlaces(() => ({ name: placeName(), link: link(), picture: thumbnail() }), openHere);
    addEventListener('hashchange', () => openHere(window.location.hash));

    $('toggle-help').addEventListener('click', () => {
        const help = $('help');
        help.hidden = !help.hidden;
        $('toggle-help').setAttribute('aria-expanded', String(!help.hidden));
    });
    $('toggle-panel').addEventListener('click', () => {
        setCollapsed(!$('panel').classList.contains('collapsed'));
    });
    // The view is centered beside the menu
    new ResizeObserver(changed).observe($('panel'));
    if (matchMedia('(max-width: 600px), (max-height: 500px)').matches) setCollapsed(true);

    if (!open(window.location.hash, { instantly: true })) {
        camera.flyTo(startPlace(), { instantly: true });
        if (turnsAlone) camera.startTurning();
    }
    update();

    return {
        /** What `setupInput` needs from the menu. */
        toggleAutoZoom: act(toggleAutoZoom),
        findPlace: act(findAnother),
        reset: act(reset),
        wandered() {
            if (location in PLACES) location = '';
            update();
            remember();
        },

        /** To call once the view was left alone for a while. */
        rest() {
            if (!turnsAlone || !camera.isFarAway) return;
            camera.startTurning();
            update();
            changed();
        },

        /** Sweeps on by `seconds`. Returns whether the shape changes. */
        step(seconds) {
            if (sweep === null) return false;
            sweep += SWEEP_SPEED * seconds;
            // The same factor per step, as the lower powers change the shape more
            const [low, high] = POWER_RANGE;
            setPower(low * (high / low) ** ((1 - Math.cos(sweep)) / 2));
            $('power').value = object.power;
            $('power-value').textContent = Number(object.power.toFixed(1));
            return true;
        },

        /** Keeps the zoom shown up to date while `isMoving`, and everything once it stops. */
        follow(isMoving) {
            if (!isMoving) {
                update();
                if (window.location.hash) remember();
            } else if (performance.now() - readoutTime > READOUT_MS) {
                updateReadout();
            }
        },

        /** What the shader needs besides the camera. */
        get settings() {
            return {
                power: object.power,
                julia: object.julia,
                palette: colors.custom ?? PALETTES[colors.palette],
                color_scale: colors.density,
                color_offset: colors.shift,
                light_angle: (colors.light * Math.PI) / 180,
                rim_strength: colors.rim,
                ao_strength: colors.shadows,
                haze: colors.haze,
                background_glow_intensity: colors.background,
                quality: Number($('quality').value),
            };
        },
    };
}
