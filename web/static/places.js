import { DIRECTIONS, add, length, normalized, scaled } from './vector.js';
import { axes, awayFrom, hit, moved, wayOut } from './surface.js';
import { FOCAL_LENGTH } from './camera.js';

const SPOTS = 10;
const VIEWS = 5;
// The share of the sky in a good view
const SKY = 0.2;

/** The view of an object's `places` entry: its eye, direction of view and up. */
export function placeFrom([eye, forward, up]) {
    return { eye, ...axes(forward, up) };
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function rayOf(view, u, v) {
    return normalized(add(add(scaled(view.forward, FOCAL_LENGTH), view.right, u), view.up, v));
}

// From 0 to 1: how much the distances of neighboring pixels jump
function graininess(object, eye, view) {
    let sum = 0;
    let count = 0;
    for (let v = -0.8; v <= 0.8; v += 0.4) {
        for (let u = -1; u <= 1; u += 0.5) {
            const [left, middle, right] = [-0.004, 0, 0.004]
                .map((shift) => hit(object, eye, rayOf(view, u + shift, v), 0.0012));
            if (left === null || !middle || right === null) continue;
            count++;
            sum += Math.min(1, Math.abs(left + right - 2 * middle) / middle / 0.02);
        }
    }
    return count > 0 ? sum / count : 0;
}

// From 0 to 1: how much of what is in view faces different ways
function variety(object, eye, view) {
    let sum = [0, 0, 0];
    let count = 0;
    for (const v of [-0.6, 0, 0.6]) {
        for (const u of [-0.8, 0, 0.8]) {
            const direction = rayOf(view, u, v);
            const t = hit(object, eye, direction, 0.003);
            if (t === null) continue;
            sum = add(sum, awayFrom(object, add(eye, direction, t * 0.995)));
            count++;
        }
    }
    return count > 0 ? 1 - length(sum) / count : 0;
}

// Better with things at many distances, some sky, nothing right in front and little grain
function scoreOf(object, eye, view, height) {
    const depths = [];
    let sky = 0;
    let blocked = 0;
    for (let v = -0.8; v <= 0.8; v += 0.4) {
        for (let u = -1.26; u <= 1.27; u += 0.42) {
            const t = hit(object, eye, rayOf(view, u, v), 0.004);
            if (t === null) {
                sky++;
            } else {
                depths.push(Math.log(t / height));
                if (t < height * 0.35) blocked++;
            }
        }
    }
    if (depths.length < 10) return -Infinity;
    const mean = depths.reduce((sum, depth) => sum + depth, 0) / depths.length;
    const spread = Math.sqrt(depths.reduce((sum, depth) => sum + (depth - mean) ** 2, 0) / depths.length);
    const skyShare = sky / (sky + depths.length);
    // Without it, the flat sides of a box would win
    const sides = object.isHollow ? variety(object, eye, view) * 1.5 : 0;
    return Math.min(spread, 1.6) - Math.abs(skyShare - SKY) * 2.5 - blocked * 0.12
        - graininess(object, eye, view) * 1.5 + sides;
}

// A random spot over the surface as seen from outside, or null
function spotAbove(object) {
    const outwards = normalized(pick(DIRECTIONS).map((x) => x + (Math.random() - 0.5) * 0.2));
    const far = scaled(outwards, object.radius * 2);
    const t = hit(object, far, scaled(outwards, -1));
    if (t === null) return null;
    const height = Math.max(object.radius * 10 ** (-0.8 - Math.random() * 2.4), object.closest * 3);
    return { eye: moved(object, far, scaled(outwards, height - t), height * 0.4), height };
}

// A random spot in one of the holes, or null
function spotInside(object) {
    const least = object.radius * 10 ** (-1 - Math.random() * 1.5);
    for (let i = 0; i < 300; i++) {
        const eye = [0, 1, 2].map(() => (Math.random() * 2 - 1) * object.radius);
        const height = object.distance(eye);
        if (length(eye) < object.radius && height > least && height < least * 4) return { eye, height };
    }
    return null;
}

/** A random place near the surface of `object` with a good view of it, or null. */
export function findPlace(object) {
    let best = null;
    let bestScore = -Infinity;
    for (let i = 0; i < SPOTS; i++) {
        const spot = object.isHollow ? spotInside(object) : spotAbove(object);
        if (!spot || !wayOut(object, spot.eye, object.radius * 1.5)) continue;
        const { eye, height } = spot;
        const outwards = normalized(eye);
        const up = normalized(add(awayFrom(object, eye), outwards, 0.8));
        const ground = axes(up, outwards.map((x, axis) => x + axis + 1));
        const turn = Math.random() * 2 * Math.PI;
        for (let k = 0; k < VIEWS; k++) {
            const angle = turn + (k * 2 * Math.PI) / VIEWS;
            const along = add(scaled(ground.right, Math.cos(angle)), ground.up, Math.sin(angle));
            const view = axes(add(along, up, -0.35 - 0.3 * Math.random()), up);
            const score = scoreOf(object, eye, view, height);
            if (score > bestScore) {
                bestScore = score;
                best = { eye, ...view };
            }
        }
    }
    return best;
}
