import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEye, readLink, readRows, writeEye, writeLink } from '../static/link.js';
import { OBJECTS } from '../static/objects.js';
import { placeFrom } from '../static/places.js';
import { angleBetween } from '../static/surface.js';
import { length, subtract } from '../static/vector.js';

const viewOf = (name, more = {}) => {
    const [object] = OBJECTS;
    const place = placeFrom(object.places[name]);
    return { settings: { power: object.parameter, julia: object.julia }, place, distance: object.distance(place.eye), aspect: 1.6, colors: {}, ...more };
};

test('links lead back to the same view', () => {
    for (const name of Object.keys(OBJECTS[0].places)) {
        const view = viewOf(name);
        const { kind, settings, place } = readLink(writeLink(view));
        assert.equal(kind, 'mandelbulb');
        assert.deepEqual(settings, { power: 8, julia: null });
        assert.ok(length(subtract(place.eye, view.place.eye)) < view.distance * 1e-3);
        assert.ok(angleBetween(place.forward, view.place.forward) < 1e-5);
        assert.ok(angleBetween(place.up, view.place.up) < 1e-5);
    }
});

test('links to another object name it, with its own setting', () => {
    const box = OBJECTS.find(({ shader }) => shader === 'mandelbox');
    const link = writeLink({ ...viewOf('Canyon'), kind: box.shader, settings: { scale: -1.5, julia: null } });
    const { kind, settings } = readLink(link);
    assert.equal(kind, 'mandelbox');
    assert.deepEqual(settings, { scale: -1.5 });
});

test('positions keep enough digits at any depth', () => {
    const eye = [0.123456789012345, -1.0987654321, 1e-9];
    for (const distance of [1, 1e-4, 1e-11]) {
        const back = readEye(writeEye(eye, distance));
        assert.ok(length(subtract(back, eye)) <= distance * 1e-3);
    }
    assert.ok(readEye(writeEye(eye, 0)).every((x, i) => x === eye[i]));
    assert.equal(writeEye([1e-9, 0, 1], 1e-8), '0.000000001_0_1');
});

test('shapes and colors are part of links', () => {
    const settings = { power: 5.5, julia: [-0.6, 0.2, 0.6] };
    const custom = [[1, 0.5, 0.25], [0, 0.1, 0.2]];
    const link = readLink(writeLink(viewOf('Canyon', { settings, colors: { custom, density: 2 } })));
    assert.deepEqual(link.settings, settings);
    assert.equal(link.colors.density, '2');
    assert.deepEqual(readRows(link.colors.custom, 2), custom);
});

test('what is not a link to a view is refused', () => {
    const good = writeLink(viewOf('Canyon'));
    assert.ok(readLink(good));
    for (const bad of [
        '', '#', '#help', '#eye=1_2_3', good.replace('eye=', 'eye=x'), `${good}&shape=toString`,
        good.replace(/look=[^&]*/, 'look=0_0_0'), good.replace(/up=[^&]*/, 'up=1_2'),
    ]) assert.equal(readLink(bad), null, bad);
});
