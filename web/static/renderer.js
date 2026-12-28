const VERTEX = `#version 300 es
uniform vec3 center;
smooth out vec2 _vs2fs_location2;
void main() {
    vec2 position = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
    vec2 uv = (position - center.xy) / center.z + 0.5;
    _vs2fs_location2 = vec2(uv.x, 1.0 - uv.y);
    gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}`;

// Bevy's window converts the shader's output to sRGB, a canvas doesn't
const TO_SRGB = `
void main() {
    draw_fragment();
    vec3 color = clamp(_fs2p_location0.rgb, 0.0, 1.0);
    vec3 curved = 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055;
    _fs2p_location0 = vec4(mix(curved, 12.92 * color, lessThan(color, vec3(0.0031308))), 1.0);
}`;

/**
 * Draws a shader of `assets/shaders`, translated to GLSL by the build, on `canvas`. Knows nothing
 * about the object: settings go to the uniforms of the same names.
 */
export class Renderer {
    #canvas;
    #source;
    #gl;
    #program;
    #center;
    #block;
    #fields;

    constructor(canvas, source) {
        this.#canvas = canvas;
        this.#source = source;
        this.#gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
        if (!this.#gl) throw new Error('WebGL2 is not available');
    }

    /** Compiles the shader, also needed again after the browser took the context away. */
    async compile() {
        const gl = this.#gl;
        const program = gl.createProgram();
        const fragment = `${this.#source.replace('void main()', 'void draw_fragment()')}${TO_SRGB}`;
        const shaders = [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]].map(([type, source]) => {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
            return shader;
        });
        gl.linkProgram(program);

        // Compiling can take a while, so let the page go on where the browser can tell when it's done
        const parallel = gl.getExtension('KHR_parallel_shader_compile');
        while (parallel && !gl.isContextLost()
            && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
            await new Promise((resolve) => { setTimeout(resolve, 10); });
        }
        if (gl.isContextLost()) return;
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const logs = shaders.map((shader) => gl.getShaderInfoLog(shader));
            throw new Error([gl.getProgramInfoLog(program), ...logs].filter(Boolean).join('\n'));
        }

        this.#program = program;
        this.#center = gl.getUniformLocation(program, 'center');
        this.#findFields();
    }

    // Where each field of the shader's settings is in its uniform buffer
    #findFields() {
        const gl = this.#gl;
        const program = this.#program;
        const size = gl.getActiveUniformBlockParameter(program, 0, gl.UNIFORM_BLOCK_DATA_SIZE);
        const indices = [...gl.getActiveUniformBlockParameter(program, 0, gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES)];
        const offsets = gl.getActiveUniforms(program, indices, gl.UNIFORM_OFFSET);
        this.#block = new ArrayBuffer(size);
        this.#fields = new Map(indices.map((index, i) => {
            const { name, type } = gl.getActiveUniform(program, index);
            const View = { [gl.UNSIGNED_INT]: Uint32Array, [gl.INT]: Int32Array }[type] ?? Float32Array;
            const length = { [gl.FLOAT_VEC2]: 2, [gl.FLOAT_VEC3]: 3, [gl.FLOAT_VEC4]: 4 }[type] ?? 1;
            return [name.split('.').at(-1), new View(this.#block, offsets[i], length)];
        }));
        gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, gl.createBuffer());
        gl.uniformBlockBinding(program, 0, 0);
    }

    #resize() {
        const { clientWidth, clientHeight } = this.#canvas;
        const width = Math.max(1, Math.round(clientWidth * devicePixelRatio));
        const height = Math.max(1, Math.round(clientHeight * devicePixelRatio));
        // Setting the size clears the canvas, even if it stays the same
        if (this.#canvas.width !== width) this.#canvas.width = width;
        if (this.#canvas.height !== height) this.#canvas.height = height;
        return [width, height];
    }

    /**
     * Draws the view of `camera`: its `eye`, `rotation` and `center`, where the middle of the view
     * is as shares of the canvas from its bottom left, and its scale.
     */
    draw({ eye, rotation, center = [0.5, 0.5, 1], ...view }, settings) {
        const gl = this.#gl;
        if (gl.isContextLost()) return;
        const [width, height] = this.#resize();
        const values = {
            ...view,
            ...settings,
            resolution: [width, height],
            // The desktop app turns around a point at a distance, here the eye is anywhere
            camera_position: eye,
            camera_zoom: 0,
            camera_rotation: rotation,
        };
        for (const [name, field] of this.#fields) {
            const value = values[name];
            if (value === undefined) throw new Error(`Nothing sets the uniform ${name}`);
            field.set(typeof value === 'number' ? [value] : value);
        }
        gl.viewport(0, 0, width, height);
        gl.useProgram(this.#program);
        gl.uniform3fv(this.#center, center);
        gl.bufferData(gl.UNIFORM_BUFFER, this.#block, gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
}
