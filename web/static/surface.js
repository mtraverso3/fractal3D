// Finding the way near the surface of an `object`, one of those in objects.js
import { DIRECTIONS, add, clamp, cross, dot, length, normalized, scaled, subtract } from './vector.js';

const MAX_STEPS = 400;
// As shares of the object's radius
const OUTSIDE = 1.2;
// A way counts as clear with this much room to its sides, for each unit of its length
const CLEARANCE = 0.035;
const MAX_HOPS = 16;

/** How far a ray goes until it hits, or null. `sharpness` is the size of what still counts as a hit, per unit. */
export function hit(object, from, direction, sharpness = 0.001) {
    const { radius } = object;
    const middle = -dot(from, direction);
    const half = middle ** 2 - dot(from, from) + radius ** 2;
    if (half < 0) return null;
    const end = middle + Math.sqrt(half);
    if (end < 0) return null;
    let t = Math.max(0, middle - Math.sqrt(half));
    for (let i = 0; i < MAX_STEPS; i++) {
        const { distance, room } = object.measure(add(from, direction, t));
        if (distance <= t * sharpness) return t;
        t += room;
        if (t > end) return null;
    }
    return t;
}

/** The direction in which the distance to the surface grows most. */
export function awayFrom(object, point) {
    const h = object.distance(point) * 0.3;
    const slope = [0, 1, 2].map((axis) => {
        const offset = [0, 0, 0];
        offset[axis] = h;
        return object.distance(add(point, offset)) - object.distance(add(point, offset, -1));
    });
    return length(slope) > 0 ? normalized(slope) : normalized(point);
}

/**
 * Where moving from `from` by `movement` ends. It stays `room` away from the surface, or as far as
 * it is already, and slides along the surface instead of stopping.
 */
export function moved(object, from, movement, room = 0) {
    let left = length(movement);
    if (!(left > 0)) return from;
    let position = from;
    let direction = scaled(movement, 1 / left);
    let distance = object.distance(from);
    const keep = Math.max(Math.min(room, distance * 0.98), object.closest);

    // The estimate can be a little too long, so a step that ends too close is halved
    const go = (towards, size) => {
        for (let step = size; step > size / 200; step /= 2) {
            const next = add(position, towards, step);
            const nextDistance = object.distance(next);
            if (nextDistance >= keep * 0.7 || nextDistance > distance) {
                position = next;
                distance = nextDistance;
                return step;
            }
        }
        return 0;
    };

    for (let i = 0; i < 24 && left > 0; i++) {
        const free = distance - keep;
        const step = free > 0 ? go(direction, Math.min(free, left)) : 0;
        left -= step;
        if (step > 0 && distance > keep * 1.15) continue;
        const away = awayFrom(object, position);
        const into = dot(direction, away);
        if (into < 0) {
            const along = add(direction, away, -into);
            const share = length(along);
            left *= share;
            if (share < 0.02) break;
            direction = scaled(along, 1 / share);
        }
        if (go(away, keep * 0.2) === 0 && step === 0) break;
    }
    return position;
}

/** `from` moved away from the surface until it is `room` from it, or as far as that works. */
export function lifted(object, from, room) {
    let position = from;
    for (let i = 0; i < 16; i++) {
        const distance = object.distance(position);
        if (distance >= room) break;
        const next = add(position, awayFrom(object, position), Math.min(distance, room - distance));
        if (object.distance(next) <= distance) break;
        position = next;
    }
    return position;
}

/** `point` if the camera may be there, or else a place above the surface over it. */
export function outside(object, point, room) {
    if (object.distance(point) >= object.closest * 0.7) return point;
    const up = normalized(point);
    const far = object.radius * 2;
    const t = hit(object, scaled(up, far), scaled(up, -1)) ?? 0;
    return scaled(up, far - t + Math.max(room, object.closest * 4));
}

// The clear direction out of the object that is closest to straight up, or null
function clearWay(object, from) {
    const up = normalized(from);
    let best = null;
    let bestRise = -Infinity;
    const height = object.distance(from);
    for (const direction of [up, ...DIRECTIONS]) {
        const rise = dot(direction, up);
        if (rise <= bestRise) continue;
        let t = height * 0.5;
        for (let i = 0; i < MAX_STEPS; i++) {
            const point = add(from, direction, t);
            if (length(point) > object.radius * OUTSIDE) {
                best = direction;
                bestRise = rise;
                break;
            }
            const { distance, room } = object.measure(point);
            if (room < t * CLEARANCE || distance < height * 0.5) break;
            t += room;
        }
        if (direction === up && best) break;
    }
    return best;
}

/**
 * Points to fly through from `from` to `radius` from the center without touching the surface, or
 * null where no way is found.
 */
export function wayOut(object, from, radius) {
    // Around corners: through the most open spots in sight, and back to others where those lead nowhere
    let spots = [{ point: from, distance: object.distance(from), before: null }];
    for (let hop = 0; hop < MAX_HOPS && spots.length > 0; hop++) {
        const here = spots.reduce((most, spot) => (spot.distance > most.distance ? spot : most));
        const { point } = here;
        const direction = clearWay(object, point);
        if (direction) {
            const middle = -dot(point, direction);
            const half = Math.max(middle ** 2 - dot(point, point) + radius ** 2, 0);
            const path = [add(point, direction, middle + Math.sqrt(half))];
            for (let spot = here; spot; spot = spot.before) path.unshift(spot.point);
            return path;
        }
        for (const towards of DIRECTIONS) {
            const t = hit(object, point, towards, CLEARANCE) ?? object.radius;
            for (const share of [0.3, 0.6]) {
                const next = add(point, towards, t * share);
                spots.push({ point: next, distance: object.distance(next), before: here });
            }
        }
        // The same way out can be seen from everywhere close by
        spots = spots.filter((spot) => (
            spot.distance > 0 && length(subtract(spot.point, point)) > here.distance
        ));
    }
    return null;
}

/** Axes of a camera that looks along `forward` with `up` upwards. */
export function axes(forward, up) {
    const F = normalized(forward);
    let R = cross(F, up);
    if (length(R) < 1e-4) R = cross(F, Math.abs(F[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]);
    R = normalized(R);
    return { forward: F, right: R, up: cross(R, F) };
}

export const angleBetween = (a, b) => Math.acos(clamp(dot(a, b), -1, 1));
