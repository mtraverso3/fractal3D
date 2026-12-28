import { Renderer } from './renderer.js';

const THUMBNAIL = [128, 80];
// Larger ones are more than some browsers take
const MOST_PIXELS = 2 ** 25;
const MOST_PIXELS_TOUCH = 2 ** 24;

const nextFrame = () => new Promise((resolve) => { requestAnimationFrame(resolve); });

/** A small picture of what `canvas` shows around `center`, as shares from its bottom left. */
export function thumbnailOf(canvas, [x, y]) {
    const small = document.createElement('canvas');
    [small.width, small.height] = THUMBNAIL;
    const { width, height } = canvas;
    const scale = 2 * Math.min(
        (Math.min(x, 1 - x) * width) / small.width, (Math.min(y, 1 - y) * height) / small.height,
    );
    const size = THUMBNAIL.map((length) => length * scale);
    const context = small.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(
        canvas, x * width - size[0] / 2, (1 - y) * height - size[1] / 2, ...size, 0, 0, ...THUMBNAIL,
    );
    return small.toDataURL('image/jpeg', 0.8);
}

/** The sizes that a picture of `canvas` can have, as `{ scale, width, height }`. */
export function pictureSizes({ clientWidth, clientHeight }) {
    const most = matchMedia('(pointer: coarse)').matches ? MOST_PIXELS_TOUCH : MOST_PIXELS;
    const [width, height] = [clientWidth, clientHeight].map((length) => Math.round(length * devicePixelRatio));
    return [1, 2, 4]
        .map((scale) => ({ scale, width: width * scale, height: height * scale }))
        .filter((size) => size.scale === 1 || size.width * size.height <= most);
}

/**
 * Draws a finished picture `scale` times as large as `canvas`, without disturbing it, and returns
 * it as a PNG, or null once `signal` is aborted. It is put together from parts as large as the
 * canvas, so it takes no more graphics memory. `progress(share)` is called along the way.
 */
export async function takePicture({ canvas, shader, source, view, settings, scale, signal, progress }) {
    // Has to be in the page to have a size, but isn't seen there
    const part = document.createElement('canvas');
    part.style.cssText = `position: fixed; visibility: hidden; pointer-events: none;
        width: ${canvas.clientWidth}px; height: ${canvas.clientHeight}px`;
    document.body.append(part);
    let renderer = null;
    try {
        renderer = new Renderer(part);
        await renderer.load(shader, source);
        const picture = document.createElement('canvas');
        const context = picture.getContext('2d');
        const quality = Math.max(settings.quality, 1);
        for (let i = 0; i < scale ** 2; i++) {
            const [column, row] = [i % scale, Math.floor(i / scale)];
            const center = [scale / 2 - column, scale / 2 - row, scale];
            renderer.draw(shader, { ...view, center }, { ...settings, quality }, false);
            while (renderer.isRefining) {
                progress((i + renderer.progress) / scale ** 2);
                await nextFrame();
                if (signal.aborted) return null;
                renderer.refine();
            }
            if (part.getContext('webgl2').isContextLost()) throw new Error('The graphics context was lost');
            const { width, height } = part;
            if (i === 0) [picture.width, picture.height] = [width * scale, height * scale];
            context.drawImage(part, column * width, (scale - 1 - row) * height);
        }
        const blob = await new Promise((resolve) => { picture.toBlob(resolve, 'image/png'); });
        if (!blob) throw new Error('The browser could not make the image');
        return blob;
    } finally {
        renderer?.dispose();
        part.remove();
    }
}
