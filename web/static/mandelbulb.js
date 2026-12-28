import { add, length } from './vector.js';

const BAILOUT = 2;
// Uniforms of the shader that the menu has no control for
const SHADER_DEFAULTS = {
    ray_steps: 220,
    mandel_iters: 10,
    max_dist: 20,
    detail: 1,
    step_factor: 1,
    palette_id: 0,
    light_pos_x: 8,
    light_pos_y: 10,
    fog_density: 0.05,
    supersampling: 0,
};
const MAX_ITERATIONS = 60;
// Beyond this growth, a point is closer to the surface than 64 bits can tell
const MAX_GROWTH = 1e15;

export const SHAPES = {
    Mandelbulb: { power: 8 },
    'Power 3': { power: 3 },
    'Power 5': { power: 5 },
    'Power 12': { power: 12 },
    'Open shell': { power: 8, julia: [0, 0.55, 0.75] },
    'Broken shell': { power: 8, julia: [-0.6, 0.2, 0.6] },
    'Smooth shell': { power: 8, julia: [0.35, 0.35, -0.35] },
};

export const POWER_RANGE = [2, 16];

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

/** The Mandelbulb and its Julia shapes, as what the camera flies around. */
export function createMandelbulb() {
    return {
        // Name of the file in assets/shaders
        shader: 'mandelbulb',
        power: 8,
        // The constant of a Julia shape, or null
        julia: null,

        // Radius of a sphere around all of it: any point further out leaves for good in one step
        get radius() {
            const constant = this.julia ? length(this.julia) : null;
            const edge = constant === null ? 2 ** (1 / (this.power - 1)) : (BAILOUT + constant) ** (1 / this.power);
            return Math.min(BAILOUT, 1.03 * edge);
        },

        /** Direction from the center to where the camera starts. */
        start: [0.42, -0.4, -1],

        /** Estimated distance from `point` to the surface, or 0 inside. */
        distance(point) {
            const { power } = this;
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

        /** What the shader needs to draw it with the menu's `settings`. */
        uniforms({ palette, ...settings }) {
            const [palette_a, palette_b, palette_c, palette_d] = palette;
            return {
                ...SHADER_DEFAULTS,
                ...settings,
                palette_a,
                palette_b,
                palette_c,
                palette_d,
                julia: settings.julia ? [...settings.julia, 1] : [0, 0, 0, 0],
            };
        },
    };
}
