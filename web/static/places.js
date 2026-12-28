import { DIRECTIONS, add, normalized, scaled } from './vector.js';
import { CLOSEST, axes, awayFrom, hit, moved, wayOut } from './surface.js';
import { FOCAL_LENGTH } from './camera.js';

// Eye, direction of view and up, on the Mandelbulb of power 8
export const PLACES = {
    Canyon: [
        [0.208401981, 0.149189027, 0.990955065],
        [0.058183, -0.98376, -0.16978],
        [-0.33892, -0.17943, 0.92355],
    ],
    Domes: [
        [-0.922378779, -0.281810926, 0.0884506714],
        [0.32403, 0.94456, 0.053102],
        [-0.90047, 0.32514, -0.28884],
    ],
    Tower: [
        [0.168857392, -0.0119011776, -0.977103868],
        [-0.14023, 0.98214, 0.12544],
        [0.79511, 0.1872, -0.57685],
    ],
    Peak: [
        [-0.795982078, -0.458967518, 0.38200167],
        [0.039197, 0.99826, 0.044021],
        [-0.66723, -0.0066465, 0.74483],
    ],
    Valley: [
        [0.136333855, -0.952240926, -0.0487789918],
        [-0.89671, 0.35152, -0.26898],
        [-0.13361, -0.79431, -0.59264],
    ],
    Cliffs: [
        [0.546639545, 0.80201789, 0.32269515],
        [-0.78614, 0.039283, 0.6168],
        [0.12649, 0.98708, 0.098348],
    ],
    'Long slope': [
        [0.855306736, -0.437530085, -0.0259904803],
        [-0.74727, -0.3983, 0.53192],
        [0.61201, -0.72438, 0.31736],
    ],
};

const SPOTS = 10;
const VIEWS = 5;
// The share of the sky in a good view
const SKY = 0.2;

export function placeNamed(name) {
    const [eye, forward, up] = PLACES[name];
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
    return Math.min(spread, 1.6) - Math.abs(skyShare - SKY) * 2.5 - blocked * 0.12
        - graininess(object, eye, view) * 1.5;
}

/** A random place over the surface of `object` with a good view of it, or null. */
export function findPlace(object) {
    let best = null;
    let bestScore = -Infinity;
    for (let i = 0; i < SPOTS; i++) {
        const outwards = normalized(pick(DIRECTIONS).map((x) => x + (Math.random() - 0.5) * 0.2));
        const far = scaled(outwards, object.radius * 2);
        const t = hit(object, far, scaled(outwards, -1));
        if (t === null) continue;
        const height = Math.max(object.radius * 10 ** (-0.8 - Math.random() * 2.4), CLOSEST * 3);
        const eye = moved(object, far, scaled(outwards, height - t), height * 0.4);
        if (!wayOut(object, eye, object.radius * 1.5)) continue;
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
