import { clamp } from './vector.js';

const SMOOTH_MS = 1000 / 60;
// Only frames this much slower than the goal count as slow, as their timing varies a bit
const SLOW = 1.35;
const SMALLEST = 0.25;
const SHRINK = 0.85;
const GROW = 1.12;
const PATIENCE = 20;
const MOST_PATIENCE = 640;
// Frames until the average has settled
const SETTLE = 8;
// Twice the pixels of the smallest size. Frames that take as long at both aren't held up by drawing.
const PROBE = SMALLEST * Math.SQRT2;
const UNCHANGED = 0.8;
const TRY = 3;
// Browsers that limit the frame rate, to save power for example, don't go below about 24 per second
const LONGEST_LIMIT_MS = 45;

/**
 * Finds how large the view can be drawn while it moves without getting jerky, as a share of its
 * full width and height, from the time between frames.
 */
export function createPace() {
    let share = 0.6;
    let goal = SMOOTH_MS;
    let average = goal;
    let smoothFrames = 0;
    let patience = PATIENCE;
    let hasGrown = false;
    // The size and time of the frame that was the first one of these slow ones
    let before = null;
    let framesAtSmallest = 0;
    let probePatience = PATIENCE;
    let framesToTry = 0;
    let tried = 0;

    // Slow frames at the smallest size: either the device is that slow or the browser limits the rate
    function checkLimit() {
        if (++framesAtSmallest < SETTLE || average > LONGEST_LIMIT_MS) return;
        if (before?.share >= PROBE && average > before.milliseconds * UNCHANGED) {
            goal = average;
            share = before.share;
            patience = probePatience = PATIENCE;
            before = null;
            framesAtSmallest = 0;
        } else if (framesAtSmallest >= probePatience) {
            probePatience = Math.min(probePatience * 2, MOST_PATIENCE);
            share = PROBE;
            average = goal;
            before = null;
            framesAtSmallest = 0;
        }
    }

    return {
        get share() {
            return framesToTry ? Math.max(share * Math.SQRT1_2, SMALLEST) : share;
        },

        /** A new movement starts, a good moment to try whether the browser's limit is still there. */
        start() {
            framesToTry = goal > SMOOTH_MS * SLOW ? TRY : 0;
            tried = 0;
        },

        /** Takes in that a frame came `milliseconds` after the one before it. */
        frame(milliseconds) {
            // Switching tabs and the like says nothing about the drawing
            if (milliseconds > 1000) return;
            if (framesToTry) {
                tried = Math.max(tried, milliseconds);
                if (--framesToTry === 0 && tried < goal * UNCHANGED) average = goal = Math.max(tried, SMOOTH_MS);
                return;
            }
            average += (milliseconds - average) * 0.3;
            goal = clamp(average * 1.1, SMOOTH_MS, goal);
            if (average > goal * SLOW) {
                // Growing was a mistake, so wait longer before the next try
                if (hasGrown) patience = Math.min(patience * 2, MOST_PATIENCE);
                hasGrown = false;
                smoothFrames = 0;
                if (share === SMALLEST) {
                    checkLimit();
                    return;
                }
                before ??= { share, milliseconds };
                // Work grows with the square of the share. Very slow frames need more than one step.
                share = clamp(share * Math.max(0.5, Math.min(SHRINK, Math.sqrt(goal / average))), SMALLEST, 1);
                average = goal;
                framesAtSmallest = 0;
            } else if (++smoothFrames >= patience) {
                smoothFrames = 0;
                before = null;
                hasGrown = share < 1;
                share = Math.min(1, share * GROW);
            }
        },
    };
}

// While refining, a frame may take a bit longer than when moving
const REFINE_MS = 20;

/**
 * Finds how many pixels to refine per frame, from `smallest` to `largest`, starting with `first`,
 * so that the page keeps responding.
 */
export function createBudget(first, smallest, largest) {
    let pixels = clamp(first, smallest, largest);
    let goal = REFINE_MS;
    let slowFrames = 0;

    return {
        get pixels() {
            return pixels;
        },

        /** Takes in that a frame came `milliseconds` after the one before it. */
        frame(milliseconds) {
            if (milliseconds > goal * 1.5) {
                // Frames that stay slow however little is drawn are the browser's limit
                if (pixels === smallest && ++slowFrames >= 3) goal = Math.min(milliseconds, LONGEST_LIMIT_MS);
                pixels = Math.max(pixels * 0.6, smallest);
            } else {
                slowFrames = 0;
                if (milliseconds < goal * 1.1) pixels = Math.min(pixels * 1.3, largest);
            }
        },
    };
}
