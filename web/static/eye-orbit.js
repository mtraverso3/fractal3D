// The orbit of the eye in 64 bits, for the shader to follow close to the surface
import { add, dot, length, scaled } from './vector.js';

const BAILOUT = 2;
// Like in the shader: how many iterations it has room for, and how many numbers each takes
const MAX_STEPS = 64;
const STEP_SIZE = 44;
// Past this the shader never needs more iterations, and 32 bits would soon run out
const MAX_GROWTH = 1e16;
// The formula for an iteration has terms up to the square of the offset. The largest that squared
// ones may get, as a share of the offset, so that the ones left out are too small to matter.
const MAX_BEND = 0.005;
// How far from the eye points may be on their way, as a share of the distance to the z axis
const MAX_TURN = 0.05;
// The coordinates multiplied in each squared term
const PAIRS = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]];

// The derivative of an iteration at `z`, as a function from one offset to the next, along with how
// much more it stretches around the z axis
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
        around,
    };
}

// How the derivative at `z` changes with an offset from there, also as a function of an offset
function secondDerivative(z, offset, power) {
    const step = (1e-4 * Math.max(Math.hypot(z[0], z[1]), 1e-30)) / (length(offset) || 1);
    const [before, after] = [-step, step].map((by) => derivative(add(z, offset, by), power));
    return (other) => scaled(add(after.apply(other), before.apply(other), -1), 0.5 / step);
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
    let squares = PAIRS.map(() => [0, 0, 0]);
    // How far from the eye the terms describe points well enough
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
            ...squares.flatMap((square) => [...square, 0]),
        ], count * STEP_SIZE);
        count++;
        const r = length(position);
        if (r > BAILOUT || growth > MAX_GROWTH) break;

        trap = Math.min(trap, r);
        fine = Math.min(fine, r + 0.1 * Math.max(0, -Math.log(growth * viewSize)));
        const { apply, around } = derivative(position, power);
        const size = Math.hypot(...columns.map(length));
        const changes = columns.map((column) => secondDerivative(position, column, power));
        squares = squares.map((square, i) => {
            const [a, b] = PAIRS[i];
            return add(apply(square), changes[a](columns[b]), a === b ? 0.5 : 1);
        });
        const bend = Math.hypot(...squares.map(length));
        reach = Math.min(reach, (MAX_TURN * Math.max(Math.hypot(x, y), 1e-30)) / size);
        // Only whole powers go around the axis without a seam
        if (power % 1 !== 0 && x < 0) reach = Math.min(reach, (0.5 * Math.abs(y)) / size);
        columns = columns.map((column, i) => {
            const next = apply(column);
            if (!julia) next[i] += 1;
            return next;
        });
        growth = power * r ** (power - 1) * growth + 1;
        stretch = Math.min(stretch * (2 + around ** 2) / 3, 1e30);
        reach = Math.min(reach, (MAX_BEND * growth) / bend);
        position = add(raised(position), julia ?? eye);
    }
    return { eye_steps: steps, eye_step_count: count };
}
