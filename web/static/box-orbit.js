// The orbit of the eye around the Mandelbox in 64 bits, for the shader to follow close to the surface
import { add, dot, length, scaled } from './vector.js';

const ESCAPED = 2;
// Like in the shader: how many iterations it has room for, and how many numbers each takes
const MAX_STEPS = 128;
const STEP_SIZE = 24;
// Beyond this growth, 64 bits can't tell points apart either
const MAX_GROWTH = 1e16;
// How far off the matrix of an iteration may put a point, as a share of its distance from the eye
const TOLERANCE = 1e-3;
// How far the matrix may take a point from the eye's orbit, so that they still share their colors
const NEARBY = 2e-3;

/**
 * Follows `eye` until it leaves for good. `unit` is how many times larger the box is before it is
 * resized, and `viewSize` what the shader uses for colors.
 */
export function boxOrbit(eye, { scale, unit, viewSize }) {
    const steps = new Float32Array(MAX_STEPS * STEP_SIZE);
    const constant = scaled(eye, unit);
    // Like in the shader: orbits that leave this box don't come back
    const center = scaled(constant, 1 / (scale + 1));
    const farthest = (2 * Math.abs(scale)) / (Math.abs(scale) - 1) + ESCAPED;
    let position = constant;
    // The matrix from an offset to where it is now, by rows
    let rows = [[unit, 0, 0], [0, unit, 0], [0, 0, unit]];
    let growth = 1;
    let trap = 1e20;
    let fine = 1e20;
    // Points up to `reach` from the eye are off by less than `bend` times their distance squared
    let bend = 0;
    let reach = 1e20;
    let count = 0;
    while (count < MAX_STEPS) {
        const sizes = rows.map(length);
        const size = length(sizes);
        reach = Math.min(reach, NEARBY / size);
        const isFlipped = position.map((x) => Math.abs(x) > 1);
        const folded = position.map((x, axis) => (isFlipped[axis] ? Math.sign(x) * 2 - x : x));
        const square = dot(folded, folded);
        const gaps = position.map((x) => 1 - Math.abs(x));
        steps.set([
            ...position, reach,
            ...gaps, growth,
            ...rows[0], trap,
            ...rows[1], fine,
            ...rows[2], 0,
            square - 0.25, square - 1, 0, 0,
        ], count * STEP_SIZE);
        count++;
        if (position.some((x, axis) => Math.abs(x - center[axis]) > farthest) || growth > MAX_GROWTH) break;

        const r = Math.sqrt(square);
        trap = Math.min(trap, r);
        fine = Math.min(fine, r + 0.1 * Math.max(0, -Math.log(growth * viewSize)));

        // Up to where the folds are the same as for the eye
        gaps.forEach((gap, axis) => { reach = Math.min(reach, Math.abs(gap) / sizes[axis]); });
        for (const edge of [0.5, 1]) reach = Math.min(reach, Math.abs(r - edge) / size);

        rows = rows.map((row, axis) => (isFlipped[axis] ? scaled(row, -1) : row));
        const factor = scale / Math.min(Math.max(square, 0.25), 1);
        bend *= Math.abs(factor);
        if (square > 0.25 && square < 1) {
            // Between the spheres, space is turned inside out
            const along = [0, 1, 2].map((i) => folded.reduce((sum, x, axis) => sum + x * rows[axis][i], 0));
            rows = rows.map((row, axis) => add(row, along, (-2 * folded[axis]) / square));
            bend += (2 * Math.abs(scale) * size ** 2) / r ** 3;
        }
        rows = rows.map((row, axis) => {
            const next = scaled(row, factor);
            next[axis] += unit;
            return next;
        });
        growth = growth * Math.abs(factor) + 1;
        if (bend > 0) reach = Math.min(reach, (TOLERANCE * growth * unit) / bend);
        position = folded.map((x, axis) => x * factor + constant[axis]);
    }
    return { eye_steps: steps, eye_step_count: count };
}
