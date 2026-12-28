const DRAG_THRESHOLD = 5;
const TURN_PER_PIXEL = 0.005;
// In natural logarithms of the zoom
const WHEEL_ZOOM_PER_PIXEL = 0.0022;
const PINCH_WHEEL_ZOOM_PER_PIXEL = 0.01;
const CLICK_ZOOM = 1;
const KEY_ZOOM = 0.7;
// Scrolling on goes to the same spot, unless it stops for this long or the pointer moves
const WHEEL_GAP_MS = 900;
const WHEEL_MOVE = 6;
// A finger that rests for longer before it lifts does not throw the view
const THROW_MS = 60;

const FLY_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');

/**
 * Moves `camera` with the mouse, fingers and keyboard on `canvas`. `host` connects them to the
 * page: `center()`, where the middle of the view is as `[x, y, scale]`, `changed()` after the
 * camera moved, `wandered()` when the user takes over, and `toggleAutoZoom()`, `findPlace()` and
 * `reset()`. Returns `step(seconds)`, which flies on while keys are held and says whether they are.
 */
export function setupInput(canvas, camera, host) {
    // A pixel in halves of the height of the view, from its middle
    const toView = (x, y) => {
        const { left, top, width, height } = canvas.getBoundingClientRect();
        const [centerX, centerY, scale] = host.center();
        const unit = 2 / (height * scale);
        return {
            u: (x - left - centerX * width) * unit,
            v: ((1 - centerY) * height - (y - top)) * unit,
            unit,
        };
    };
    const rayAt = (x, y) => {
        const { u, v } = toView(x, y);
        return camera.ray(u, v);
    };

    setupPointers(canvas, camera, host, { toView, rayAt });
    setupWheel(canvas, camera, host, rayAt);
    return setupKeyboard(camera, host);
}

// The mouse or one finger drags; the right button, Shift or two fingers turn the view around
// what is in its middle, and two fingers also zoom and roll
function setupPointers(canvas, camera, host, { toView, rayAt }) {
    const pointers = new Map();
    let last = null;
    let start = null;
    let gesture = null;
    let speed = null;

    const measure = () => {
        const [a, b = a] = [...pointers.values()];
        return {
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            spread: Math.hypot(a.x - b.x, a.y - b.y),
            angle: Math.atan2(b.y - a.y, b.x - a.x),
            time: performance.now(),
        };
    };
    const hold = () => {
        last = measure();
        const { ahead } = camera.hold();
        gesture.grabbed = camera.hit(rayAt(last.x, last.y)) ?? Infinity;
        gesture.pivot = ahead;
        speed = null;
    };
    const begin = () => {
        gesture.moved = true;
        camera.stop();
        hold();
        host.wandered();
        canvas.classList.add('dragging');
    };

    canvas.addEventListener('pointerdown', (event) => {
        canvas.setPointerCapture(event.pointerId);
        if (pointers.size === 0) gesture = { button: event.button, moved: false, fingers: 1 };
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        gesture.fingers = Math.max(gesture.fingers, pointers.size);
        if (gesture.fingers > 1) {
            begin();
        } else {
            start = measure();
        }
    });

    canvas.addEventListener('pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const now = measure();
        if (!gesture.moved) {
            if (Math.hypot(now.x - start.x, now.y - start.y) < DRAG_THRESHOLD) return;
            begin();
        }
        const [dx, dy] = [now.x - last.x, now.y - last.y];
        if (pointers.size > 1) {
            const zoom = Math.log(Math.max(now.spread, 1) / Math.max(last.spread, 1));
            camera.pinch(zoom, rayAt(now.x, now.y));
            camera.turnAround(gesture.pivot, -dx * TURN_PER_PIXEL, -dy * TURN_PER_PIXEL);
            const roll = now.angle - last.angle;
            camera.roll(roll - 2 * Math.PI * Math.round(roll / (2 * Math.PI)));
        } else if (gesture.button === 2 || event.shiftKey) {
            camera.turnAround(gesture.pivot, -dx * TURN_PER_PIXEL, -dy * TURN_PER_PIXEL);
        } else {
            const { unit } = toView(now.x, now.y);
            const [du, dv] = [dx * unit, -dy * unit];
            camera.drag(du, dv, gesture.grabbed);
            const seconds = Math.max(now.time - last.time, 4) / 1000;
            const share = speed ? 0.4 : 1;
            speed = {
                du: (speed?.du ?? 0) * (1 - share) + (du / seconds) * share,
                dv: (speed?.dv ?? 0) * (1 - share) + (dv / seconds) * share,
            };
        }
        last = now;
        host.changed();
    });

    const lift = (event) => {
        if (!pointers.delete(event.pointerId)) return;
        if (pointers.size > 0) {
            hold();
            return;
        }
        canvas.classList.remove('dragging');
        if (gesture.moved) {
            if (speed && performance.now() - last.time < THROW_MS && !calmMotion.matches) {
                camera.letGlide(speed.du, speed.dv, gesture.grabbed);
            }
        } else if (event.type === 'pointerup') {
            click(event);
        }
        host.changed();
    };
    const click = (event) => {
        const direction = rayAt(event.clientX, event.clientY);
        if (gesture.button === 2) {
            takeOver(camera);
            camera.zoom(-CLICK_ZOOM);
        } else if (camera.isAutoZooming) {
            camera.steer(direction);
            return;
        } else if (camera.hit(direction) !== null) {
            takeOver(camera);
            camera.zoom(CLICK_ZOOM, direction);
        }
        host.wandered();
    };
    canvas.addEventListener('pointerup', lift);
    canvas.addEventListener('pointercancel', lift);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
}

