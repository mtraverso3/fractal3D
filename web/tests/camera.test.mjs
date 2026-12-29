// Run with `node --test web/tests/*.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCamera } from '../static/camera.js';
import { OBJECTS } from '../static/objects.js';
import { findPlace, placeFrom } from '../static/places.js';
import { angleBetween } from '../static/surface.js';
import { length, normalized, scaled, subtract } from '../static/vector.js';

const FRAME = 1 / 60;

// The same numbers on every run
let seed = 7;
const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
};
Math.random = random;

function setup(object, shape = Object.keys(object.shapes)[0]) {
    Object.assign(object, { julia: null }, object.shapes[shape]);
    const camera = createCamera(object);
    const run = (frames, check = () => {}) => {
        for (let i = 0; i < frames && camera.step(FRAME); i++) {
            assert.ok(object.distance(camera.place.eye) > 0, 'the camera is inside');
            check();
        }
    };
    return { object, camera, run };
}

for (const object of OBJECTS) {
    test(`${object.name}: flights arrive without passing through the surface or turning suddenly`, () => {
        const { camera, run } = setup(object);
        const onFirstShape = Object.values(object.places).filter(([, , , shape]) => !shape);
        const places = [...onFirstShape.map(placeFrom), findPlace(object), camera.startPlace(1)];
        for (const place of places) {
            camera.flyTo(place);
            let { forward } = camera.place;
            run(1000, () => {
                assert.ok(angleBetween(forward, camera.place.forward) < 0.15);
                ({ forward } = camera.place);
            });
            assert.deepEqual(camera.place.eye, place.eye);
        }
    });

    for (const shape of Object.keys(object.shapes)) {
        test(`${object.name}, ${shape}: zooming in stays outside, and zooming out gets away again`, () => {
            const { camera, run } = setup(object, shape);
            for (let i = 0; i < 8; i++) {
                camera.flyTo(camera.startPlace(1.5), { instantly: true });
                camera.zoom(0.4, camera.ray(random() - 0.5, random() - 0.5));
                for (let k = 0; k < 30; k++) {
                    camera.zoom(0.4);
                    run(8);
                }
                run(200);
                for (let k = 0; k < 40; k++) {
                    camera.zoom(-0.4);
                    run(8);
                }
                run(200);
                assert.ok(length(camera.place.eye) > object.radius * 3.9);
            }
        });
    }

    test(`${object.name}: zooming goes on until the closest distance, and back out`, () => {
        const { camera, run } = setup(object);
        const depths = [];
        for (let i = 0; i < 16; i++) {
            camera.flyTo(camera.startPlace(1.5), { instantly: true });
            camera.zoom(0.4, camera.ray(random() - 0.5, random() - 0.5));
            for (let k = 0; k < 90; k++) {
                camera.zoom(0.4);
                run(8);
            }
            depths.push(object.distance(camera.place.eye));
            for (let k = 0; k < 100; k++) {
                camera.zoom(-0.4);
                run(8);
            }
            run(200);
            assert.ok(length(camera.place.eye) > object.radius * 3.9);
        }
        // The estimate can be longer than the way that is left
        const arrived = depths.filter((depth) => depth < object.closest * 100);
        assert.ok(arrived.length >= 13, `stopped at ${depths}`);
    });

    test(`${object.name}: dragging near the surface follows it`, () => {
        const { camera } = setup(object);
        const [first] = Object.values(object.shapes);
        for (const [name, place] of Object.entries(object.places)) {
            Object.assign(object, place[3] ?? first);
            camera.flyTo(placeFrom(place), { instantly: true });
            const { eye } = camera.place;
            const height = object.distance(eye);
            camera.hold();
            for (let i = 0; i < 40; i++) camera.drag(0.03, 0.01, camera.hit(camera.ray(0, -0.4)) ?? Infinity);
            const now = object.distance(camera.place.eye);
            assert.ok(now > height * 0.5 && now < height * 6, `${name}: ${now / height} times as high`);
            assert.ok(length(subtract(camera.place.eye, eye)) > height);
        }
    });

    test(`${object.name}: a shape that grows over the camera moves it out`, () => {
        const { camera } = setup(object);
        for (const shape of Object.values(object.shapes)) {
            Object.assign(object, { julia: null }, shape);
            for (let i = 0; i < 20; i++) {
                const inside = scaled(normalized([random() - 0.5, random() - 0.5, random() - 0.5]), random());
                camera.flyTo({ ...camera.startPlace(1), eye: inside }, { instantly: true });
                camera.objectChanged();
                assert.ok(object.distance(camera.place.eye) > 0);
            }
        }
    });

    test(`${object.name}: turning keeps the whole shape in view all the way through a sweep`, () => {
        const { camera, run } = setup(object);
        camera.flyTo(camera.startPlace(1), { instantly: true });
        const far = length(camera.place.eye);
        camera.startTurning();
        const [low, high] = object.control.rangeAt(object.parameter);
        for (const share of [0.8, 1, 0.6, 0.4, 0.2, 0.1, 0]) {
            object.parameter = low * (high / low) ** share;
            camera.objectChanged();
            run(3000);
            assert.ok(camera.isTurning && camera.isFarAway, `too close at ${object.parameter}`);
            assert.ok(Math.abs(length(camera.place.eye) - far) < 1e-6, `drifts at ${object.parameter}`);
        }
    });

    test(`${object.name}: turning close to the surface does not drift away`, () => {
        const { camera, run } = setup(object);
        camera.flyTo(placeFrom(Object.values(object.places)[0]), { instantly: true });
        camera.startTurning();
        run(6000);
        assert.ok(length(camera.place.eye) < object.radius * 1.1);
    });
}
