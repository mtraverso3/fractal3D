# fractal3D

A simple real-time ray-marched Mandelbulb fractal renderer using Rust and gpu fragment shaders.
The web version also has the Mandelbox.

## Requirements

- Rust toolchain (stable)
- A GPU and drivers supported by wgpu

## Build and run

1. Install rustup (https://rustup.rs/), then: `rustup install stable`
2. Build and run (development): `cargo run`
3. Build and run (optimized, recommended): `cargo run --release`

## Web version

The page at [fractal.mtraverso.net](https://fractal.mtraverso.net) uses the same shader with WebGL2 and plain JavaScript.

1. Install naga, which translates the shader: `cargo install naga-cli`
2. Build into `dist/`: `bash web/build.sh`
3. Serve `dist/` with any static file server, for example `python3 -m http.server -d dist`

## Notable files
- `src/main.rs` — shader setup/bootstrap code
- `web/static/` — web page
- `assets/shaders/scene.wgsl` — shader code that all objects share
- `assets/shaders/objects/` — the formula of each object
- `web/close-ups/` — what replaces parts of them very close to the surface, on the web page
- `example/` — example outputs

## Example Output
![Mandelbulb Render](./example/mandelbulb.png)
![Mandelbulb Render Video](./example/mandelbulb.gif)
