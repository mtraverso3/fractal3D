// The build adds this to the shader of each object

// An image whose alpha tells how far rays can skip ahead, as `pack_distance` has it: the same view
// with one ray for each block of pixels, or its first sample. A single pixel of 0 for none.
@group(2) @binding(1)
var ahead: texture_2d<f32>;

struct Pass {
    ray_width: f32,         // like in scene.wgsl
    ahead_share: f32,       // the size of `ahead` as a share of this image
};

@group(2) @binding(3)
var<uniform> drawing: Pass;

// Distances go from 1e-11 to 4, but the image has 16 bit numbers. These keep 3 digits of any of them.
fn pack_distance(t: f32) -> f32 {
    // a bit less, as the image may round it up
    return 0.999 * pow(t / material.surface_distance, 0.25);
}

fn unpack_distance(packed: f32) -> f32 {
    let squared = packed * packed;
    return squared * squared * material.surface_distance;
}

// One of several samples per pixel
@fragment
fn fragment_sample(in: VertexOutput) -> @location(0) vec4<f32> {
    let pixel = min(vec2<u32>(in.clip_position.xy * drawing.ahead_share), textureDimensions(ahead) - 1u);
    let start = unpack_distance(textureLoad(ahead, pixel, 0).a);
    ray_width = drawing.ray_width;

    let aspect = material.resolution.x / material.resolution.y;
    let col = render_ray((in.uv * 2.0 - 1.0) * vec2<f32>(aspect, 1.0), start);
    return vec4<f32>(max(col, vec3<f32>(0.0)), pack_distance(clear_until));
}
