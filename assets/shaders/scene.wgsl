// What all objects share: the camera, light and colors, and following rays to the surface. The object
// itself comes from one of the files in `objects`, which is appended to this one and provides
//
// - `map_full(p, max_dr)`, a `Sample` of the object at `p`, which is relative to the eye. Iterations
//   may stop once their derivative passes `max_dr`, more only add detail smaller than 1/max_dr.
// - `bounding_radius(margin)`, of a sphere around the origin that contains all of the surface.
//   `margin` covers the hit threshold.
//
// Objects should be about 1.2 in radius, which the haze, light and colors are made for.

struct VertexOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(2) uv: vec2<f32>,
};

// Must match the field order of `MandelbulbMaterial` in src/material.rs
struct SceneMaterial {
    resolution: vec2<f32>,
    parameter: f32,                 // what changes the object most, like the power of the Mandelbulb
    ray_steps: u32,
    iterations: u32,
    max_dist: f32,
    detail: f32,                    // hit threshold in pixels is 1/detail
    step_factor: f32,               // shortens steps for formulas that overestimate distance
    eye: vec3<f32>,                 // where the rays start
    surface_distance: f32,          // estimated distance from the eye to the surface
    view_size: f32,                 // about how much of the surface is in view, which colors and haze follow
    camera_rotation: vec4<f32>,     // quaternion (x, y, z, w)
    light_angle: f32,               // radians around the view direction, 0 is from the right
    background_glow_intensity: f32,
    color_scale: f32,               // stretches the gradient
    color_offset: f32,              // shifts the colors
    ao_strength: f32,
    rim_strength: f32,
    haze: f32,
    palette_a: vec3<f32>,           // cosine palette, see `palette`
    palette_b: vec3<f32>,
    palette_c: vec3<f32>,
    palette_d: vec3<f32>,
    julia: vec4<f32>,               // xyz is the constant, w > 0.5 enables julia mode
    supersampling: u32,             // 0=off, 1=2x2 SSAA
};

@group(2) @binding(0)
var<uniform> material: SceneMaterial;

// Set by `render_ray`: how far along the ray there is room for all rays of the same pixel
var<private> clear_until: f32;

const TAU: f32 = 6.28318;
const FOCAL_LENGTH: f32 = 1.5;
// Keeps the hit threshold above f32 precision right in front of the camera
const MIN_THRESHOLD: f32 = 1e-6;
// Rays step this much further than what is known to be free, and go back when it was too far
const OVERSTEP: f32 = 1.4;

// How many pixels a ray stands for, across. With more than one it only finds `clear_until`, for all
// of them. Only the web version changes this, see web/sample.wgsl.
var<private> ray_width: f32 = 1.0;
// Which way the current ray goes, for objects whose `reach` depends on it
var<private> ray_direction: vec3<f32>;

struct Sample {
    dist: f32,      // estimated distance to the surface
    reach: f32,     // how many times `dist` a ray can go without passing through the surface
    trap: f32,      // colors the overall shape
    fine: f32,      // colors only the folds about the size of the view
};

// Inigo Quilez's cosine palette function, makes nice smooth color gradients
// https://iquilezles.org/articles/palettes/
fn palette(t: f32) -> vec3<f32> {
    return material.palette_a + material.palette_b * cos(TAU * (material.palette_c * t + material.palette_d));
}

// Orbit traps, the smallest radius reached. `dr` tells how small the folds of an iteration are:
// ones too small to see are left out, and `fine` also leaves out ones much larger than the view.
struct Traps { trap: f32, fine: f32 };

fn update_traps(traps: Traps, r: f32, dr: f32, max_dr: f32) -> Traps {
    let small = r + 0.12 * max(0.0, log(9.0 * dr / max_dr));
    let large = 0.1 * max(0.0, -log(dr * material.view_size));
    return Traps(min(traps.trap, small), min(traps.fine, small + large));
}

// Rotate vector p by the inverse/conjugate of quaternion q
fn rotate_vector_inverse(p: vec3<f32>, q: vec4<f32>) -> vec3<f32> {
    let u = -q.xyz;
    return p + 2.0 * cross(u, cross(u, p) + q.w * p);
}

// Distance only, lets the compiler drop the orbit trap bookkeeping
fn map(p: vec3<f32>, max_dr: f32) -> f32 {
    return map_full(p, max_dr).dist;
}

// Surface normal using the tetrahedron technique: 4 SDF evaluations instead of the 6
// needed for central differences, sampled at the same distance from p
// see: https://iquilezles.org/articles/normalsSDF/
fn calculate_normal(p: vec3<f32>, threshold: f32) -> vec3<f32> {
    let h = threshold * 1.2;
    let max_dr = 20.0 / threshold;
    var gradient = vec3<f32>(0.0);
    // A loop, as compilers copy all of the formula to each place that calls it
    for (var i = 0u; i < 4u; i++) {
        let corner = 2.0 * vec3<f32>(vec3<u32>(((i + 3u) >> 1u) & 1u, (i >> 1u) & 1u, i & 1u)) - 1.0;
        gradient += corner * map(p + corner * h, max_dr) / h;
    }
    return select(-normalize(p), normalize(gradient), dot(gradient, gradient) > 0.0);
}

