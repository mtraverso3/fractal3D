mod controls;
mod material;
mod picture;
mod ui;

use bevy::input::common_conditions::input_pressed;
use bevy::prelude::*;
use bevy_egui::{EguiPlugin, EguiPrimaryContextPass, input::egui_wants_any_pointer_input};
use controls::{RenderLoop, SimSettings};
use material::MaterialPlugin;
use picture::PicturePlugin;

fn main() {
    App::new()
        .add_plugins((
            DefaultPlugins.set(WindowPlugin {
                primary_window: Some(primary_window()),
                ..default()
            }),
            EguiPlugin::default(),
            MaterialPlugin,
            PicturePlugin,
        ))
        .init_resource::<SimSettings>()
        .init_resource::<RenderLoop>()
        .insert_resource(controls::idle())
        .add_systems(
            Update,
            (
                (
                    controls::keyboard_controls,
                    controls::mouse_controls
                        .run_if(input_pressed(MouseButton::Left))
                        .run_if(not(egui_wants_any_pointer_input)),
                    controls::animate,
                ),
                // runs last so the other systems see the mode that was active for this frame
                controls::manage_render_loop,
            )
                .chain(),
        )
        .add_systems(EguiPrimaryContextPass, ui::ui_controls)
        .run();
}

fn primary_window() -> Window {
    Window {
        title: "fractal3D".into(),
        // On the web, render into the page's `<canvas id="bevy">` and keep it sized to its parent
        #[cfg(target_arch = "wasm32")]
        canvas: Some("#bevy".into()),
        #[cfg(target_arch = "wasm32")]
        fit_canvas_to_parent: true,
        ..default()
    }
}
