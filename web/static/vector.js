export const add = (a, b, scale = 1) => [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
export const subtract = (a, b) => add(a, b, -1);
export const scaled = (a, scale) => [a[0] * scale, a[1] * scale, a[2] * scale];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
// Math.hypot takes many times as long
export const length = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const normalized = (a) => scaled(a, 1 / (length(a) || 1));
export const mix = (a, b, share) => add(scaled(a, 1 - share), b, share);

/** `v` turned by `angle` around the unit vector `axis`. */
export const turned = (v, axis, angle) => add(
    add(scaled(v, Math.cos(angle)), cross(axis, v), Math.sin(angle)),
    axis,
    dot(axis, v) * (1 - Math.cos(angle)),
);

export const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

export function smoothstep(from, to, x) {
    const t = clamp((x - from) / (to - from), 0, 1);
    return t * t * (3 - 2 * t);
}

/** Unit vectors spread evenly over all directions. */
export const DIRECTIONS = Array.from({ length: 160 }, (_, i) => {
    const z = 1 - (2 * i + 1) / 160;
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    const r = Math.sqrt(1 - z * z);
    return [r * Math.cos(angle), r * Math.sin(angle), z];
});
