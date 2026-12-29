// Replaces `start_orbit` of the Mandelbox where the eye is very close to the surface. Like for the
// Mandelbulb, see there, points are followed by their small offset from the orbit of the eye, which
// box-orbit.js works out in 64 bits, and a matrix skips the iterations where nothing but a turn and
// a stretch tells the two apart.

// An iteration of the eye's orbit takes this many vectors:
// 0: position, how far from the eye the matrix is good enough
// 1: how far the position is inside of the box's sides, `dr` of `Orbit`
// 2, 3, 4: rows of the matrix, the first two with `trap` and `fine` of `Orbit`
// 5: how far the square of the folded position's length is from those of the two spheres
const EYE_STEP: u32 = 6u;
struct EyeOrbit {
    eye_steps: array<vec4<f32>, 768>,
    eye_step_count: u32,
};

@group(2) @binding(2)
var<uniform> eye_orbit: EyeOrbit;

// Offsets larger than this don't need the eye's orbit anymore
const LARGE_OFFSET: f32 = 0.02;

// The iteration that the last point started from. The next one is often close to it.
var<private> eye_start: u32;

fn eye_reach(i: u32) -> f32 {
    return eye_orbit.eye_steps[i * EYE_STEP].w;
}

// Skips the iterations that p, which is relative to the eye, shares with the eye
fn start_orbit(p: vec3<f32>, unit: f32, max_dr: f32) -> Orbit {
    let last = eye_orbit.eye_step_count - 1u;
    let far = length(p);
    var i = min(eye_start, last);
    while (i > 0u && far > eye_reach(i)) { i--; }
    while (i < last && far <= eye_reach(i + 1u)) { i++; }
    eye_start = i;

    let at = i * EYE_STEP;
    let x = eye_orbit.eye_steps[at + 2u];
    let y = eye_orbit.eye_steps[at + 3u];
    let z = eye_orbit.eye_steps[at + 4u];
    var offset = vec3<f32>(dot(x.xyz, p), dot(y.xyz, p), dot(z.xyz, p));
    var dr = eye_orbit.eye_steps[at + 1u].w;
    var traps = Traps(x.w, y.w);

    for (; i < last && dot(offset, offset) < LARGE_OFFSET * LARGE_OFFSET; i++) {
        // The iterations that follow stop here too
        if (dr > EXTRA_DETAIL * max_dr) { break; }
        let step = i * EYE_STEP;
        let known = eye_orbit.eye_steps[step].xyz;
        let gap = eye_orbit.eye_steps[step + 1u].xyz;
        let beyond = eye_orbit.eye_steps[step + 5u].xy;

        // The box: an offset can cross a side, which is where the gap changes its sign
        let side = select(vec3<f32>(-1.0), vec3<f32>(1.0), known >= vec3<f32>(0.0));
        offset = side * (abs(gap) - abs(gap - side * offset));
        let folded = clamp(known, vec3<f32>(-1.0), vec3<f32>(1.0)) * 2.0 - known;

        // The spheres, where the square of the length is limited to be between theirs
        let r2 = dot(folded, folded);
        let limited = clamp(r2, 0.25, 1.0);
        let change = clamp(
            dot(2.0 * folded + offset, offset) + min(beyond.x, 0.0) + max(beyond.y, 0.0),
            -clamp(beyond.x, 0.0, 0.75),
            clamp(-beyond.y, 0.0, 0.75),
        );
        let growth = material.parameter / (limited + change);
        traps = update_traps(traps, length(folded + offset), dr, max_dr);
        offset = growth * (offset - folded * change / limited) + p * unit;
        dr = dr * abs(growth) + 1.0;
    }
    return Orbit(eye_orbit.eye_steps[i * EYE_STEP].xyz + offset, dr, traps);
}
