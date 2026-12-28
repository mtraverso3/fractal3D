import { createCamera } from './camera.js';
import { setupInput } from './input.js';
import { OBJECTS, shaderOf, uniformsOf } from './objects.js';
import { setupPanel, viewCenter } from './panel.js';
import { pictureSizes, takePicture, thumbnailOf } from './picture.js';
import { Renderer } from './renderer.js';

const NO_WEBGL = 'This page needs WebGL2, which this browser doesn’t support or has turned off.';
const FAILED = 'Something went wrong while loading. Try reloading the page.';
// Longer steps, like after switching back to the tab, would make the view jump
const LONGEST_STEP = 0.2;

// How long the view stays still before it turns by itself
const REST_MS = 3000;

const canvas = document.getElementById('view');

function fail(error) {
    console.error(error);
    document.getElementById('loading').hidden = true;
    const box = document.getElementById('error');
    box.textContent = canvas.getContext('webgl2') ? FAILED : NO_WEBGL;
    box.hidden = false;
}

async function loadShader(name) {
    const response = await fetch(new URL(`${name}.frag`, import.meta.url));
    if (!response.ok) throw new Error(`Loading ${name}.frag failed: ${response.status}`);
    return response.text();
}

async function start() {
    const [first] = OBJECTS;
    const camera = createCamera(first);
    const created = new Renderer(canvas);
    const loadNamed = async (shader) => {
        if (!created.has(shader)) await created.load(shader, await loadShader(shader));
    };
    // The shader for close-ups can wait. Until then, the other one draws them, with some noise.
    const load = async (object) => {
        await loadNamed(object.shader);
        if (object.closeUp) loadNamed(object.closeUp.shader).then(changed, console.error);
    };

    let renderer = null;
    let frame = 0;
    let last = 0;
    let isChanged = true;
    let wasMoving = false;
    let rest = 0;

    // Asks for one frame. The next is only asked for while something moves or the picture is not
    // finished yet, so after that a still view costs nothing.
    const requestFrame = () => {
        if (renderer && !frame) frame = requestAnimationFrame(draw);
    };
    const changed = () => {
        clearTimeout(rest);
        rest = 0;
        isChanged = true;
        requestFrame();
    };

    const panel = setupPanel(OBJECTS, camera, {
        changed,
        load,
        thumbnail() {
            renderer?.showAgain();
            return thumbnailOf(canvas, viewCenter());
        },
        sizes: () => pictureSizes(canvas),
        takePicture: async (options) => {
            const { object, settings } = panel;
            const { view } = camera;
            const shader = shaderOf(object, view);
            return takePicture({
                canvas,
                shader,
                view,
                settings: uniformsOf(object, view, settings),
                source: await loadShader(shader),
                ...options,
            });
        },
    });
    const { toggleAutoZoom, findPlace, reset, wandered } = panel;
    const input = setupInput(canvas, camera, {
        center: viewCenter, changed, toggleAutoZoom, findPlace, reset, wandered,
    });

    function draw(now) {
        frame = 0;
        const seconds = last ? Math.min((now - last) / 1000, LONGEST_STEP) : 0;
        // Every one has to move on, so no short circuits
        const moves = [input, camera, panel].map((part) => part.step(seconds));
        const isMoving = moves.some(Boolean);
        if (moves[0] || moves[1]) {
            clearTimeout(rest);
            rest = 0;
        } else {
            rest ||= setTimeout(panel.rest, REST_MS);
        }
        last = isMoving ? now : 0;
        if (isMoving || wasMoving || isChanged) {
            isChanged = false;
            wasMoving = isMoving;
            panel.follow(isMoving);
            const { object, settings } = panel;
            const view = { ...camera.view, center: viewCenter() };
            const wanted = shaderOf(object, view);
            const shader = renderer.has(wanted) ? wanted : object.shader;
            renderer.draw(shader, view, uniformsOf(object, view, settings), isMoving);
        } else {
            renderer.refine();
        }
        if (isMoving || renderer.isRefining) requestFrame();
    }

    canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        renderer = null;
    });
    const begin = async () => {
        // A link can lead right to a close-up
        await loadNamed(shaderOf(panel.object, camera.view));
        await load(panel.object);
        renderer = created;
        changed();
    };
    canvas.addEventListener('webglcontextrestored', () => {
        created.clear();
        begin().catch(fail);
    });
    addEventListener('resize', changed);

    await begin();
    document.getElementById('loading').hidden = true;
}

start().catch(fail);
