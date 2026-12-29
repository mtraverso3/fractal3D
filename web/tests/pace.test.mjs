import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBudget, createPace } from '../static/pace.js';

// Frames of a device that takes `fullMs` for a full size one, shown at up to `rate` per second
function run(fullMs, frames, rate = 60, pace = createPace()) {
    const interval = 1000 / rate;
    const times = [];
    for (let i = 0; i < frames; i++) {
        const work = fullMs * pace.share ** 2;
        const shown = Math.max(1, Math.ceil(work / interval)) * interval;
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
    const { share } = pace;
    for (let i = 0; i < 5; i++) pace.frame(60000);
    assert.equal(pace.share, share);
});

test('hiccups do not make the view small', () => {
    const pace = createPace();
    run(8, 200, 60, pace);
    for (let i = 0; i < 40; i++) {
        pace.frame(100);
        pace.frame(50);
        run(8, 60, 60, pace);
        assert.equal(pace.share, 1);
    }
});

test('a device that could show few frames at a good size does not go far below it', () => {
    const { share } = run(110, 1200);
    assert.equal(share, 0.5);
});

test('a browser that shows 30 frames per second does not make the view small', () => {
    assert.equal(run(8, 300, 30).share, 1);
    assert.equal(run(30, 300, 30).share, 1);
});

test('a limit that comes and goes is noticed', () => {
    const pace = createPace();
    assert.equal(run(2000, 300, 60, pace).share, 0.25);
    assert.equal(run(8, 900, 30, pace).share, 1);
    // 60 Hz again: 30 ms frames are too slow now
    pace.start();
    const { share, slow } = run(30, 1200, 60, pace);
    assert.ok(share > 0.5 && share < 0.8, `share ${share}`);
    assert.ok(slow < 0.05, `${slow} of the frames are slow`);
});

test('a limit that stays is remembered', () => {
    const pace = createPace();
    run(8, 300, 30, pace);
    pace.start();
    run(8, 4, 30, pace);
    assert.equal(pace.share, 1);
});

test('a slow device behind a limit still draws smaller', () => {
    const { share, slow } = run(120, 1500, 30);
    assert.ok(share > 0.35 && share < 0.6, `share ${share}`);
    assert.ok(slow > 0.99);
});

// Pixels per frame of a device that refines `pixelsPerMs`
function refine(pixelsPerMs, rate, frames = 60) {
    const interval = 1000 / rate;
    const budget = createBudget(200_000, 16_384, 2_000_000);
    for (let i = 0; i < frames; i++) {
        budget.frame(Math.max(1, Math.ceil(budget.pixels / pixelsPerMs / interval)) * interval);
    }
    return budget.pixels;
}

test('refining uses what the device can do in a frame, also behind a limit', () => {
    assert.equal(refine(1_000_000, 60), 2_000_000);
    assert.equal(refine(1_000_000, 30), 2_000_000);
    assert.ok(refine(10_000, 60) <= 400_000);
    assert.ok(refine(10_000, 30) > 100_000);
    assert.ok(refine(100, 60) < 40_000);
});
