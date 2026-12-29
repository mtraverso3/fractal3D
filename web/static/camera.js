import {
    add, clamp, cross, dot, length, mix, normalized, scaled, smoothstep, subtract, turned,
} from './vector.js';
import { angleBetween, awayFrom, axes, hit, lifted, moved, outside, wayOut } from './surface.js';

export const FOCAL_LENGTH = 1.5;

// Distances from the center, as shares of the object's radius
const FARTHEST = 4;
const FLIGHT_RADIUS = 1.6;
// Closer to the surface than the first, dragging moves over it, and farther than the second it
// turns the whole object
const DRAG_OVER = 0.22;
const DRAG_TURNS = 0.9;

// What is in sight is on average up to this many times as far away as the surface below
const USUAL_REACH = 14;
// Closer than the first, what is in sight decides about haze, farther than the second only the
// distance does
const NEAR = [0.01, 0.1];

// A zoom that gets less far than this share of the way it should looks for another spot
const BLOCKED = 0.3;
// Cosine of the angle from the middle that is in view in any window
const IN_VIEW = 0.85;
// Rays that cover the view, as `ray` takes them
const VIEW_RAYS = [-0.75, -0.25, 0.25, 0.75].flatMap((v) => [-1.2, -0.6, 0, 0.6, 1.2].map((u) => [u, v]));

// Seconds until turning by itself is at full speed
const TURN_EASING = 1.5;

// Shares per second
const ZOOM_EASING = 11;
const GLIDE_FRICTION = 4.5;
const MOST_ZOOM_AHEAD = 3;

/**
 * A camera that flies around `object`, one of those in objects.js. Its speed follows the distance
 * to the surface, which it never passes. Positions are in 64 bits.
 */
