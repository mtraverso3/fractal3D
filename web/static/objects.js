import { createMandelbox } from './mandelbox.js';
import { createMandelbulb } from './mandelbulb.js';

/**
 * What the camera can fly around. Each object has
 *
 * - `name`, and `shader`, its file in assets/shaders/objects
 * - `parameter`, the number that changes it most, and `control`, the `name` and `step` of its
 *   slider and `rangeAt(parameter)`, the range that can be reached from there
 * - `julia`, the constant of a Julia shape, or null
 * - `shapes`, values of `parameter` and `julia` to choose from by name, starting with the default
 * - `places`: eye, direction of view and up, and the shape if it isn't the first
 * - `isHollow`, if the best views are from inside of it rather than from above
 * - `start`, the direction from the center to where the camera starts
 * - `radius` of a sphere around all of it. About 1.2, which light and colors are made for.
 * - `distance(point)`, estimated from there to the surface, or 0 inside
 * - `measure(point)`, the same `distance` and the `room` that a ray has there: how far it can go
 *   without passing through the surface, for estimates that can be too long
 * - `iterations`, the most that the shader takes for a point
 * - `closest`, how near to the surface there still is a clear picture, 1e-4 with 32-bit numbers
 * - optionally `closeUp`, another `shader` to use `below` some distance to the surface, along with
 *   `closeUpUniforms(view)`, what that one needs in addition
 */
export const OBJECTS = [createMandelbulb(), createMandelbox()];

// Uniforms of the shader that the menu has no control for
const SHADER_DEFAULTS = {
    ray_steps: 700,
    max_dist: 20,
    detail: 1,
    step_factor: 1,
    supersampling: 0,
};

/** What the shader needs to draw a `view` of `object` with the menu's `settings`, besides the camera. */
export function uniformsOf(object, view, { palette, ...settings }) {
    const [palette_a, palette_b, palette_c, palette_d] = palette;
    return {
        ...SHADER_DEFAULTS,
        ...settings,
        parameter: object.parameter,
        iterations: object.iterations,
        palette_a,
        palette_b,
        palette_c,
        palette_d,
        julia: object.julia ? [...object.julia, 1] : [0, 0, 0, 0],
        ...(shaderOf(object, view) === object.shader ? {} : object.closeUpUniforms(view)),
    };
}

/** The name of the shader for a `view` of `object`. */
export function shaderOf({ shader, closeUp }, { distance }) {
    return closeUp && distance < closeUp.below ? closeUp.shader : shader;
}
