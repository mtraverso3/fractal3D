// Replaces `start_orbit` of the Mandelbulb where the eye is very close to the surface.
//
// 32 bits can't tell neighboring points apart there. So the orbit of the eye comes with the
// uniforms, worked out in 64 bits by eye-orbit.js, and only the small offset of a point from it is
// followed here until it has grown large enough.
//
// For as long as that offset is tiny, it is also linear: a matrix takes a point through all of
// those iterations at once, so that views don't take longer the deeper they are.

// An iteration of the eye's orbit takes this many vectors:
// 0: position, distance from the z axis
// 1, 2, 3: columns of the matrix, and `dr`, `stretch`, `trap` of `Orbit`
// 4: `fine` of `Orbit`, how far from the eye the matrix is good enough
const EYE_STEP: u32 = 5u;
struct EyeOrbit {
    eye_steps: array<vec4<f32>, 320>,
    eye_step_count: u32,
};

@group(2) @binding(2)
var<uniform> eye_orbit: EyeOrbit;

// Offsets larger than this don't need the eye's orbit anymore. Angles are less precise than the
// rest, which would show as a seam where that ends.
const LARGE_OFFSET: f32 = 0.0005;
const LARGE_OFFSET_ANGLES: f32 = 0.1;

// The iteration that the last point started from. The next one is often close to it.
var<private> eye_start: u32;

// A complex number close to a known one, and the offset between the two
struct Near { value: vec2<f32>, offset: vec2<f32> };

fn near_square(a: Near) -> Near {
    return Near(complex_square(a.value), complex_multiply(2.0 * a.value + a.offset, a.offset));
}

fn near_multiply(a: Near, b: Near) -> Near {
    return Near(
        complex_multiply(a.value, b.value),
        complex_multiply(a.offset, b.value + b.offset) + complex_multiply(a.value, b.offset),
    );
}

fn near_power_whole(a: Near, n: u32) -> Near {
    var square = a;
    var result = Near(vec2<f32>(1.0, 0.0), vec2<f32>(0.0));
    for (var bits = n; bits > 1u; bits >>= 1u) {
        if ((bits & 1u) != 0u) { result = near_multiply(result, square); }
        square = near_square(square);
    }
    return near_multiply(result, square);
}

// Angles go from -pi to pi, and the shape has a seam there when the power isn't a whole number
fn near_power(a: Near, power: f32) -> Near {
    let angle = power * atan2(a.value.y, a.value.x);
    let value = pow(length(a.value), power) * vec2<f32>(cos(angle), sin(angle));

    // (1 + e)^power - 1, by series for small e as 1 + e would lose most digits
    let e = complex_multiply(a.offset, vec2<f32>(a.value.x, -a.value.y)) / dot(a.value, a.value);
    let e2 = complex_square(e);
    var log_ratio = e - e2 / 2.0 + complex_multiply(e2, e / 3.0 - e2 / 4.0);
    if (dot(e, e) > 1e-3) {
        log_ratio = vec2<f32>(0.5 * log(max(1.0 + 2.0 * e.x + dot(e, e), 1e-30)), atan2(e.y, 1.0 + e.x));
    }
    let end = a.value + a.offset;
    if (end.x < 0.0 && end.y * a.value.y < 0.0) { log_ratio.y += sign(end.y) * TAU; }
    let x = power * log_ratio;
    let x2 = complex_square(x);
    var change = x + x2 / 2.0 + complex_multiply(x2, x / 6.0 + x2 / 24.0);
    if (dot(x, x) > 3e-3) { change = exp(x.x) * vec2<f32>(cos(x.y), sin(x.y)) - vec2<f32>(1.0, 0.0); }
    return Near(value, complex_multiply(value, change));
}

fn near_raised(a: Near) -> Near {
    let power = material.parameter;
    if (power == 8.0) { return near_square(near_square(near_square(a))); }
    if (power == floor(power)) { return near_power_whole(a, u32(power)); }
    return near_power(a, power);
}

fn eye_reach(i: u32) -> f32 {
    return eye_orbit.eye_steps[i * EYE_STEP + 4u].y;
}

// Skips the iterations that p, which is relative to the eye, shares with the eye
fn start_orbit(p: vec3<f32>, max_dr: f32) -> Orbit {
    let last = eye_orbit.eye_step_count - 1u;
    let far = length(p);
    var i = min(eye_start, last);
    while (i > 0u && far > eye_reach(i)) { i--; }
    while (i < last && far <= eye_reach(i + 1u)) { i++; }
    eye_start = i;

    var at = i * EYE_STEP;
    let x = eye_orbit.eye_steps[at + 1u];
    let y = eye_orbit.eye_steps[at + 2u];
    let z = eye_orbit.eye_steps[at + 3u];
    var offset = x.xyz * p.x + y.xyz * p.y + z.xyz * p.z;
    let traps = Traps(z.w, eye_orbit.eye_steps[at + 4u].x);
    var orbit = Orbit(eye_orbit.eye_steps[at].xyz + offset, x.w, y.w, traps);
    let added = select(p, vec3<f32>(0.0), material.julia.w > 0.5);

    let large = select(LARGE_OFFSET_ANGLES, LARGE_OFFSET, material.parameter == floor(material.parameter));

    for (; i < last && dot(offset, offset) < large * large; i++) {
        let r = length(orbit.z);
        // The iterations that follow stop here too
        if (r > BAILOUT || orbit.dr > max_dr) { break; }
        orbit.traps = update_traps(orbit.traps, r, orbit.dr, max_dr);

        let known = eye_orbit.eye_steps[i * EYE_STEP];
        let rho = max(length(orbit.z.xy), 1e-20);
        let away = dot(offset.xy, 2.0 * known.xy + offset.xy) / (rho + known.w);
        let theta = near_raised(Near(known.zw, vec2<f32>(offset.z, away)));
        let phi = near_raised(Near(known.xy / known.w, (offset.xy * known.w - known.xy * away) / (rho * known.w)));

        let r_pow = pow(r, material.parameter - 1.0);
        orbit.dr = r_pow * material.parameter * orbit.dr + 1.0;
        orbit.stretch *= mean_stretch((theta.value.y + theta.offset.y) / max(r_pow * rho, 1e-30));
        offset = vec3<f32>(
            theta.offset.y * (phi.value + phi.offset) + theta.value.y * phi.offset,
            theta.offset.x,
        ) + added;
        orbit.z = eye_orbit.eye_steps[(i + 1u) * EYE_STEP].xyz + offset;
    }
    return orbit;
}
