import { createCamera } from './camera.js';
import { setupInput } from './input.js';
import { createMandelbulb } from './mandelbulb.js';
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
    const object = createMandelbulb();
    const camera = createCamera(object);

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

    const source = loadShader(object.shader);
    const panel = setupPanel(object, camera, {
        changed,
        thumbnail() {
            renderer?.showAgain();
            return thumbnailOf(canvas, viewCenter());
        },
        sizes: () => pictureSizes(canvas),
        takePicture: async (options) => takePicture({
            canvas, view: camera.view, settings: object.uniforms(panel.settings), source: await source, ...options,
        }),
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
            renderer.draw({ ...camera.view, center: viewCenter() }, object.uniforms(panel.settings), isMoving);
        } else {
            renderer.refine();
        }
        if (isMoving || renderer.isRefining) requestFrame();
    }

    const created = new Renderer(canvas, await source);
    canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        renderer = null;
    });
    const compile = async () => {
        await created.compile();
        renderer = created;
        changed();
    };
    canvas.addEventListener('webglcontextrestored', () => compile().catch(fail));
    addEventListener('resize', changed);

    await compile();
    document.getElementById('loading').hidden = true;
}

start().catch(fail);
