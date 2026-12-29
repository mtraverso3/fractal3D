import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OBJECTS } from '../static/objects.js';
import { hit } from '../static/surface.js';
import { DIRECTIONS, add, length, scaled, subtract } from '../static/vector.js';

const STEP_SIZE = 44;

// An iteration as the formula is usually written
function iterate([x, y, z], power, constant) {
    const r = Math.hypot(x, y, z) ** power;
    const theta = Math.atan2(Math.hypot(x, y), z) * power;
    const phi = Math.atan2(y, x) * power;
    return add([r * Math.sin(theta) * Math.cos(phi), r * Math.sin(theta) * Math.sin(phi), r * Math.cos(theta)], constant);
}

for (const [power, julia] of [[8, null], [3, null], [7.35, null], [8, [0, 0.55, 0.75]]]) {
    test(`points near the eye follow its orbit, power ${power}${julia ? ', Julia' : ''}`, () => {
        const mandelbulb = Object.assign(OBJECTS[0], { parameter: power, julia });
        // Above the surface where the first of some rays towards the middle meets it
        const [eye] = DIRECTIONS.map((outwards) => {
            const far = scaled(outwards, 1.5);
            const t = hit(mandelbulb, far, scaled(outwards, -1), 1e-9);
            return t !== null && scaled(outwards, 1.5 - t + 2e-7);
        }).filter((point) => point && mandelbulb.distance(point) > 0);
        const { eye_steps: steps, eye_step_count: count } = mandelbulb.closeUpUniforms({ eye, size: 1e-6 });
        assert.ok(count > 5);

        let checked = 0;
        for (const offset of [[2e-9, 0, 3e-9], [3e-7, 0, 0], [0, -2e-6, 1e-6], [1e-5, 1e-5, -1e-5]]) {
            let ofEye = eye;
            let point = add(eye, offset);
            for (let i = 0; i < count; i++) {
                const step = steps.subarray(i * STEP_SIZE, (i + 1) * STEP_SIZE);
                assert.ok(length(subtract(ofEye, step)) < 1e-6);
                if (length(offset) > step[17]) break;
                const [x, y, z] = [4, 8, 12].map((at) => step.subarray(at, at + 3));
                const expected = subtract(point, ofEye);
                let got = add(add(scaled(x, offset[0]), y, offset[1]), z, offset[2]);
                [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]].forEach(([a, b], k) => {
                    got = add(got, step.subarray(20 + 4 * k, 23 + 4 * k), offset[a] * offset[b]);
                });
                // Off by less than a few ten thousandths of the distance from the eye
                assert.ok(length(subtract(got, expected)) < 3e-4 * length(offset) * step[7]);
                checked++;
                ofEye = iterate(ofEye, power, julia ?? eye);
                point = iterate(point, power, julia ?? add(eye, offset));
            }
        }
        assert.ok(checked > 6, `${checked} iterations`);
    });
}
