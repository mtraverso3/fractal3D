// Views as links: the part after the # says what to show, and what it leaves out is as usual
import { length } from './vector.js';
import { axes } from './surface.js';

// The settings of each kind of object, by the name of its shader, with how many numbers they have. Links that name no kind
// show the first.
const KINDS = {
    mandelbulb: { power: 1, julia: 3 },
    mandelbox: { scale: 1 },
};
const FIRST_KIND = Object.keys(KINDS)[0];

// Digits of a position past the size of the distance to the surface, which decides what is visible
const EXTRA_DIGITS = 4;
const DIRECTION_DIGITS = 6;
const MOST_DIGITS = 100;

// Without needless zeros at the end
const write = (numbers, digits) => numbers.map((x) => x.toFixed(digits).replace(/\.?0+$/, '')).join('_');

// `count` numbers, or null
function read(text, count) {
    const parts = (text ?? '').split('_');
    const numbers = parts.map(Number);
    const isValid = parts.length === count && parts.every((part) => part.trim() !== '') && numbers.every(Number.isFinite);
    return isValid ? numbers : null;
}

const digitsAt = (distance) => (
    Math.min(MOST_DIGITS, Math.max(DIRECTION_DIGITS, EXTRA_DIGITS - Math.floor(Math.log10(distance))))
);

/** The position `eye`, at `distance` from the surface, as decimals of any length. */
export const writeEye = (eye, distance) => write(eye, digitsAt(distance));

export const readEye = (text) => read(text, 3);

/**
 * The link to a view: the `kind` of shape and its `settings`, where the camera is as `place`, at
 * `distance` from the surface in a window of `aspect`, and the `colors` that aren't as usual.
 */
export function writeLink({ kind = FIRST_KIND, settings, place, distance, aspect, colors }) {
    const digits = digitsAt(distance);
    const params = new URLSearchParams(kind === FIRST_KIND ? {} : { shape: kind });
    for (const name of Object.keys(KINDS[kind])) {
        if (settings[name] != null) params.set(name, write([settings[name]].flat(), digits));
    }
    params.set('eye', writeEye(place.eye, distance));
    params.set('look', write(place.forward, DIRECTION_DIGITS));
    params.set('up', write(place.up, DIRECTION_DIGITS));
    params.set('aspect', aspect.toFixed(2));
    for (const [name, value] of Object.entries(colors)) {
        params.set(name, Array.isArray(value) ? write(value.flat(), 4) : value);
    }
    return `#${params}`;
}

/**
 * What a link shows, or null if it isn't one. `colors` are the texts of all that `writeLink` was
 * given, still to be checked.
 */
export function readLink(link) {
    const params = Object.fromEntries(new URLSearchParams(link.replace(/^#/, '')));
    const { shape: kind = FIRST_KIND, eye, look, up, aspect, ...colors } = params;
    const place = [readEye(eye), read(look, 3), read(up, 3)];
    if (!Object.hasOwn(KINDS, kind) || place.includes(null) || !place.every(length)) return null;

    const settings = {};
    for (const [name, count] of Object.entries(KINDS[kind])) {
        const numbers = read(colors[name], count);
        settings[name] = numbers && count === 1 ? numbers[0] : numbers;
        delete colors[name];
    }
    return {
        kind,
        settings,
        place: { eye: place[0], ...axes(place[1], place[2]) },
        aspect: read(aspect, 1)?.[0] ?? null,
        colors,
    };
}

/** `count` rows of three numbers from the text of a color setting, or null. */
export function readRows(text, count) {
    const numbers = read(text, count * 3);
    return numbers && Array.from({ length: count }, (_, i) => numbers.slice(i * 3, i * 3 + 3));
}
