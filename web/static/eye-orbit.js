// The orbit of the eye in 64 bits, for the shader to follow close to the surface
import { add, dot, length } from './vector.js';

const BAILOUT = 2;
// Like in the shader: how many iterations it has room for, and how many numbers each takes
const MAX_STEPS = 64;
const STEP_SIZE = 20;
// How far off the matrix of an iteration may put a point, as a share of its distance from the eye
const TOLERANCE = 1e-3;

// The derivative of an iteration at `z`, as a function from one offset to the next, along with how
// much it stretches at most and how quickly that changes
function derivative([x, y, z], power) {
    const rho = Math.max(Math.hypot(x, y), 1e-300);
    const r = Math.hypot(rho, z);
    const theta = Math.atan2(rho, z);
    const phi = Math.atan2(y, x);
    const frame = (a, b) => {
        const [sinA, cosA, sinB, cosB] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b)];
        return [
            [sinA * cosB, sinA * sinB, cosA],
            [cosA * cosB, cosA * sinB, -sinA],
            [-sinB, cosB, 0],
        ];
    };
    // It turns these directions without bending them, and stretches the last one, which goes
    // around the axis, differently
    const from = frame(theta, phi);
    const to = frame(theta * power, phi * power);
    const growth = power * r ** (power - 1);
    const around = (Math.sin(theta * power) * r) / rho;
    const stretches = [growth, growth, growth * around];
    return {
        apply: (offset) => from.reduce(
            (sum, axis, i) => add(sum, to[i], stretches[i] * dot(axis, offset)),
            [0, 0, 0],
        ),
        most: growth * Math.max(1, Math.abs(around)),
        change: growth * (Math.abs(power - 1) / r + (2 * power + power * Math.abs(around)) / rho),
        around,
    };
}

/**
 * Follows `eye` until it leaves for good. `raised` is the iteration without adding the constant,
 * `julia` the constant of a Julia shape or null, and `viewSize` what the shader uses for colors.
 */
export function eyeOrbit(eye, { power, julia, raised, viewSize }) {
    const steps = new Float32Array(MAX_STEPS * STEP_SIZE);
    let position = eye;
    let columns = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    let growth = 1;
    let stretch = 1;
    let trap = 1e20;
    let fine = 1e20;
    // Points up to `reach` from the eye are off by less than `bend` times their distance squared
    let bend = 0;
    let reach = 1e20;
    let count = 0;
    while (count < MAX_STEPS) {
        const [x, y, z] = position;
        steps.set([
            x, y, z, Math.max(Math.hypot(x, y), 1e-30),
            ...columns[0], growth,
            ...columns[1], stretch,
            ...columns[2], trap,
            fine, reach, 0, 0,
        ], count * STEP_SIZE);
        count++;
        const r = length(position);
        if (r > BAILOUT || growth > 1e30) break;

        trap = Math.min(trap, r);
        fine = Math.min(fine, r + 0.1 * Math.max(0, -Math.log(growth * viewSize)));
        const { apply, most, change, around } = derivative(position, power);
        const size = Math.hypot(...columns.map(length));
        bend = most * bend + 0.5 * change * size ** 2;
        // Only whole powers go around the axis without a seam
        if (power % 1 !== 0 && x < 0) reach = Math.min(reach, (0.5 * Math.abs(y)) / size);
        columns = columns.map((column, i) => {
            const next = apply(column);
            if (!julia) next[i] += 1;
            return next;
        });
        growth = power * r ** (power - 1) * growth + 1;
        stretch = Math.min(stretch * (2 + around ** 2) / 3, 1e30);
        reach = Math.min(reach, (TOLERANCE * growth) / bend);
        position = add(raised(position), julia ?? eye);
    }
    return { eye_steps: steps, eye_step_count: count };
}
