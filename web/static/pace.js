import { clamp } from './vector.js';

const SMOOTH_MS = 1000 / 60;
// Smaller than this looks worse than fewer frames, which may then take longer
const COARSE = 0.5;
const COARSE_MS = 1000 / 30;
const SMALLEST = 0.25;
const SHRINK = 0.85;
const GROW = 1.12;
// Only frames this much slower than the goal count as slow, as their timing varies a bit
const SLOW = 1.35;
// The size changes if this many of the last frames are slow. One or two are hiccups, like when a
// shader is loaded or another program is busy, and have nothing to do with the size.
const RECENT = 8;
const SLOW_FRAMES = 3;
// Smooth frames before trying a larger size, more for sizes that turned out to be too large
const PATIENCE = 20;
const MOST_PATIENCE = 320;
// Browsers that limit the frame rate, to save power for example, don't go below about 24 per second
const LONGEST_LIMIT_MS = 45;
// To tell such a limit from drawing that takes too long, this many frames are drawn very small.
// Those that take almost as long anyway aren't held up by drawing.
const PROBE = 4;
const UNCHANGED = 0.8;
const PROBE_AGAIN = 600;

/**
 * Finds how large the view can be drawn while it moves without getting jerky, as a share of its
 * full width and height, from the time between frames.
 */
export function createPace() {
    let share = 0.7;
    let goal = SMOOTH_MS;
    let recent = [];
    let smoothFrames = 0;
    let patience = PATIENCE;
    // The size before the last one, if that was smaller, and the smallest that was too large
    let before = 0;
    let tooLarge = Infinity;
    // The times of the very small frames, while these are drawn, and how long others took
    let probe = null;
    let usual = 0;
    let framesUntilProbe = 0;
    let probeWait = PROBE_AGAIN;

    const allowed = () => (share <= COARSE ? Math.max(goal, COARSE_MS) : goal);

    function startProbe(milliseconds) {
        probe = [];
        usual = milliseconds;
        framesUntilProbe = probeWait;
        probeWait *= 2;
    }

    function finishProbe() {
        const fastest = Math.min(...probe);
        goal = Math.max(fastest > usual * UNCHANGED ? usual : fastest, SMOOTH_MS);
        probe = null;
        recent = [];
    }

    function resize(next) {
        before = next > share ? share : 0;
        share = next;
        recent = [];
        smoothFrames = 0;
    }

    function shrink(milliseconds) {
        // Work grows with the square of the share. Very slow frames need more than one step.
        const factor = clamp(Math.sqrt(allowed() / milliseconds), 0.5, SHRINK);
        if (before) {
            // Growing was a mistake, so wait longer before the next try
            patience = Math.min(patience * 2, MOST_PATIENCE);
            tooLarge = share;
        }
        resize(Math.max(share * factor, before * (factor === SHRINK), share > COARSE ? COARSE : SMALLEST));
    }

    function grow(largest) {
        if (share >= tooLarge) {
            // It went well this time
            patience = PATIENCE;
            tooLarge = Infinity;
        }
        const next = Math.min(share * GROW, largest);
        if (next > share && (next < tooLarge * 0.99 || smoothFrames >= patience)) resize(next);
    }

    return {
        get share() {
            return probe ? SMALLEST : share;
        },

        /** A new movement starts, a good moment to try whether the browser's limit is still there. */
        start() {
            recent = [];
            probe = null;
            if (goal > SMOOTH_MS * SLOW) startProbe(goal);
        },

        /** Takes in that a frame came `milliseconds` after the one before it. */
        frame(milliseconds) {
            // Switching tabs and the like says nothing about the drawing
            if (milliseconds > 1000) return;
            framesUntilProbe--;
            if (probe) {
                probe.push(milliseconds);
                if (probe.length === PROBE) finishProbe();
                return;
            }
            recent = [...recent, milliseconds].slice(-RECENT);
            const slow = recent.filter((time) => time > allowed() * SLOW).sort((a, b) => a - b);
            if (slow.length >= SLOW_FRAMES) {
                const typical = slow[slow.length >> 1];
                if (typical <= LONGEST_LIMIT_MS && framesUntilProbe <= 0) startProbe(typical);
                else shrink(typical);
            } else if (milliseconds <= allowed() * SLOW && ++smoothFrames >= PATIENCE) {
                const isSmooth = recent.filter((time) => time > goal * SLOW).length < SLOW_FRAMES;
                if (!isSmooth && share === COARSE && framesUntilProbe <= 0) startProbe(milliseconds);
                else grow(isSmooth || share > COARSE ? 1 : COARSE);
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