// Ends what the camera does by itself
function takeOver(camera) {
    if (camera.isAutoZooming || camera.isTurning || camera.isFlying) camera.stop();
}

function setupWheel(canvas, camera, host, rayAt) {
    let last = null;
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
        const zoom = -pixels * (event.ctrlKey ? PINCH_WHEEL_ZOOM_PER_PIXEL : WHEEL_ZOOM_PER_PIXEL);
        const goesOn = last !== null && zoom > 0 && last.zoom > 0
            && event.timeStamp - last.time < WHEEL_GAP_MS
            && Math.hypot(event.clientX - last.x, event.clientY - last.y) < WHEEL_MOVE;
        const { x, y } = goesOn ? last : { x: event.clientX, y: event.clientY };
        last = { x, y, zoom, time: event.timeStamp };
        takeOver(camera);
        camera.zoom(zoom, goesOn ? null : rayAt(x, y));
        host.wandered();
        host.changed();
    }, { passive: false });
}

// Whether the focused control does something with `key` itself. Buttons keep the focus after a
// click, so the other shortcuts have to go on working there.
function usesKey(target, key) {
    if (target.closest('button, summary')) return key === ' ';
    return target.closest('input, select') !== null;
}

function setupKeyboard(camera, host) {
    const held = new Set();
    window.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey || usesKey(event.target, event.key)) return;
        if (FLY_KEYS.includes(event.code)) {
            if (held.size === 0) {
                camera.stop();
                host.wandered();
            }
            held.add(event.code);
        } else if (event.key === '+' || event.key === '=' || event.key === '-') {
            takeOver(camera);
            camera.zoom(event.key === '-' ? -KEY_ZOOM : KEY_ZOOM);
            host.wandered();
        } else if (event.key === ' ') {
            host.toggleAutoZoom();
        } else if (event.code === 'KeyF') {
            host.findPlace();
        } else if (event.code === 'KeyR') {
            host.reset();
        } else {
            return;
        }
        event.preventDefault();
        host.changed();
    });
    window.addEventListener('keyup', (event) => held.delete(event.code));
    window.addEventListener('blur', () => held.clear());

    const axis = (more, less) => Number(held.has(more)) - Number(held.has(less));
    return {
        step(seconds) {
            if (held.size === 0) return false;
            camera.fly({
                ahead: axis('KeyW', 'KeyS'),
                side: axis('KeyD', 'KeyA'),
                yaw: axis('ArrowRight', 'ArrowLeft'),
                pitch: axis('ArrowUp', 'ArrowDown'),
            }, seconds);
            return true;
        },
    };
}
