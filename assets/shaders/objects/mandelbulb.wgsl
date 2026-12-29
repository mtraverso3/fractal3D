// The Mandelbulb and its Julia shapes, see scene.wgsl for what this provides

// Every point further than this from the origin escapes on the first iteration of
// `sd_mandelbulb`, so the fractal surface lies entirely inside this radius
const BAILOUT: f32 = 2.0;
// The estimate is about half of the real distance or less, see `Sample.reach`
const REACH: f32 = 1.4;

// `dr` assumes that an iteration stretches space equally in all directions. It stretches it around
// the z axis by `sin(power * theta) / sin(theta)` times as much, often far more near the poles, and
// rays would jump through thin folds there. `stretch` is the product of the mean squares of that
// over the three directions, and the length of `along` how much it is in the direction of the ray.
// The surface itself still follows `dr` alone.
fn mean_stretch(around: f32) -> f32 {
    return (2.0 + around * around) / 3.0;
}

// `along` after an iteration, in proportion to how much that grows `dr`. `xy` is the direction of
// z from the axis, `rho` far. The iteration turns z to `theta` from the axis and `phi` around it,
// both as (cos, sin).
fn turn(along: vec3<f32>, z: vec3<f32>, r: f32, rho: f32, xy: vec2<f32>, theta: vec2<f32>, phi: vec2<f32>, around: f32) -> vec3<f32> {
    let out = dot(along.xy, xy);
    let up = vec2<f32>(along.z * z.z + out * rho, out * z.z - along.z * rho) / max(r, 1e-30);
    let turned = complex_multiply(up, theta);
    let aside = (along.y * xy.x - along.x * xy.y) * around;
    return vec3<f32>(turned.y * phi + aside * vec2<f32>(-phi.y, phi.x), turned.x);
}

// Goes mostly by `along`, which lets rays follow long ridges quickly. Going only by that would miss
// folds that a ray just gets close to, and rays for many pixels have to be sure.
fn reach(stretch: f32, along: vec3<f32>) -> f32 {
    let all = clamp(stretch, 1.0, 1e30);
    let squared = select(clamp(dot(along, along), 1.0, all), all, ray_width > 1.0);
    return REACH * max(exp2(-0.4 * log2(squared) - 0.1 * log2(all)), 1e-4);
}

// The part of `along` that adding the point itself brings in
fn added_direction() -> vec3<f32> {
    return select(ray_direction, vec3<f32>(0.0), material.julia.w > 0.5);
}

fn complex_square(a: vec2<f32>) -> vec2<f32> {
    return vec2<f32>(a.x * a.x - a.y * a.y, 2.0 * a.x * a.y);
}

