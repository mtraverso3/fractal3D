// The Mandelbox, see scene.wgsl for what this provides. `material.parameter` is its scale, which
// is above 1 or below -1.
//
// Each iteration folds space at the sides of a box, then at a sphere, scales it and adds the
// sample point. Boxes are of different sizes for each scale, here all are made equally large.

// Half of the box's width
const HALF_WIDTH: f32 = 0.72;
// Points this far out of `Orbits` have escaped. More would take iterations without a better
// estimate, as that is exact for the folds that are left.
const ESCAPED: f32 = 2.0;
// Folds much smaller than what is visible still shape what is left of the box
const EXTRA_DETAIL: f32 = 3.0;
// Orbits reach further than those of the Mandelbulb, this makes the colors change as slowly
const COLORS: f32 = 0.8;

// Half of the box's width before it is resized
fn natural_half_width(scale: f32) -> f32 {
    return select(2.0, 2.0 * (scale + 1.0) / (scale - 1.0), scale > 0.0);
}

// Where the iterations of a point are
struct Orbit { z: vec3<f32>, dr: f32, traps: Traps };

// Very close to the surface, the web version starts from web/close-ups/mandelbox.wgsl instead
#ifndef CLOSE_UP
// Where the iterations start for p, which is relative to the eye. `unit` is how many times larger
// the box is before it is resized.
fn start_orbit(p: vec3<f32>, unit: f32, max_dr: f32) -> Orbit {
    return Orbit((material.eye + p) * unit, 1.0, Traps(1e20, 1e20));
}
#endif

fn map_full(p: vec3<f32>, max_dr: f32) -> Sample {
    let scale = material.parameter;
    let unit = natural_half_width(scale) / HALF_WIDTH;
    let c = (material.eye + p) * unit;

    // Orbits of c that never leave stay inside of this box, and all others leave it for good. So
    // the distance to it is never too long, however few iterations it is taken after.
    let center = c / (scale + 1.0);
    let half_width = 2.0 * abs(scale) / (abs(scale) - 1.0);
    // how fast the center moves with the sample point
    let drift = 1.0 / abs(scale + 1.0);

    let start = start_orbit(p, unit, max_dr);
    var z = start.z;
    var dr = start.dr;
    var traps = start.traps;
    var dist = 0.0;

    for (var i = 0u; i < material.iterations; i++) {
        let gap = abs(z - center) - half_width;
        if (max(gap.x, max(gap.y, gap.z)) > ESCAPED) {
            dist = length(max(gap, vec3<f32>(0.0))) / ((dr + drift) * unit);
            break;
        }
        if (dr > EXTRA_DETAIL * max_dr) { break; }

        let folded = clamp(z, vec3<f32>(-1.0), vec3<f32>(1.0)) * 2.0 - z;
        let r2 = dot(folded, folded);
        traps = update_traps(traps, sqrt(r2), dr, max_dr);
        // 4 inside of the smaller sphere, at half of the radius
        let growth = scale / clamp(r2, 0.25, 1.0);
        z = folded * growth + c;
        dr = dr * abs(growth) + 1.0;
    }

    // The estimate can be a little too long at negative scales, and is on the short side at others
    let reach = select(0.9, 1.3, scale > 0.0);
    return Sample(dist, reach, COLORS * traps.trap, COLORS * traps.fine);
}

fn bounding_radius(margin: f32) -> f32 {
    return sqrt(3.0) * HALF_WIDTH + margin;
}
