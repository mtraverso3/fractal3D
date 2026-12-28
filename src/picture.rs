//! Draws the fractal into an image and only again when it changed. Raymarching it takes nearly
//! all of the time, so moving the mouse or using the settings should not repeat it.

use crate::material::{FractalMaterial, MandelbulbMaterial};
use bevy::camera::{RenderTarget, visibility::RenderLayers};
use bevy::image::ImageSampler;
use bevy::prelude::*;
use bevy::render::{
    ExtractSchedule, MainWorld, RenderApp,
    render_resource::{Extent3d, PipelineCache, TextureFormat},
};
use bevy::window::RequestRedraw;
use bevy_egui::{EguiGlobalSettings, PrimaryEguiContext};

/// Frames to draw after a change. A resized image only reaches its camera one frame later.
const FRAMES_PER_CHANGE: u32 = 2;

const WINDOW_LAYER: RenderLayers = RenderLayers::layer(1);

pub struct PicturePlugin;

impl Plugin for PicturePlugin {
    fn build(&self, app: &mut App) {
        app.init_resource::<PipelinesReady>()
            .add_systems(Startup, setup)
            .add_systems(PostUpdate, (fit_to_window, draw_when_changed).chain())
            .sub_app_mut(RenderApp)
            .add_systems(ExtractSchedule, update_pipelines_ready);
    }
}

/// Draws the fractal into the picture
#[derive(Component)]
struct FractalCamera;

/// Shows the picture in the window
#[derive(Component)]
struct Picture;

/// Whether every shader is compiled. Until then, draws leave out what is missing.
#[derive(Resource, Default)]
struct PipelinesReady(bool);

fn update_pipelines_ready(mut main_world: ResMut<MainWorld>, pipelines: Res<PipelineCache>) {
    main_world.resource_mut::<PipelinesReady>().0 = pipelines.waiting_pipelines().count() == 0;
}

fn physical_size(window: &Window) -> UVec2 {
    window.physical_size().max(UVec2::ONE)
}

fn setup(
    mut commands: Commands,
    mut egui_settings: ResMut<EguiGlobalSettings>,
    mut images: ResMut<Assets<Image>>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<MandelbulbMaterial>>,
    window: Single<&Window>,
) {
    let size = physical_size(&window);
    let mut image = Image::new_target_texture(size.x, size.y, TextureFormat::bevy_default());
    image.sampler = ImageSampler::nearest();
    let image = images.add(image);

    let material = materials.add(MandelbulbMaterial::new(size.as_vec2()));
    commands.insert_resource(FractalMaterial(material.clone()));

    // The whole image comes from the fullscreen quad's fragment shader, so multisampling
    // would only add render target memory and a resolve pass without changing any pixel
    commands.spawn((
        FractalCamera,
        Camera2d,
        Camera {
            order: -1,
            target: RenderTarget::Image(image.clone().into()),
            ..default()
        },
        Msaa::Off,
    ));
    commands.spawn((
        Mesh2d(meshes.add(Rectangle::default())),
        MeshMaterial2d(material),
        Transform::from_scale(size.as_vec2().extend(1.0)),
    ));

    egui_settings.auto_create_primary_context = false;
    commands.spawn((Camera2d, Msaa::Off, PrimaryEguiContext, WINDOW_LAYER));
    commands.spawn((
        Picture,
        Sprite {
            image,
            custom_size: Some(window.size()),
            ..default()
        },
        WINDOW_LAYER,
    ));
}

/// Keeps the picture and the shader's resolution at the size of the window, in real pixels
fn fit_to_window(
    window: Single<&Window>,
    fractal: Res<FractalMaterial>,
    mut picture: Single<&mut Sprite, With<Picture>>,
    mut quad: Single<&mut Transform, With<MeshMaterial2d<MandelbulbMaterial>>>,
    mut images: ResMut<Assets<Image>>,
    mut materials: ResMut<Assets<MandelbulbMaterial>>,
) {
    if picture.custom_size != Some(window.size()) {
        picture.custom_size = Some(window.size());
    }

    let size = physical_size(&window);
    let is_fitting = |image: &Image| image.size() == size;
    if images.get(&picture.image).is_none_or(is_fitting) {
        return;
    }
    if let Some(image) = images.get_mut(&picture.image) {
        image.resize(Extent3d {
            width: size.x,
            height: size.y,
            ..default()
        });
    }
    quad.scale = size.as_vec2().extend(1.0);
    fractal.edit(&mut materials, |mat| mat.resolution = size.as_vec2());
}

/// Turns the fractal's camera off while nothing changes
fn draw_when_changed(
    ready: Res<PipelinesReady>,
    fractal: Res<FractalMaterial>,
    materials: Res<Assets<MandelbulbMaterial>>,
    mut camera: Single<&mut Camera, With<FractalCamera>>,
    mut drawn: Local<Option<MandelbulbMaterial>>,
    mut frames_left: Local<u32>,
    mut redraw: MessageWriter<RequestRedraw>,
) {
    let current = materials.get(&fractal.0);
    if !ready.0 || current != drawn.as_ref() {
        *drawn = current.cloned();
        *frames_left = FRAMES_PER_CHANGE;
    }
    camera.is_active = *frames_left > 0;
    if camera.is_active {
        *frames_left -= 1;
        redraw.write(RequestRedraw);
    }
}
