import { createBudget, createPace } from './pace.js';

const SCENE_VERTEX = `#version 300 es
uniform vec3 center;
uniform vec2 shift;
uniform vec2 area;
smooth out vec2 _vs2fs_location2;
void main() {
    vec2 position = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
    vec2 uv = (position * area + shift - center.xy) / center.z + 0.5;
    _vs2fs_location2 = vec2(uv.x, 1.0 - uv.y);
    gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}`;

// Colors past white would leave jagged edges around highlights when averaging. Alpha isn't a color,
// but how far the rays of a pixel can skip ahead.
const CLAMPED = `
void main() {
    draw_fragment();
    _fs2p_location0.rgb = clamp(_fs2p_location0.rgb, 0.0, 1.0);
}`;

const SHOW_VERTEX = `#version 300 es
out vec2 position;
void main() {
    position = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
    gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}`;

// The scene has linear colors, a canvas takes sRGB
const SHOW_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform vec2 used;
in vec2 position;
out vec4 result;
void main() {
    vec2 halfPixel = 0.5 / vec2(textureSize(image, 0));
    vec3 color = texture(image, min(position * used, used - halfPixel)).rgb;
    vec3 curved = 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055;
    result = vec4(mix(curved, 12.92 * color, lessThan(color, vec3(0.0031308))), 1.0);
}`;

// One ray for each block of this many pixels, across, goes ahead of the others
const BLOCK = 8;
const TILE = 128;
const SAMPLES = 16;

// Offsets within a pixel that cover it evenly, however many are used
const sampleShift = (i) => (i ? [(i * 0.7548777) % 1 - 0.5, (i * 0.5698403) % 1 - 0.5] : [0, 0]);

/**
 * Draws objects on `canvas` with their shaders, translated to GLSL by the build. Knows nothing else
 * about them: settings go to the uniforms of the same names.
 *
 * Moving views are drawn as large as the device manages without getting jerky. Still ones are then
 * redrawn at full size, a few tiles per frame, and averaged over slightly shifted pixels.
 */
export class Renderer {
    #canvas;
    #gl;
    // The program and uniforms of each shader loaded, and of the one in use
    #scenes = new Map();
    #scene;
    #show = null;
    // Images of the scene: one for moving views, using only part of it, and one for still ones
    #rough;
    #fine;
    // Where rays look up how far they can skip ahead: one ray for each block, and the first sample
    // of a still view for the ones after it
    #blocks;
    #first;
    #empty;
    #pace = createPace();
    #movedAt = 0;
    #samples = SAMPLES;
    #sample = 0;
    #tiles = [];
    // What `#drawScene` needs for the current sample to skip ahead
    #ahead = {};
    #refinedAt = 0;
    #budget;
    // What the canvas shows, as `#present` was given it
    #shown = null;

    constructor(canvas) {
        this.#canvas = canvas;
        this.#gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
        if (!this.#gl) throw new Error('WebGL2 is not available');
    }

    has(name) {
        return this.#scenes.has(name);
    }

    /** Forgets everything loaded, needed after the browser took the context away. */
    clear() {
        this.#scenes.clear();
        this.#show = null;
        this.#shown = null;
        this.#tiles = [];
    }

    /** Compiles the shader `source` for drawing with `name`. */
    async load(name, source) {
        const gl = this.#gl;
        const scene = `${source.replace('void main()', 'void draw_fragment()')}${CLAMPED}`;
        const pairs = [[SCENE_VERTEX, scene]];
        if (!this.#show) pairs.push([SHOW_VERTEX, SHOW_FRAGMENT]);
        const programs = pairs.map((sources) => {
            const program = gl.createProgram();
            const shaders = sources.map((source, i) => {
                const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
                gl.shaderSource(shader, source);
                gl.compileShader(shader);
                gl.attachShader(program, shader);
                return shader;
            });
            gl.linkProgram(program);
            return { program, shaders };
        });

        // Compiling can take a while, so let the page go on where the browser can tell when it's done
        const parallel = gl.getExtension('KHR_parallel_shader_compile');
        const isDone = ({ program }) => gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR);
        while (parallel && !gl.isContextLost() && !programs.every(isDone)) {
            await new Promise((resolve) => { setTimeout(resolve, 10); });
        }
        if (gl.isContextLost()) return;
        for (const { program, shaders } of programs) {
            if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                const logs = shaders.map((shader) => gl.getShaderInfoLog(shader));
                throw new Error([gl.getProgramInfoLog(program), ...logs].filter(Boolean).join('\n'));
            }
        }

        const [{ program }, show] = programs;
        this.#scenes.set(name, {
            program,
            center: gl.getUniformLocation(program, 'center'),
            shift: gl.getUniformLocation(program, 'shift'),
            area: gl.getUniformLocation(program, 'area'),
            ...this.#findFields(program),
        });
        if (show && !this.#show) this.#prepare(show.program);
    }

    // Sets up what all scenes share
    #prepare(program) {
        const gl = this.#gl;
        this.#show = { program, used: gl.getUniformLocation(program, 'used') };
        this.#rough = this.#createImage();
        this.#fine = this.#createImage();
        this.#blocks = this.#createImage();
        this.#first = this.#createImage();
        this.#empty = this.#createImage();
        this.#resizeImage(this.#empty, 1, 1);
    }

    // The uniform blocks of a scene, and where in them each field is
    #findFields(program) {
        const gl = this.#gl;
        const fields = new Map();
        const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORM_BLOCKS);
        const blocks = Array.from({ length: count }, (_, block) => {
            const parameter = (name) => gl.getActiveUniformBlockParameter(program, block, name);
            const data = new ArrayBuffer(parameter(gl.UNIFORM_BLOCK_DATA_SIZE));
            const indices = [...parameter(gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES)];
            const offsets = gl.getActiveUniforms(program, indices, gl.UNIFORM_OFFSET);
            indices.forEach((index, i) => {
                const { name, type, size } = gl.getActiveUniform(program, index);
                const View = { [gl.UNSIGNED_INT]: Uint32Array, [gl.INT]: Int32Array }[type] ?? Float32Array;
                const length = { [gl.FLOAT_VEC2]: 2, [gl.FLOAT_VEC3]: 3, [gl.FLOAT_VEC4]: 4 }[type] ?? 1;
                // Arrays have to be of vectors of 4, others would leave gaps
                fields.set(name.split('.').at(-1).replace('[0]', ''), {
                    view: new View(data, offsets[i], length * size),
                    block,
                });
            });
            gl.uniformBlockBinding(program, block, block);
            return { data, buffer: gl.createBuffer() };
        });
        return { blocks, fields };
    }

    get #hasFloats() {
        const gl = this.#gl;
        return gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    }

    #createImage() {
        const gl = this.#gl;
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        for (const [name, value] of [
            [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
            [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        ]) gl.texParameteri(gl.TEXTURE_2D, name, value);
        const framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        return { texture, framebuffer, width: 0, height: 0 };
    }

    #resizeImage(image, width, height) {
        if (image.width === width && image.height === height) return;
        const gl = this.#gl;
        const [format, type] = this.#hasFloats ? [gl.RGBA16F, gl.HALF_FLOAT] : [gl.SRGB8_ALPHA8, gl.UNSIGNED_BYTE];
        gl.bindTexture(gl.TEXTURE_2D, image.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, gl.RGBA, type, null);
        Object.assign(image, { width, height });
    }

    // Makes everything fit the window, and returns the size of a finished picture
    #resize(quality) {
        const { clientWidth, clientHeight } = this.#canvas;
        const [width, height] = [clientWidth, clientHeight]
            .map((length) => Math.max(1, Math.round(length * devicePixelRatio)));
        // Setting the size clears the canvas, even if it stays the same
        if (this.#canvas.width !== width) this.#canvas.width = width;
        if (this.#canvas.height !== height) this.#canvas.height = height;
        const size = [width, height].map((length) => Math.max(1, Math.round(length * Math.min(quality, 1))));
        this.#resizeImage(this.#rough, ...size);
        this.#resizeImage(this.#fine, ...size);
        this.#resizeImage(this.#first, ...size);
        this.#resizeImage(this.#blocks, ...size.map((length) => Math.ceil(length / BLOCK)));
        return size;
    }

    #setUniforms(center, values) {
        const gl = this.#gl;
        for (const [name, { view }] of this.#scene.fields) {
            const value = values[name];
            if (value === undefined) throw new Error(`Nothing sets the uniform ${name}`);
            view.set(typeof value === 'number' ? [value] : value);
        }
        gl.useProgram(this.#scene.program);
        gl.uniform3fv(this.#scene.center, center);
        this.#scene.blocks.forEach(({ data, buffer }, i) => {
            gl.bindBufferBase(gl.UNIFORM_BUFFER, i, buffer);
            gl.bufferData(gl.UNIFORM_BUFFER, data, gl.DYNAMIC_DRAW);
        });
    }

    // Draws the view at `width` by `height` pixels, or one ray for each `block` of them. `ahead` is an
    // image with one pixel for each `aheadBlock` of these.
    #drawScene(image, width, height, { shift = [0, 0], block = 1, ahead = this.#empty, aheadBlock = 1 } = {}) {
        const gl = this.#gl;
        const [columns, rows] = [width, height].map((length) => Math.ceil(length / block));
        const { program, fields, blocks, ...locations } = this.#scene;
        // In pixels of the finished picture, which the shader's precision is for
        fields.get('ray_width').view[0] = block > 1 ? block * Math.max(1, this.#fine.width / width) : 1;
        const { view, block: index } = fields.get('ahead_share');
        view[0] = 1 / aheadBlock;
        gl.bindBuffer(gl.UNIFORM_BUFFER, blocks[index].buffer);
        gl.bufferData(gl.UNIFORM_BUFFER, blocks[index].data, gl.DYNAMIC_DRAW);

        gl.bindTexture(gl.TEXTURE_2D, ahead.texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, image.framebuffer);
        gl.viewport(0, 0, columns, rows);
        gl.useProgram(program);
        gl.uniform2f(locations.shift, shift[0] / width, shift[1] / height);
        gl.uniform2f(locations.area, (columns * block) / width, (rows * block) / height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Sends the rays for blocks of pixels ahead, and returns what makes the others start from there
    #drawAhead(width, height) {
        // Without float images, alpha is too coarse
        if (!this.#hasFloats) return {};
        this.#drawScene(this.#blocks, width, height, { block: BLOCK });
        return { ahead: this.#blocks, aheadBlock: BLOCK };
    }

    // Puts an image on the canvas, of which the scene covers `width` by `height` pixels
    #present(image, width, height) {
        const gl = this.#gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.#canvas.width, this.#canvas.height);
        gl.useProgram(this.#show.program);
        gl.bindTexture(gl.TEXTURE_2D, image.texture);
        gl.uniform2f(this.#show.used, width / image.width, height / image.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.#shown = [image, width, height];
    }

    /** Puts the last picture on the canvas again, which browsers only let others read right after. */
    showAgain() {
        if (this.#shown && !this.#gl.isContextLost()) this.#present(...this.#shown);
    }

    /** Gives back the graphics memory. */
    dispose() {
        this.#gl.getExtension('WEBGL_lose_context')?.loseContext();
    }

    /**
     * Draws the view of a camera with the shader loaded as `name`. The view has the `eye`, `rotation`,
     * `distance` to the surface, `size` of what is in sight, for its colors, and `center`, where the
     * middle of the view is as shares of the canvas from its bottom left, and its scale.
     * Unless `isMoving`, `refine` then finishes the picture.
     */
    draw(name, { rotation, distance, size: viewSize, center = [0.5, 0.5, 1], ...view }, { quality = 1, ...settings }, isMoving) {
        const gl = this.#gl;
        if (gl.isContextLost() || !this.has(name)) return;
        this.#scene = this.#scenes.get(name);
        const now = performance.now();
        if (isMoving && this.#movedAt) this.#pace.frame(now - this.#movedAt);
        else if (isMoving) this.#pace.start();
        this.#movedAt = isMoving ? now : 0;

        const size = this.#resize(quality);
        this.#setUniforms(center, {
            ...view,
            ...settings,
            // Always that of the finished picture, so sizes in between show the same details
            resolution: size.map((length) => length * center[2]),
            camera_rotation: rotation,
            surface_distance: distance,
            view_size: viewSize,
            // `#drawScene` sets these
            ray_width: 1,
            ahead_share: 1,
        });
        const [width, height] = size.map((length) => Math.max(1, Math.round(length * this.#pace.share)));
        this.#drawScene(this.#rough, width, height, this.#drawAhead(width, height));
        this.#present(this.#rough, width, height);
        this.#tiles = [];
        this.#sample = 0;
        if (isMoving) return;

        this.#copy(this.#rough, this.#fine, width, height);
        // At full size, this already is the first sample
        if (this.#pace.share === 1) {
            this.#sample = 1;
            this.#copy(this.#fine, this.#first);
        }
        this.#samples = Math.round(SAMPLES * quality ** 2);
        this.#budget = createBudget(width * height, TILE ** 2, size[0] * size[1]);
        this.#refinedAt = 0;
        this.#startSample(center);
    }

    // Copies the part of `from` that the scene covers to all of `to`
    #copy(from, to, width = from.width, height = from.height) {
        const gl = this.#gl;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.framebuffer);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.framebuffer);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, to.width, to.height, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    }

    // Lists the tiles of a sample, those closest to the middle of the view last
    #startSample([x, y] = [0.5, 0.5]) {
        if (this.#sample >= this.#samples) return;
        const { width, height } = this.#fine;
        if (!this.#sample) this.#ahead = this.#drawAhead(width, height);
        else this.#ahead = this.#hasFloats ? { ahead: this.#first } : {};
        for (let top = 0; top < height; top += TILE) {
            for (let left = 0; left < width; left += TILE) this.#tiles.push([left, top]);
        }
        const distance = ([left, top]) => Math.hypot(left + TILE / 2 - x * width, top + TILE / 2 - y * height);
        this.#tiles.sort((a, b) => distance(b) - distance(a));
    }

    /** Whether the last view drawn can still get better. */
    get isRefining() {
        return this.#tiles.length > 0;
    }

    /** The finished share of the last view drawn. */
    get progress() {
        const all = Math.ceil(this.#fine.width / TILE) * Math.ceil(this.#fine.height / TILE);
        return this.isRefining ? (this.#sample + 1 - this.#tiles.length / all) / this.#samples : 1;
    }

    /** Works on the finished picture for about a frame, and shows how far it is. */
    refine() {
        const gl = this.#gl;
        if (gl.isContextLost() || !this.isRefining) return;
        const now = performance.now();
        if (this.#refinedAt) this.#budget.frame(now - this.#refinedAt);
        this.#refinedAt = now;
        const { width, height } = this.#fine;

        gl.enable(gl.SCISSOR_TEST);
        if (this.#sample) {
            gl.enable(gl.BLEND);
            gl.blendColor(0, 0, 0, 1 / (this.#sample + 1));
            gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
        }
        for (let { pixels } = this.#budget; pixels > 0 && this.#tiles.length; pixels -= TILE ** 2) {
            gl.scissor(...this.#tiles.pop(), TILE, TILE);
            this.#drawScene(this.#fine, width, height, { shift: sampleShift(this.#sample), ...this.#ahead });
        }
        gl.disable(gl.BLEND);
        gl.disable(gl.SCISSOR_TEST);
        this.#present(this.#fine, width, height);

        if (!this.#tiles.length) {
            if (!this.#sample) this.#copy(this.#fine, this.#first);
            this.#sample++;
            this.#startSample();
        }
    }
}
