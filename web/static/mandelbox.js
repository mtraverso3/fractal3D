import { boxOrbit } from './box-orbit.js';
import { length, scaled } from './vector.js';

// These have to be the same in the shader, which explains them
const HALF_WIDTH = 0.72;
const ESCAPED = 2;

const MAX_ITERATIONS = 120;
// Beyond this growth, a point is closer to the surface than 64 bits can tell
const MAX_GROWTH = 1e15;

const SHAPES = {
    Mandelbox: { parameter: 2 },
    'Scale 3': { parameter: 3 },
    'Scale −1.5': { parameter: -1.5 },
    'Scale −2': { parameter: -2 },
};

// Eye, direction of view and up, and the scale where it isn't 2
const PLACES = {
    Rotunda: [
        [-0.5651982, -0.6455746, -0.2915966],
        [-0.981089, -0.052924, 0.186183],
        [0.051656, -0.998597, -0.01166],
    ],
    'Great hall': [
        [0.2776088, -0.6685437, -0.0545495],
        [0.951398, 0.005753, -0.307909],
        [-0.047901, 0.990421, -0.129503],
    ],
    Arcade: [
        [0.117833, 0.172399, -0.336671],
        [-0.452205, -0.481698, 0.750651],
        [-0.292674, 0.875157, 0.385282],
        { parameter: 3 },
    ],
    Courtyard: [
        [0.165026, 0.075281, -0.146117],
        [-0.728807, -0.637263, 0.250472],
        [0.642062, -0.763134, -0.073371],
        { parameter: 3 },
    ],
    Viaduct: [
        [-0.564568, -0.408588, 0.062588],
        [-0.449009, 0.126759, 0.88449],
        [-0.207898, -0.97754, 0.034556],
        { parameter: 2.5 },
    ],
    Craters: [
        [-0.070755, 0.735431, -0.563697],
        [0.934283, -0.34488, 0.090402],
        [0.355719, 0.918799, -0.171092],
        { parameter: -1.5 },
    ],
};

const clampToFold = (x) => {
    if (x > 1) return 2 - x;
    return x < -1 ? -2 - x : x;
};

// How many times larger the box is before it is resized
const unitOf = (scale) => (scale > 0 ? (2 * (scale + 1)) / (scale - 1) : 2) / HALF_WIDTH;

/** The Mandelbox, see objects.js. Scales between -1 and 1 make no box. */
export function createMandelbox() {
    return {
        name: 'Mandelbox',
        shader: 'mandelbox',
        shapes: SHAPES,
        places: PLACES,
        control: { name: 'Scale', rangeAt: (scale) => (scale < 0 ? [-3, -1.3] : [1.3, 3]), step: 0.01 },
        // Near a scale of 1, each one adds little detail
        iterations: 120,
        closest: 2e-11,
        isHollow: true,
        start: [0.55, -0.4, -1],
        radius: Math.sqrt(3) * HALF_WIDTH,

        parameter: 2,
        julia: null,

        distance(point) {
            const { parameter: scale } = this;
            const unit = unitOf(scale);
            const constant = scaled(point, unit);
            const center = scaled(constant, 1 / (scale + 1));
            const halfWidth = (2 * Math.abs(scale)) / (Math.abs(scale) - 1);
            const drift = 1 / Math.abs(scale + 1);
            let z = constant;
            let growth = 1;
            for (let i = 0; i < MAX_ITERATIONS && growth < MAX_GROWTH; i++) {
                const gap = z.map((x, axis) => Math.abs(x - center[axis]) - halfWidth);
                if (Math.max(...gap) > ESCAPED) {
                    return length(gap.map((x) => Math.max(x, 0))) / ((growth + drift) * unit);
                }
                const folded = z.map(clampToFold);
                const factor = scale / Math.min(Math.max(folded[0] ** 2 + folded[1] ** 2 + folded[2] ** 2, 0.25), 1);
                z = folded.map((x, axis) => x * factor + constant[axis]);
                growth = growth * Math.abs(factor) + 1;
            }
            return 0;
        },

        measure(point) {
            const distance = this.distance(point);
            // Like `reach` in the shader
            return { distance, room: this.parameter < 0 ? 0.9 * distance : distance };
        },

        closeUp: {
            shader: 'mandelbox-close-up',
            below: 1e-4,
        },
        closeUpUniforms({ eye, size }) {
            const { parameter: scale } = this;
            return boxOrbit(eye, { scale, unit: unitOf(scale), viewSize: size });
        },
    };
}
