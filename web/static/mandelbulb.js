import { add, length } from './vector.js';

const BAILOUT = 2;
const MAX_ITERATIONS = 60;
// Beyond this growth, a point is closer to the surface than 64 bits can tell
const MAX_GROWTH = 1e15;

const SHAPES = {
    Mandelbulb: { parameter: 8 },
    'Power 3': { parameter: 3 },
    'Power 5': { parameter: 5 },
    'Power 12': { parameter: 12 },
    'Open shell': { parameter: 8, julia: [0, 0.55, 0.75] },
    'Broken shell': { parameter: 8, julia: [-0.6, 0.2, 0.6] },
    'Smooth shell': { parameter: 8, julia: [0.35, 0.35, -0.35] },
};

// Eye, direction of view and up, on the Mandelbulb of power 8
const PLACES = {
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

// Angles times 8, by squaring complex numbers three times
function raisedTo8([x, y, z]) {
    const rho = Math.hypot(x, y) || Number.MIN_VALUE;
    let [a, b, c, d] = [z, rho, x / rho, y / rho];
    for (let i = 0; i < 3; i++) {
        [a, b] = [a * a - b * b, 2 * a * b];
        [c, d] = [c * c - d * d, 2 * c * d];
    }
    return [b * c, b * d, a];
}

function raised([x, y, z], power) {
    if (power === 8) return raisedTo8([x, y, z]);
    const rho = Math.hypot(x, y);
    const theta = Math.atan2(rho, z) * power;
    const phi = Math.atan2(y, x) * power;
    const r = Math.hypot(rho, z) ** power;
    return [r * Math.sin(theta) * Math.cos(phi), r * Math.sin(theta) * Math.sin(phi), r * Math.cos(theta)];
}

/** The Mandelbulb and its Julia shapes, see objects.js. */
export function createMandelbulb() {
    return {
        name: 'Mandelbulb',
        shader: 'mandelbulb',
        shapes: SHAPES,
        places: PLACES,
        control: { name: 'Power', range: [1, 16], step: 0.05 },
        closest: 1e-4,
        start: [0.42, -0.4, -1],

        parameter: 8,
        julia: null,

        // Any point further out leaves for good in one step
        get radius() {
            const constant = this.julia ? length(this.julia) : null;
            const edge = constant === null ? 2 ** (1 / (this.parameter - 1)) : (BAILOUT + constant) ** (1 / this.parameter);
            return Math.min(BAILOUT, 1.03 * edge);
        },

        distance(point) {
            const { parameter: power } = this;
            const constant = this.julia ?? point;
            let z = point;
            let growth = 1;
            for (let i = 0; i < MAX_ITERATIONS && growth < MAX_GROWTH; i++) {
                const r = length(z);
                if (r > BAILOUT) return (0.5 * Math.log(r) * r) / growth;
                growth = power * r ** (power - 1) * growth + 1;
                z = add(raised(z, power), constant);
            }
            return 0;
        },
    };
}
