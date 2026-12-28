use bevy::{
    asset::uuid_handle,
    prelude::*,
    reflect::TypePath,
    render::render_resource::{AsBindGroup, ShaderType},
    shader::ShaderRef,
    sprite_render::{Material2d, Material2dPlugin},
};

const SHADER: Handle<Shader> = uuid_handle!("2f1c7f0e-6f0b-4f43-9d0a-5b8f3c1e7a92");

pub struct MaterialPlugin;

impl Plugin for MaterialPlugin {
    fn build(&self, app: &mut App) {
        // Built into the binary, so that it also runs outside of the repository
        let source = concat!(
            include_str!("../assets/shaders/scene.wgsl"),
            include_str!("../assets/shaders/objects/mandelbulb.wgsl"),
        );
        let shader = Shader::from_wgsl(source, "assets/shaders/objects/mandelbulb.wgsl");
        app.world_mut()
            .resource_mut::<Assets<Shader>>()
            .insert(&SHADER, shader)
            .expect("the handle has a fixed id");
        app.add_plugins(Material2dPlugin::<MandelbulbMaterial>::default());
    }
}

/// Cosine palette `a + b * cos(TAU * (c * t + d))`, see https://iquilezles.org/articles/palettes/
#[derive(ShaderType, Clone, Copy, PartialEq)]
pub struct Palette {
    a: Vec3,
    b: Vec3,
    c: Vec3,
    d: Vec3,
}

/// Palettes to choose from, with their display names
pub const PALETTES: [(&str, Palette); 3] = [
    (
        "Standard",
        Palette {
            a: Vec3::splat(0.5),
            b: Vec3::splat(0.5),
            c: Vec3::ONE,
            d: Vec3::new(0.263, 0.416, 0.557),
        },
    ),
    (
        "Fire (Red/Yellow)",
        Palette {
            a: Vec3::new(0.5, 0.5, 0.0),
            b: Vec3::new(0.5, 0.5, 0.0),
            c: Vec3::new(0.1, 0.5, 0.0),
            d: Vec3::ZERO,
        },
    ),
    (
        "Neon (Purple/Green)",
        Palette {
            a: Vec3::splat(0.5),
            b: Vec3::splat(0.5),
            c: Vec3::new(2.0, 1.0, 0.0),
            d: Vec3::new(0.5, 0.2, 0.25),
        },
    ),
];

/// Uniforms for the raymarching shader. Field order must match the WGSL struct.
#[derive(Asset, TypePath, AsBindGroup, Clone, PartialEq)]
pub struct MandelbulbMaterial {
    #[uniform(0)]
    pub resolution: Vec2,
    /// The shader's `parameter`
    #[uniform(0)]
    pub power: f32,
    #[uniform(0)]
    pub ray_steps: u32,
    #[uniform(0)]
    pub iterations: u32,
    #[uniform(0)]
    pub max_dist: f32,
    /// Hit threshold in pixels is `1 / detail`
    #[uniform(0)]
    pub detail: f32,
    /// Scales every raymarching step, below 1 for formulas that overestimate distance
    #[uniform(0)]
    pub step_factor: f32,
    /// Where the rays start, derived from the camera by `update_view`
    #[uniform(0)]
    eye: Vec3,
    /// Estimated distance from `eye` to the surface, derived from the camera by `update_view`
    #[uniform(0)]
    surface_distance: f32,
    /// About how much of the surface is in view, derived from `surface_distance`
    #[uniform(0)]
    view_size: f32,
    /// Distance of the eye from `camera_position`, the point it turns around
    pub camera_zoom: f32,
    pub camera_position: Vec3,
    /// Quaternion stored as a `Vec4` so it maps directly onto a WGSL `vec4<f32>`
    #[uniform(0)]
    pub camera_rotation: Vec4,
    /// Radians around the view direction, 0 is from the right
    #[uniform(0)]
    pub light_angle: f32,
    #[uniform(0)]
    pub background_glow_intensity: f32,
    #[uniform(0)]
    pub color_scale: f32,
    #[uniform(0)]
    pub color_offset: f32,
    #[uniform(0)]
    pub ao_strength: f32,
    #[uniform(0)]
    pub rim_strength: f32,
    #[uniform(0)]
    pub haze: f32,
    /// Followed by a `Vec4`, so its layout matches the shader's separate `palette_a` to `palette_d`
    #[uniform(0)]
    pub palette: Palette,
    /// xyz is the julia constant, w > 0.5 enables julia mode
    #[uniform(0)]
    pub julia: Vec4,
    #[uniform(0)]
    pub supersampling_enabled: u32,
}

