// The build adds this to each shader of assets/shaders

// The first sample of the same view, with `clear_until` as alpha. A single pixel of 0 for none.
@group(2) @binding(1)
var first: texture_2d<f32>;

// One of several samples per pixel. Later ones start where the ray of the first one had room left
@fragment
fn fragment_sample(in: VertexOutput) -> @location(0) vec4<f32> {
    let pixel = min(vec2<u32>(in.clip_position.xy), textureDimensions(first) - 1u);
    let start = textureLoad(first, pixel, 0).a;
    let aspect = material.resolution.x / material.resolution.y;
    let col = render_ray((in.uv * 2.0 - 1.0) * vec2<f32>(aspect, 1.0), start);
    // a bit less, as the image may round it up
    return vec4<f32>(max(col, vec3<f32>(0.0)), 0.999 * clear_until);
}
