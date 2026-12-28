import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPace } from '../static/pace.js';

// Frames of a device that takes `fullMs` for a full size one, shown at 60 Hz
function run(fullMs, frames) {
    const pace = createPace();
    const times = [];
    for (let i = 0; i < frames; i++) {
        const work = fullMs * pace.share ** 2;
        const shown = Math.max(1, Math.ceil(work / (1000 / 60))) * (1000 / 60);
        times.push(shown);
        pace.frame(shown);
    }
    return { share: pace.share, slow: times.slice(60).filter((time) => time > 17).length / (frames - 60) };
}

test('a fast device moves at full size', () => {
    assert.equal(run(8, 300).share, 1);
});

test('a slower device settles on a size it can draw smoothly', () => {
    const { share, slow } = run(60, 1200);
    assert.ok(share > 0.35 && share < 0.65, `share ${share}`);
    assert.ok(slow < 0.05, `${slow} of the frames are slow`);
});

test('a very slow device stops at the smallest size', () => {
    assert.equal(run(2000, 300).share, 0.25);
});

test('a pause does not count', () => {
    const pace = createPace();
    pace.frame(60000);
    assert.equal(pace.share, 0.6);
});