export function createCamera(object) {
    let eye;
    let forward;
    let right;
    let up;

    // What is left of a zoom, in natural logarithms, and the spot it goes to
    let zoomLeft = 0;
    let spot = null;
    let isBlocked = false;
    // The way back out: points to fly through, where to look, and how far a zoom goes
    let exit = null;
    let glide = null;
    let flight = null;
    // How high over the surface a drag or a turn started, which it keeps
    let height = 0;
    let autoZoom = null;
    let turning = null;

    const distance = () => object.distance(eye);
    const face = (view) => {
        ({ forward, right, up } = view);
    };
    const look = () => ({ forward, right, up });

    function spin(axis, angle) {
        forward = normalized(turned(forward, axis, angle));
        right = normalized(cross(forward, turned(up, axis, angle)));
        up = cross(right, forward);
    }

    function aim(direction, share) {
        const angle = angleBetween(forward, direction);
        if (angle > 1e-5) spin(normalized(cross(forward, direction)), angle * share);
    }

    function move(movement, room) {
        eye = moved(object, eye, movement, room);
    }

    const ahead = () => hit(object, eye, forward)
        ?? Math.max(length(eye) - object.radius, distance() * 2);

    // About how much of the surface is in view, which its colors and haze follow. Usually that is in
    // proportion to the distance, but where the estimate of that is far too short, it follows what
    // is in sight instead, or all of it would be gray from haze.
    function viewSize() {
        const estimate = Math.max(distance(), Number.EPSILON);
        const near = 1 - smoothstep(...NEAR.map(Math.log), Math.log(estimate / object.radius));
        let sum = 0;
        let count = 0;
        for (const [u, v] of near > 0 ? VIEW_RAYS : []) {
            const t = hit(object, eye, camera.ray(u, v), 0.03);
            if (!t) continue;
            sum += estimate / t;
            count++;
        }
        const further = count > 0 ? Math.max(1, count / sum / USUAL_REACH) : 1;
        return Math.min(2.5 * estimate * further ** near, 1.5);
    }

    // Near the surface, up is away from the object
    function level(share) {
        const near = 1 - smoothstep(0.1, 0.45, distance() / object.radius);
        const outwards = normalized(eye);
        const flat = add(outwards, forward, -dot(outwards, forward));
        if (near === 0 || length(flat) < 0.3) return;
        const roll = Math.atan2(dot(cross(up, flat), forward), dot(up, flat));
        spin(forward, roll * share * near);
    }

    // Turns the view around `point`, which stays where it is on the screen
    function turnAround(point, yaw, pitch) {
        let offset = subtract(eye, point);
        for (const [axis, angle] of [[up, yaw], [right, pitch]]) {
            offset = turned(offset, axis, angle);
            spin(axis, angle);
        }
        const wanted = add(point, offset);
        move(subtract(wanted, eye), distance() * 0.5);
        eye = lifted(object, eye, Math.min(height, length(offset)));
        // Where something was in the way, look at the point from where the camera is instead
        const before = normalized(subtract(point, wanted));
        const after = normalized(subtract(point, eye));
        const axis = cross(before, after);
        if (length(axis) > 1e-7) spin(normalized(axis), Math.asin(Math.min(1, length(axis))));
    }

    function drag(du, dv, grabbed) {
        // The horizon is far away, but what moves is the ground below
        const reach = Math.min(grabbed, height * 25) / FOCAL_LENGTH;
        const turns = smoothstep(DRAG_OVER, DRAG_TURNS, (reach * FOCAL_LENGTH) / object.radius);
        if (turns > 0) {
            const angle = (turns * Math.min(reach, object.radius)) / object.radius;
            turnAround([0, 0, 0], -du * angle, dv * angle);
        }
        if (turns === 1) return;
        const share = (1 - turns) * reach;
        move(add(scaled(right, -du * share), up, -dv * share), height * 0.5);
        eye = lifted(object, eye, height * 0.8);
        const tooHigh = distance() - height * 1.4;
        if (tooHigh > 0) {
            move(scaled(awayFrom(object, eye), -tooHigh * 0.6 * (1 - turns)), height);
        }
        level(0.02);
    }

    // What is closest to the camera, if possible of what is in view
    function nearestSpot() {
        const down = scaled(awayFrom(object, eye), -1);
        const isInView = dot(down, forward) > IN_VIEW;
        let nearest = null;
        for (const direction of isInView ? [down] : VIEW_RAYS.map(([u, v]) => camera.ray(u, v))) {
            const t = hit(object, eye, direction, 0.01);
            if (t !== null && !(nearest?.t < t)) nearest = { t, direction };
        }
        return nearest && add(eye, nearest.direction, nearest.t);
    }

    // Flies towards the spot by a share of the distance to it, so it never gets past it
    function flyIn(zoom, direction) {
        exit = null;
        if (!spot) {
            const t = hit(object, eye, direction);
            spot = t === null ? scaled(normalized(eye), object.radius * 0.8) : add(eye, direction, t);
        }
        // With this much room around the camera, nothing is left at the spot
        if (length(subtract(spot, eye)) < distance() * 0.02) spot = nearestSpot() ?? spot;
        const offset = subtract(spot, eye);
        const left = length(offset);
        if (left < object.closest * 2.5 || distance() < object.closest * 1.2) return false;
        const before = eye;
        // Where the estimate is far too short, room to the sides would block the way
        const room = Math.min(left * 0.05, distance() * Math.exp(-2 * zoom));
        move(scaled(offset, 1 - Math.exp(-zoom)), room);
        const towards = normalized(subtract(spot, eye));
        // More of the surface comes out from up close, so the spot moves a little
        const t = hit(object, eye, towards, 1e-4);
        if (t !== null) spot = add(eye, towards, t);
        const share = length(subtract(eye, before)) / (left * zoom);
        // Something next to the way there is in the way, so go on to that instead
        if (share < BLOCKED && !isBlocked) spot = nearestSpot() ?? spot;
        isBlocked = share < BLOCKED;
        return share > 1e-3;
    }

    function flyOut(zoom) {
        spot = null;
        const farthest = object.radius * FARTHEST;
        if (length(eye) >= farthest * 0.999) return false;
        if (!exit) {
            const path = wayOut(object, eye, farthest) ?? [eye, scaled(normalized(eye), farthest)];
            const room = distance();
            exit = {
                path: path.slice(1),
                look: add(eye, forward, ahead()),
                size: clamp(ahead(), room * 2.2, room * 12),
            };
        }
        let left = exit.size * (Math.exp(zoom) - 1);
        exit.size += left;
        while (left > 0 && exit.path.length > 0) {
            const offset = subtract(exit.path[0], eye);
            const all = length(offset);
            if (all > left) {
                eye = add(eye, offset, left / all);
                // The way may still go through something thin, but the view never stops inside
                if (distance() > 0) break;
                left = all * 0.02;
                exit.size += left;
                continue;
            }
            [eye] = exit.path;
            exit.path.shift();
            left -= all;
        }
        const wide = smoothstep(0.05, 0.9, length(eye) / object.radius - 1);
        aim(normalized(subtract(scaled(exit.look, 1 - wide), eye)), Math.min(1, zoom * 1.5));
        return true;
    }

    const zoomBy = (zoom, direction) => (zoom > 0 ? flyIn(zoom, direction) : flyOut(-zoom));

    // From a place to above the object, with the distance growing by the same share all the time
    function leg(from) {
        const path = wayOut(object, from, object.radius * FLIGHT_RADIUS);
        if (!path) return null;
        const sizes = path.slice(1).map((point, i) => length(subtract(point, path[i])));
        const whole = sizes.reduce((sum, size) => sum + size, 0);
        const start = Math.max(object.distance(from) * 3, object.closest);
        const growth = Math.log(1 + whole / start);
        const at = (share) => {
            let left = start * (Math.exp(growth * share) - 1);
            for (let i = 0; i < sizes.length; i++) {
                if (left <= sizes[i]) return mix(path[i], path[i + 1], left / sizes[i]);
                left -= sizes[i];
            }
            return path.at(-1);
        };
        return { at, growth, end: path.at(-1) };
    }

    function blend(a, b, share) {
        const across = cross(a.forward, b.forward);
        // Turning around goes over the side
        const axis = length(across) < 1e-6 ? a.up : normalized(across);
        const direction = turned(a.forward, axis, angleBetween(a.forward, b.forward) * share);
        return axes(direction, mix(a.up, b.up, share));
    }

    const inwards = (point) => axes(scaled(point, -1), up);

    function flyTo(to, { instantly = false } = {}) {
        stop();
        if (instantly) {
            eye = to.eye;
            face(to);
            return;
        }
        const isOut = (point) => length(point) > object.radius * FLIGHT_RADIUS * 0.95;
        const out = isOut(eye) ? null : leg(eye);
        const down = isOut(to.eye) ? null : leg(to.eye);
        const found = (isOut(eye) || out) && (isOut(to.eye) || down);
        if (!found) {
            eye = to.eye;
            face(to);
            return;
        }
        const start = out?.end ?? eye;
        const end = down?.end ?? to.eye;
        flight = {
            time: 0,
            from: look(),
            to,
            out,
            down,
            start,
            end,
            outTime: out ? 0.5 + 0.12 * out.growth : 0,
            aroundTime: 0.5 + 0.9 * angleBetween(normalized(start), normalized(end)),
            downTime: down ? 0.9 + 0.28 * down.growth : 0,
        };
    }

    function stepFlight(seconds) {
        const { from, to, out, down, start, end, outTime, aroundTime, downTime } = flight;
        flight.time += seconds;
        const around = flight.time - outTime;
        const landing = around - aroundTime;
        if (landing >= downTime) {
            eye = to.eye;
            face(to);
            flight = null;
        } else if (around < 0) {
            const share = flight.time / outTime;
            eye = out.at(smoothstep(0, 1, share));
            face(blend(from, axes(scaled(out.end, -1), from.up), smoothstep(0.35, 1, share)));
        } else if (landing < 0) {
            const share = smoothstep(0, 1, around / aroundTime);
            const [a, b] = [normalized(start), normalized(end)];
            const across = cross(a, b);
            const axis = length(across) < 1e-6 ? axes(a, up).right : normalized(across);
            const radius = length(start) * (1 - share) + length(end) * share;
            eye = scaled(turned(a, axis, angleBetween(a, b) * share), radius);
            face(blend(look(), inwards(eye), Math.min(1, seconds * 6)));
        } else {
            flight.above ??= look();
            const share = landing / downTime;
            eye = down.at(1 - smoothstep(0, 1, share));
            face(blend(flight.above, to, smoothstep(0.25, 0.95, share)));
        }
    }

    function stop() {
        zoomLeft = 0;
        spot = null;
        exit = null;
        glide = null;
        flight = null;
        autoZoom = null;
        turning = null;
        height = distance();
    }

    const camera = {
        /** What the renderer needs to know. */
        get view() {
            // The quaternion of the axes (right, down, forward), from the world to the camera
            const down = scaled(up, -1);
            const m = [right, down, forward];
            const trace = m[0][0] + m[1][1] + m[2][2];
            let q;
            if (trace > 0) {
                const s = 2 * Math.sqrt(trace + 1);
                q = [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s, s / 4];
            } else {
                const i = [0, 1, 2].reduce((most, axis) => (m[axis][axis] > m[most][most] ? axis : most), 0);
                const [j, k] = [(i + 1) % 3, (i + 2) % 3];
                const s = 2 * Math.sqrt(1 + m[i][i] - m[j][j] - m[k][k]);
                q = [0, 0, 0, (m[k][j] - m[j][k]) / s];
                q[i] = s / 4;
                q[j] = (m[j][i] + m[i][j]) / s;
                q[k] = (m[k][i] + m[i][k]) / s;
            }
            return { eye, rotation: q, distance: distance(), size: viewSize(), up: normalized(eye) };
        },

        get place() {
            return { eye, ...look() };
        },

        /** How many times larger than from the start the surface below looks. */
        get magnification() {
            return object.radius / Math.max(distance(), Number.MIN_VALUE);
        },

        get atClosest() {
            return distance() < object.closest * 6;
        },

        get isAutoZooming() {
            return autoZoom !== null;
        },

        get isTurning() {
            return turning !== null;
        },

        /** Whether the view shows the shape from outside, rather than its surface from up close. */
        get isFarAway() {
            return distance() > DRAG_OVER * object.radius;
        },

        get isFlying() {
            return flight !== null;
        },

        /** Where the camera starts, far enough away to see all of the object in a window of `aspect`. */
        startPlace(aspect) {
            const from = scaled(normalized(object.start), object.radius * (aspect < 1 ? 3.1 : 2.2));
            return { eye: from, ...axes(scaled(from, -1), [0, 0, -1]) };
        },

        flyTo,
        stop,

        /** Continues with another object. The camera needs a new place there, see `flyTo`. */
        setObject(next) {
            stop();
            object = next;
        },

        /** The direction of a point of the view, in halves of its height from its middle. */
        ray: (u, v) => normalized(add(add(scaled(forward, FOCAL_LENGTH), right, u), up, v)),

        hit: (direction) => hit(object, eye, direction),

        /** Zooms by `zoom`, in natural logarithms, towards what is at `direction`, over the next moments. */
        zoom(zoom, direction = null) {
            if (zoom * zoomLeft < 0) zoomLeft = 0;
            if (zoom > 0 && direction) {
                const t = hit(object, eye, direction);
                spot = t === null ? null : add(eye, direction, t);
            }
            glide = null;
            zoomLeft = clamp(zoomLeft + zoom, -MOST_ZOOM_AHEAD, MOST_ZOOM_AHEAD);
        },

        /** Zooms right away, as with two fingers. */
        pinch(zoom, direction) {
            if (zoom !== 0) zoomBy(zoom, direction);
        },

        /** Makes an auto zoom go to what is at `direction`. */
        steer(direction) {
            const t = hit(object, eye, direction);
            if (t !== null) spot = add(eye, direction, t);
        },

        /** Starts a drag or a turn, from which on they keep the height over the surface. */
        hold() {
            spot = null;
            exit = null;
            glide = null;
            flight = null;
            zoomLeft = 0;
            height = distance();
            return { ahead: add(eye, forward, ahead()) };
        },

        drag,

        /** Goes on dragging with a speed that wears off. */
        letGlide(du, dv, grabbed) {
            glide = { du, dv, grabbed };
        },

        turnAround,

        roll: (angle) => spin(forward, angle),

        toggleAutoZoom(speed) {
            const start = autoZoom === null;
            stop();
            if (!start) return;
            autoZoom = { speed };
            if (hit(object, eye, forward) === null) camera.steer(scaled(normalized(eye), -1));
        },

        setAutoZoomSpeed(speed) {
            if (autoZoom) autoZoom.speed = speed;
        },

        /** Turns around the object until something else moves the camera. */
        startTurning() {
            stop();
            turning = { time: 0, height };
        },

        /** Flies with keys: forward and right, and turning right and up, each from -1 to 1. */
        fly({ ahead: along, side, yaw, pitch }, seconds) {
            const step = clamp(distance(), object.closest, object.radius) * 2 * seconds;
            move(add(scaled(forward, along * step), right, side * step), distance() * 0.4);
            spin(up, -yaw * seconds);
            spin(right, pitch * seconds);
            spot = null;
            exit = null;
        },

        /** Gets out of the way of an object that changed. */
        objectChanged() {
            const next = outside(object, eye, 0.02 * object.radius);
            if (next !== eye) {
                eye = next;
                spot = null;
                exit = null;
            }
        },

        /** Moves on by `seconds`. Returns whether anything moved. */
        step(seconds) {
            if (flight) {
                stepFlight(seconds);
                return true;
            }
            let isMoving = false;
            if (glide) {
                drag(glide.du * seconds, glide.dv * seconds, glide.grabbed);
                const share = Math.exp(-GLIDE_FRICTION * seconds);
                glide.du *= share;
                glide.dv *= share;
                if (Math.hypot(glide.du, glide.dv) < 0.01) glide = null;
                isMoving = true;
            }
            if (Math.abs(zoomLeft) > 0.004) {
                const zoom = zoomLeft * (1 - Math.exp(-ZOOM_EASING * seconds));
                zoomLeft = zoomBy(zoom, forward) ? zoomLeft - zoom : 0;
                isMoving = true;
            } else {
                zoomLeft = 0;
            }
            if (autoZoom) {
                if (flyIn(autoZoom.speed * seconds, forward)) {
                    height = distance();
                    aim(normalized(subtract(spot, eye)), Math.min(1, seconds * 1.5));
                    turnAround(spot, 0.09 * seconds, 0.02 * seconds);
                    level(seconds * 0.3);
                } else {
                    autoZoom = null;
                }
                isMoving = true;
            }
            if (turning) {
                turning.time += seconds;
                // Only close to the surface there is something to get over
                height = camera.isFarAway ? 0 : Math.min(distance(), turning.height);
                const angle = seconds * smoothstep(0, TURN_EASING, turning.time);
                turnAround([0, 0, 0], 0.12 * angle, 0.05 * angle);
                isMoving = true;
            }
            return isMoving;
        },
    };

    const start = camera.startPlace(1);
    eye = start.eye;
    face(start);
    return camera;
}
