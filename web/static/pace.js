import { clamp } from './vector.js';

const SMOOTH_MS = 1000 / 60;
// Only frames this much slower than a smooth one count as slow, as their timing varies a bit
const SLOW = 1.35;
const SMALLEST = 0.25;
const SHRINK = 0.85;
const GROW = 1.12;
const PATIENCE = 20;
const MOST_PATIENCE = 640;

/**
 * Finds how large the view can be drawn while it moves without getting jerky, as a share of its
 * full width and height, from the time between frames.
 */
export function createPace() {
    let share = 0.6;
    let average = SMOOTH_MS;
    let smoothFrames = 0;
    let patience = PATIENCE;
    let hasGrown = false;

    return {
        get share() {
            return share;
        },

        /** Takes in that a frame came `milliseconds` after the one before it. */
        frame(milliseconds) {
            // Switching tabs and the like says nothing about the drawing
            if (milliseconds > 1000) return;
            average += (milliseconds - average) * 0.3;
            if (average > SMOOTH_MS * SLOW) {
                // Growing was a mistake, so wait longer before the next try
                if (hasGrown) patience = Math.min(patience * 2, MOST_PATIENCE);
                hasGrown = false;
                smoothFrames = 0;
                // Work grows with the square of the share. Very slow frames need more than one step.
                share = clamp(share * Math.max(0.5, Math.min(SHRINK, Math.sqrt(SMOOTH_MS / average))), SMALLEST, 1);
                average = SMOOTH_MS;
            } else if (++smoothFrames >= patience && share < 1) {
                smoothFrames = 0;
                hasGrown = true;
                share = Math.min(1, share * GROW);
            }
        },
    };
}
