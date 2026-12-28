import { POWER_RANGE, SHAPES } from './mandelbulb.js';
import { PLACES, findPlace, placeNamed } from './places.js';
import { clamp } from './vector.js';

// The coefficients of cosine palettes, https://iquilezles.org/articles/palettes/
const PALETTES = {
    Standard: [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [1, 1, 1], [0.263, 0.416, 0.557]],
    Fire: [[0.5, 0.5, 0], [0.5, 0.5, 0], [0.1, 0.5, 0], [0, 0, 0]],
    Neon: [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [2, 1, 0], [0.5, 0.2, 0.25]],
    Ocean: [[0.4, 0.5, 0.6], [0.4, 0.45, 0.4], [1, 1, 1], [0.55, 0.45, 0.35]],
    Copper: [[0.6, 0.4, 0.3], [0.4, 0.35, 0.3], [1, 1, 1], [0, 0.08, 0.16]],
};
const CUSTOM = 'Custom';

const DEFAULT_COLORS = {
    density: 1.05, shift: 0.93, light: 50, rim: 0.25, shadows: 1.2, haze: 0.6, background: 1,
};
const FIRST_SHAPE = 'Mandelbulb';
// Radians per second through the powers and back
const SWEEP_SPEED = 0.1;
const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const READOUT_MS = 120;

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
 * something new to draw.
 */
export function setupPanel(object, camera, changed) {
    const colors = { palette: 'Standard', custom: null, ...DEFAULT_COLORS };
    // The name of the shape or place shown, or '' after moving away from a place
    let location = FIRST_SHAPE;
    // How far a sweep through the powers is, in radians
    let sweep = null;
    let turnsAlone = !calmMotion.matches;
    let readoutTime = 0;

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

    const act = (action) => () => {
        action();
        update();
        changed();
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
            [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], three(() => 0.6 + 0.8 * Math.random()), three(Math.random),
        ];
    }));
    for (const id of Object.keys(DEFAULT_COLORS)) {
        $(id).addEventListener('input', (event) => {
            colors[id] = Number(event.target.value);
            changed();
        });
    }
    $('reset-colors').addEventListener('click', act(() => {
        Object.assign(colors, DEFAULT_COLORS, { palette: 'Standard', custom: null });
    }));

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

    camera.flyTo(startPlace(), { instantly: true });
    if (turnsAlone) camera.startTurning();
    update();

    return {
        /** What `setupInput` needs from the menu. */
        toggleAutoZoom: act(toggleAutoZoom),
        findPlace: act(findAnother),
        reset: act(reset),
        wandered() {
            if (location in PLACES) location = '';
            update();
        },

        /** To call once the view was left alone for a while. */
        rest() {
            if (turnsAlone && camera.isFarAway) act(() => camera.startTurning())();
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
