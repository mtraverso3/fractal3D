import { createMandelbulb } from './mandelbulb.js';

/**
 * What the camera can fly around. Each object has
 *
 * - `name`, and `shader`, its file in assets/shaders/objects
 * - `parameter`, the number that changes it most, and `control`, the `name`, `range` and `step` of
 *   its slider
 * - `julia`, the constant of a Julia shape, or null
 * - `shapes`, values of `parameter` and `julia` to choose from by name, starting with the default
 * - `places` on the first shape: eye, direction of view and up
 * - `start`, the direction from the center to where the camera starts
 * - `radius` of a sphere around all of it. About 1.2, which light and colors are made for.
 * - `distance(point)`, estimated from there to the surface, or 0 inside
 * - `closest`, how near to the surface the shader's 32-bit numbers still make a clear picture
 */
export const OBJECTS = [createMandelbulb()];

// Uniforms of the shader that the menu has no control for
const SHADER_DEFAULTS = {
    ray_steps: 220,
    iterations: 40,
    max_dist: 20,
    detail: 1,
    step_factor: 1,
    supersampling: 0,
};

/** What the shader needs to draw `object` with the menu's `settings`, besides the camera. */
export function uniformsOf(object, { palette, ...settings }) {
    const [palette_a, palette_b, palette_c, palette_d] = palette;
    return {
        ...SHADER_DEFAULTS,
        ...settings,
        parameter: object.parameter,
        palette_a,
        palette_b,
        palette_c,
        palette_d,
        julia: object.julia ? [...object.julia, 1] : [0, 0, 0, 0],
    };
}
