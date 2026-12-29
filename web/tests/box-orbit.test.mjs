import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMandelbox } from '../static/mandelbox.js';
import { hit } from '../static/surface.js';
import { DIRECTIONS, add, length, scaled, subtract } from '../static/vector.js';

const STEP_SIZE = 24;
const HALF_WIDTH = 0.72;

// An iteration as the formula is usually written
function iterate(z, scale, constant) {
    const folded = z.map((x) => (x > 1 ? 2 - x : x < -1 ? -2 - x : x));
    const r = length(folded);
    const factor = r < 0.5 ? 4 : r < 1 ? 1 / r ** 2 : 1;
    return add(constant, folded, scale * factor);
}

for (const scale of [2, 3, 1.4, -1.5, -2]) {
    test(`points near the eye follow its orbit, scale ${scale}`, () => {
        const mandelbox = Object.assign(createMandelbox(), { parameter: scale });
        const unit = (scale > 0 ? (2 * (scale + 1)) / (scale - 1) : 2) / HALF_WIDTH;
        let checked = 0;
        for (const outwards of DIRECTIONS) {
            const far = scaled(outwards, 1.5);
            const t = hit(mandelbox, far, scaled(outwards, -1), 1e-9);
            const eye = t !== null && scaled(outwards, 1.5 - t + 2e-7);
            if (!eye || !(mandelbox.distance(eye) > 0)) continue;
            const { eye_steps: steps, eye_step_count: count } = mandelbox.closeUpUniforms({ eye, size: 1e-6 });
            assert.ok(count > 3 && count < 128);
            for (const offset of [[2e-9, 0, 3e-9], [3e-7, 0, 0], [0, -2e-6, 1e-6], [1e-5, 1e-5, -1e-5]]) {
                let ofEye = scaled(eye, unit);
                let point = scaled(add(eye, offset), unit);
                for (let i = 0; i < count; i++) {
                    const step = steps.subarray(i * STEP_SIZE, (i + 1) * STEP_SIZE);
                    assert.ok(length(subtract(ofEye, step)) < 1e-5);
                    if (length(offset) > step[3]) break;
                    const got = [8, 12, 16].map((at) => (
                        step[at] * offset[0] + step[at + 1] * offset[1] + step[at + 2] * offset[2]
                    ));
                    // Off by about a thousandth of the distance from the eye at most
                    const error = length(subtract(got, subtract(point, ofEye)));
                    assert.ok(error < 2e-3 * length(offset) * unit * step[7], `iteration ${i}`);
                    checked++;
                    ofEye = iterate(ofEye, scale, scaled(eye, unit));
                    point = iterate(point, scale, scaled(add(eye, offset), unit));
                }
            }
        }
        assert.ok(checked > 1000, `${checked} iterations`);
    });
}