// How much open space there is above the surface, 0 to 1, measured at three sizes
fn openness(p: vec3<f32>, normal: vec3<f32>, t: f32) -> f32 {
    var offsets = t * vec3<f32>(0.02, 0.06, 0.16);
    var open = 0.0;
    for (var i = 0; i < 3; i++) {
        let offset = offsets[i];
        let room = map(p + normal * offset, 3.0 / offset) / (0.55 * offset);
        open += select(0.3, 0.4, i == 1) * clamp(room, 0.0, 1.0);
    }
    return open;
}

// 0 close to the surface, 1 when the whole fractal is in view
fn overview() -> f32 {
    return min(material.view_size, 1.0);
}

// What a ray sees behind the fractal: a halo around it from far away, ground and sky close up
fn background(rd: vec3<f32>) -> vec3<f32> {
    let up = normalize(material.eye);
    let halo = pow(clamp(-dot(up, rd), 0.0, 1.0), 12.0);
    let space = vec3<f32>(0.004, 0.004, 0.008) + vec3<f32>(0.02, 0.02, 0.05) * halo;

    let sky = smoothstep(0.25, 0.75, 0.5 + 0.5 * dot(up, rd));
    let air = mix(vec3<f32>(0.10, 0.075, 0.10), vec3<f32>(0.022, 0.026, 0.06), sky);

    return mix(air, space, smoothstep(0.1, 0.9, overview())) * material.background_glow_intensity;
}

fn shade(rd: vec3<f32>, t: f32, trap: f32, fine: f32, threshold: f32) -> vec3<f32> {
    let p = rd * t;
    let up = normalize(material.eye);
    let normal = calculate_normal(p, threshold);
    let open = openness(p, normal, t);
    let dark = 1.0 - open;

    // mostly colored by the folds in view, so close-ups get the full range of colors too
    let albedo = palette((0.35 * trap + 0.7 * fine + 0.15 * dark) * material.color_scale + material.color_offset);

    // the light moves with the camera, from slightly behind it
    let light_dir = normalize(rotate_vector_inverse(
        vec3<f32>(cos(material.light_angle), -sin(material.light_angle), -0.6),
        material.camera_rotation,
    ));

    // basic diffuse lighting based on angle to light
    let diff = max(dot(normal, light_dir), 0.0);

    // specular, see https://en.wikipedia.org/wiki/Blinn%E2%80%93Phong_reflection_model
    let half_vec = normalize(light_dir - rd);
    let spec = pow(max(dot(normal, half_vec), 0.0), 32.0);

    // rim lighting, edges perpendicular to view get a glow
    let rim = pow(1.0 - max(-dot(normal, rd), 0.0), 4.0);

    let ambient = albedo * (0.16 + 0.1 * dot(normal, up));
    let diffuse_light = albedo * diff * vec3<f32>(1.05, 0.95, 0.85);
    let specular_light = vec3<f32>(spec * 0.6 * open);
    let rim_light = vec3<f32>(0.0, 0.35, 0.7) * rim * material.rim_strength;

    let ao = clamp(1.0 - 0.8 * dark * material.ao_strength, 0.04, 1.0);
    let col = (ambient + diffuse_light + specular_light + rim_light) * ao;

    // haze that starts at a distance relative to the size of the view
    let away = t / (material.view_size * 9.0);
    let haze = 1.0 - 1.0 / (1.0 + pow(away * 0.35, 1.3) * material.haze);
    let max_haze = 1.0 - 0.75 * smoothstep(0.2, 0.9, overview());
    return mix(col, background(rd) * 1.6 + 0.004, min(haze, 0.93) * max_haze);
}

// A surface counts as hit once it is closer than the size of a pixel at that distance,
// so detail stays sharp when zooming in instead of being limited by a fixed threshold
fn hit_threshold(t: f32, pixel: f32) -> f32 {
    return max(t * pixel, min(MIN_THRESHOLD, 0.01 * material.surface_distance));
}

// Detail finer than the threshold can't change whether a ray hits
fn max_derivative(threshold: f32) -> f32 {
    return 0.7 / threshold;
}