impl MandelbulbMaterial {
    pub fn new(resolution: Vec2) -> Self {
        let mut material = Self {
            resolution,
            power: 8.0,
            ray_steps: 220,
            iterations: 40,
            max_dist: 20.0,
            detail: 1.0,
            step_factor: 1.0,
            eye: Vec3::ZERO,
            surface_distance: 0.0,
            view_size: 0.0,
            camera_zoom: 2.5,
            camera_position: Vec3::ZERO,
            camera_rotation: Vec4::from(Quat::IDENTITY),
            palette: PALETTES[0].1,
            light_angle: 50.0_f32.to_radians(),
            background_glow_intensity: 1.0,
            color_scale: 1.05,
            color_offset: 0.93,
            ao_strength: 1.2,
            rim_strength: 0.25,
            haze: 0.6,
            julia: Vec4::new(0.35, 0.35, -0.35, 0.0),
            supersampling_enabled: 0,
        };
        material.update_view();
        material
    }

    /// Recomputes the values the shader needs from the camera and the fractal's shape
    fn update_view(&mut self) {
        self.eye = self.eye();
        self.surface_distance = self.distance(self.eye);
        self.view_size = (2.5 * self.surface_distance).clamp(1e-6, 1.5);
    }

    pub fn rotation(&self) -> Quat {
        Quat::from_vec4(self.camera_rotation)
    }

    /// Applies `delta` on top of the current camera rotation
    pub fn rotate(&mut self, delta: Quat) {
        self.camera_rotation = Vec4::from((delta * self.rotation()).normalize());
    }

    /// Position of the camera in world space
    pub fn eye(&self) -> Vec3 {
        self.camera_position + self.rotation().inverse() * Vec3::new(0.0, 0.0, -self.camera_zoom)
    }

    /// Estimated distance from `p` to the fractal surface, the same estimate the shader marches with
    pub fn distance(&self, p: Vec3) -> f32 {
        const BAILOUT: f32 = 2.0;
        let c = if self.julia.w > 0.5 {
            self.julia.xyz()
        } else {
            p
        };

        let mut z = p;
        let mut dr = 1.0;
        let mut r = 0.0;
        for _ in 0..self.iterations {
            r = z.length();
            if r > BAILOUT {
                break;
            }
            let theta = z.xy().length().atan2(z.z) * self.power;
            let phi = z.y.atan2(z.x) * self.power;
            let r_pow = r.powf(self.power - 1.0);
            dr = r_pow * self.power * dr + 1.0;
            z = r_pow
                * r
                * Vec3::new(
                    theta.sin() * phi.cos(),
                    theta.sin() * phi.sin(),
                    theta.cos(),
                )
                + c;
        }

        if r == 0.0 {
            return 0.0;
        }
        (0.5 * r.ln() * r / dr).max(0.0)
    }
}

impl Material2d for MandelbulbMaterial {
    fn fragment_shader() -> ShaderRef {
        SHADER.into()
    }
}

/// Handle to the single fractal material drawn on the fullscreen quad
#[derive(Resource)]
pub struct FractalMaterial(pub Handle<MandelbulbMaterial>);

impl FractalMaterial {
    /// Runs `edit` on a copy of the material and only writes it back if something changed.
    ///
    /// Mutable access to an asset marks it as modified, which makes Bevy re-upload the
    /// uniforms and rebuild the bind group, so untouched frames should not take it.
    pub fn edit(
        &self,
        materials: &mut Assets<MandelbulbMaterial>,
        edit: impl FnOnce(&mut MandelbulbMaterial),
    ) {
        let Some(current) = materials.get(&self.0) else {
            return;
        };
        let mut edited = current.clone();
        edit(&mut edited);
        edited.update_view();
        if edited != *current
            && let Some(material) = materials.get_mut(&self.0)
        {
            *material = edited;
        }
    }
}