fn complex_multiply(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
    return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

// `a` to the power of `n`, up to 16
fn complex_power(a: vec2<f32>, n: u32) -> vec2<f32> {
    let a2 = complex_square(a);
    let a4 = complex_square(a2);
    let a8 = complex_square(a4);
    if (n == 16u) { return complex_square(a8); }
    var result = select(vec2<f32>(1.0, 0.0), a, (n & 1u) != 0u);
    if ((n & 2u) != 0u) { result = complex_multiply(result, a2); }
    if ((n & 4u) != 0u) { result = complex_multiply(result, a4); }
    if ((n & 8u) != 0u) { result = complex_multiply(result, a8); }
    return result;
}

// Where the iterations of a point are
struct Orbit { z: vec3<f32>, dr: f32, stretch: f32, along: vec3<f32>, traps: Traps };

// Very close to the surface, the web version starts from web/close-ups/mandelbulb.wgsl instead
#ifndef CLOSE_UP
// Where the iterations start for p, which is relative to the eye
fn start_orbit(p: vec3<f32>, max_dr: f32) -> Orbit {
    return Orbit(material.eye + p, 1.0, 1.0, ray_direction, Traps(1e20, 1e20));
}
#endif

// `map_full` for power 8, without any trigonometry. Multiplying an angle by 8 is the same
// as squaring a complex number at that angle three times.
fn sd_mandelbulb_8(start: Orbit, c: vec3<f32>, max_dr: f32) -> Sample {
    var z = start.z;
    var dr = start.dr;
    var r = 0.0;
    var stretch = start.stretch;
    var along = start.along;
    var traps = start.traps;

    for (var i = 0u; i < material.iterations; i++) {
        r = length(z);
        traps = update_traps(traps, r, dr, max_dr);
        if (r > BAILOUT || dr > max_dr) { break; }

        let r2 = r * r;
        let r7 = r2 * r2 * r2 * r;
        let grown = 8.0 * r7 * dr;
        dr = grown + 1.0;

        let rho = length(z.xy);
        // on the axis phi is undefined, use 0 like atan2 does
        let xy = select(vec2<f32>(1.0, 0.0), z.xy / rho, rho > 0.0);
        let theta = complex_square(complex_square(complex_square(vec2<f32>(z.z, rho)))); // r^8 * (cos, sin)
        let phi = complex_square(complex_square(complex_square(xy)));                    // (cos, sin)
        let around = theta.y / max(r7 * rho, 1e-30);
        stretch *= mean_stretch(around);
        along = (grown * turn(along, z, r, rho, xy, theta / max(r7 * r, 1e-30), phi, around) + added_direction()) / dr;
        z = vec3<f32>(theta.y * phi, theta.x) + c;
    }

    return Sample(0.5 * log(r) * r / dr, reach(stretch, along), traps.trap, traps.fine);
}

// `map_full` for the other whole powers up to 16, also without trigonometry
fn sd_mandelbulb_whole(start: Orbit, c: vec3<f32>, max_dr: f32) -> Sample {
    let power = material.parameter;
    let n = u32(power);
    var z = start.z;
    var dr = start.dr;
    var r = 0.0;
    var stretch = start.stretch;
    var along = start.along;
    var traps = start.traps;

    for (var i = 0u; i < material.iterations; i++) {
        r = length(z);
        traps = update_traps(traps, r, dr, max_dr);
        if (r > BAILOUT || dr > max_dr) { break; }

        let r_pow = pow(r, power - 1.0);
        let grown = r_pow * power * dr;
        dr = grown + 1.0;

        let rho = length(z.xy);
        let xy = select(vec2<f32>(1.0, 0.0), z.xy / rho, rho > 0.0);
        let theta = complex_power(vec2<f32>(z.z, rho) / max(r, 1e-30), n); // (cos, sin)
        let phi = complex_power(xy, n);                                    // (cos, sin)
        let around = theta.y * r / max(rho, 1e-30);
        stretch *= mean_stretch(around);
        along = (grown * turn(along, z, r, rho, xy, theta, phi, around) + added_direction()) / dr;
        z = r_pow * r * vec3<f32>(theta.y * phi, theta.x) + c;
    }

    return Sample(0.5 * log(r) * r / dr, reach(stretch, along), traps.trap, traps.fine);
}

// The Mandelbulb at p, which is relative to the eye
fn map_full(p: vec3<f32>, max_dr: f32) -> Sample {
    let power = material.parameter;
    // julia mode adds a fixed constant instead of the sample point
    let c = select(material.eye + p, material.julia.xyz, material.julia.w > 0.5);
    let start = start_orbit(p, max_dr);

    if (power == 8.0) { return sd_mandelbulb_8(start, c, max_dr); }
    if (power == floor(power) && power <= 16.0) { return sd_mandelbulb_whole(start, c, max_dr); }

    var z = start.z;
    var dr = start.dr;
    var r = 0.0;
    var stretch = start.stretch;
    var along = start.along;
    var traps = start.traps;

    for (var i = 0u; i < material.iterations; i++) {
        r = length(z);
        traps = update_traps(traps, r, dr, max_dr);
        if (r > BAILOUT || dr > max_dr) { break; }

        // convert to polar, then scale and rotate the angles. atan2 rather than acos(z / r),
        // which loses all precision near the poles where z / r rounds to 1
        let rho = length(z.xy);
        let xy = select(vec2<f32>(1.0, 0.0), z.xy / rho, rho > 0.0);
        let theta_angle = atan2(rho, z.z) * power;
        let phi_angle = atan2(z.y, z.x) * power;
        let theta = vec2<f32>(cos(theta_angle), sin(theta_angle));
        let phi = vec2<f32>(cos(phi_angle), sin(phi_angle));

        // r^(power-1) is shared by the derivative and the new radius, saving a pow per iteration
        let r_pow = pow(r, power - 1.0);
        let grown = r_pow * power * dr;
        dr = grown + 1.0;
        let zr = r_pow * r;

        // convert back to cartesian and add the constant
        let around = theta.y * r / max(rho, 1e-30);
        stretch *= mean_stretch(around);
        along = (grown * turn(along, z, r, rho, xy, theta, phi, around) + added_direction()) / dr;
        z = zr * vec3<f32>(theta.y * phi, theta.x) + c;
    }

    // formula for distance estimation
    return Sample(0.5 * log(r) * r / dr, reach(stretch, along), traps.trap, traps.fine);
}

// Radius around the origin that contains the whole surface, everything further out escapes. For
// the Mandelbulb that is where r^(power-1) > 2, as adding the sample point can't shrink the orbit
// from there on, and for julia shapes where the first iteration ends up outside of BAILOUT.
// `margin` covers the hit threshold.
fn bounding_radius(margin: f32) -> f32 {
    // with very few iterations the estimate is still tiny well outside of it
    if (material.parameter <= 2.0 || material.iterations < 3u) { return BAILOUT; }
    let mandelbulb = pow(2.0, 1.0 / (material.parameter - 1.0));
    let julia = pow(BAILOUT + length(material.julia.xyz), 1.0 / material.parameter);
    return min(select(mandelbulb, julia, material.julia.w > 0.5) + margin, BAILOUT);
}