// Moves a hit onto the threshold shell, so the surface does not depend on where the last
// step happened to land. `last_step` is the step that went from outside to inside, and the
// distances at both ends are in thresholds.
fn refine_hit(rd: vec3<f32>, t_hit: f32, last_step: f32, dist_outside: f32, dist_hit: f32, pixel: f32) -> f32 {
    var outside = vec2<f32>(t_hit - last_step, dist_outside);
    var inside = vec2<f32>(t_hit, max(dist_hit, 0.0));
    var t = t_hit;
    for (var i = 0; i < 8; i++) {
        // Assume the distance changes evenly between both ends, but always leave some of each side
        let share = (outside.y - 0.975) / max(outside.y - inside.y, 1e-6);
        t = mix(outside.x, inside.x, clamp(share, 0.02, 0.98));
        let threshold = hit_threshold(t, pixel);
        let dist = map(rd * t, 20.0 / threshold) / threshold;
        if (dist < 1.0 && dist > 0.95) { break; }
        // An end that stays counts as closer each time, or it could stay forever
        if (dist < 1.0) {
            inside = vec2<f32>(t, max(dist, 0.0));
            outside.y = mix(outside.y, 1.0, 0.5);
        } else {
            outside = vec2<f32>(t, dist);
            inside.y = mix(inside.y, 1.0, 0.5);
        }
    }
    return t;
}

fn shade_hit(rd: vec3<f32>, t: f32, pixel: f32) -> vec3<f32> {
    let threshold = hit_threshold(t, pixel);
    let hit = map_full(rd * t, max_derivative(threshold));
    return shade(rd, t, hit.trap, hit.fine, threshold);
}

// `start` is a distance that is known to be clear
fn render_ray(uv: vec2<f32>, start: f32) -> vec3<f32> {
    clear_until = 0.0;
    let rd = rotate_vector_inverse(normalize(vec3<f32>(uv, FOCAL_LENGTH)), material.camera_rotation);
    ray_direction = rd;
    let pixel = 2.0 / (material.resolution.y * FOCAL_LENGTH * material.detail);

    // Rays only need to be followed inside of the bounding sphere
    let eye_dist = length(material.eye);
    let bound = bounding_radius(0.02 + 4.0 * pixel * eye_dist);
    let b = dot(material.eye, rd);
    let discriminant = b * b - eye_dist * eye_dist + bound * bound;
    if (discriminant < 0.0) { return background(rd); }
    let end = min(sqrt(discriminant) - b, material.max_dist);
    var t = max(start, max(0.0, -b - sqrt(discriminant)));
    clear_until = t;
    var is_clear = true;

    // Rays for many pixels have to be sure
    var overstep = select(OVERSTEP, 1.0, ray_width > 1.0);
    var last_dist = 0.0;
    var last_step = 0.0;
    var last_thresholds = 1.0;

    for (var i = 0u; i < material.ray_steps && t < end; i++) {
        let threshold = hit_threshold(t, pixel);
        let here = map_full(rd * t, max_derivative(threshold));
        let dist = here.dist;

        // The surface may be in the gap between the free space around the last point and around
        // this one, go back to where the last point's ends
        if (overstep > 1.0 && last_step > last_dist + max(dist, 0.0) * here.reach) {
            t += last_dist - last_step;
            last_step = last_dist;
            overstep = 1.0;
            continue;
        }

        if (dist < threshold && ray_width == 1.0) {
            return shade_hit(rd, refine_hit(rd, t, last_step, last_thresholds, dist / threshold, pixel), pixel);
        }

        // Half the diagonal of the pixels, and some more as samples are shifted a bit
        is_clear = is_clear && dist * here.reach > (0.75 * ray_width + 1.25) * threshold * material.detail;
        if (is_clear) { clear_until = t; } else if (ray_width > 1.0) { break; }

        // Stop half a threshold short
        last_dist = (dist - 0.5 * threshold) * here.reach * material.step_factor;
        last_thresholds = dist / threshold;
        // Just above the surface, longer steps could miss thin parts of it
        last_step = last_dist * select(1.0, overstep, last_thresholds > 1.5);
        t += last_step;
    }

    // Rays that skim along the surface can run out of steps right next to it
    if (ray_width == 1.0 && t < end && last_dist < 30.0 * hit_threshold(t, pixel)) { return shade_hit(rd, t, pixel); }
    return background(rd);
}

@fragment
fn fragment(in: VertexOutput) -> @location(0) vec4<f32> {
    let aspect = material.resolution.x / material.resolution.y;

    var col: vec3<f32>;
    if (material.supersampling > 0u) {
        // quarter pixel offsets in uv space for 2x2 supersampling
        let q = 0.25 / material.resolution;
        let offsets = array<vec2<f32>, 4>(
            vec2<f32>(-q.x, -q.y),
            vec2<f32>( q.x, -q.y),
            vec2<f32>(-q.x,  q.y),
            vec2<f32>( q.x,  q.y)
        );

        var total = vec3<f32>(0.0);
        for (var i = 0; i < 4; i++) {
            var uv = (in.uv + offsets[i]) * 2.0 - 1.0;
            uv.x *= aspect;
            total += render_ray(uv, 0.0);
        }
        col = total * 0.25;
    } else {
        var uv = in.uv * 2.0 - 1.0;
        uv.x *= aspect;
        col = render_ray(uv, 0.0);
    }

    // Linear color, the sRGB render target applies the gamma correction
    return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
