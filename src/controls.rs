use crate::material::{FractalMaterial, MandelbulbMaterial};
use bevy::input::mouse::AccumulatedMouseMotion;
use bevy::prelude::*;
use bevy::winit::{UpdateMode, WinitSettings};
use std::{f32::consts::TAU, time::Duration};

/// Movement per second, as a fraction of the distance to the fractal surface
const MOVE_SPEED: f32 = 1.5;
/// Closest the camera gets to the surface. Any nearer and f32 precision can no longer tell
/// neighboring pixels apart, so the image turns blocky.
const MIN_SURFACE_DISTANCE: f32 = 1e-4;
/// Movement per second to get back out, if the fractal grew or turned around the camera
const SPEED_INSIDE: f32 = 0.3;
const SPACE_OUTSIDE: f32 = 0.01;
const TURN_SPEED: f32 = 1.5;
const MOUSE_SENSITIVITY: f32 = 0.005;

// Ranges of the animations
const ZOOM_CENTER: f32 = 2.75;
const ZOOM_REACH: f32 = 0.25;
const MAX_ANIMATED_POWER: f32 = 16.0;

/// Every key handled by `keyboard_controls`
const CONTROL_KEYS: [KeyCode; 10] = [
    KeyCode::KeyW,
    KeyCode::KeyA,
    KeyCode::KeyS,
    KeyCode::KeyD,
    KeyCode::Space,
    KeyCode::ShiftLeft,
    KeyCode::ArrowLeft,
    KeyCode::ArrowRight,
    KeyCode::ArrowUp,
    KeyCode::ArrowDown,
];

#[derive(Resource)]
pub struct SimSettings {
    pub rotation_speed: f32,
    pub animate_zoom: bool,
    pub zoom_speed: f32,
    pub animate_power: bool,
    pub power_speed: f32,
    /// Where the animations are in their cycles, in radians
    zoom_phase: f32,
    power_phase: f32,
}

impl Default for SimSettings {
    fn default() -> Self {
        Self {
            rotation_speed: 0.1,
            animate_zoom: false,
            zoom_speed: 1.0,
            animate_power: false,
            power_speed: 1.0,
            zoom_phase: 0.0,
            power_phase: 0.0,
        }
    }
}

impl SimSettings {
    fn is_animating(&self) -> bool {
        self.animate_zoom || self.animate_power || self.rotation_speed > 0.0
    }

    /// Makes the zoom animation go on from `zoom`, as far as it reaches it
    pub fn start_zoom_at(&mut self, zoom: f32) {
        self.zoom_phase = ((zoom - ZOOM_CENTER) / ZOOM_REACH).clamp(-1.0, 1.0).asin();
    }

    /// Makes the power animation go on from `power`, as far as it reaches it
    pub fn start_power_at(&mut self, power: f32) {
        let t = power.max(1.0).ln() / MAX_ANIMATED_POWER.ln();
        self.power_phase = (2.0 * t - 1.0).clamp(-1.0, 1.0).asin();
    }
}

/// Whether the app is currently redrawing every frame, or only when something happens
#[derive(Resource, Default)]
pub struct RenderLoop {
    continuous: bool,
}

impl RenderLoop {
    /// Frame delta for continuous motion. After an idle stretch the delta spans the whole
    /// wait, so the first frame back contributes nothing instead of making the camera jump.
    fn delta_secs(&self, time: &Time) -> f32 {
        if self.continuous {
            time.delta_secs()
        } else {
            0.0
        }
    }
}

/// Redraws every frame only while something is moving, otherwise waits for input.
/// Rendering the fractal is expensive, so a static view should not keep the GPU busy.
pub fn manage_render_loop(
    mut render_loop: ResMut<RenderLoop>,
    mut winit_settings: ResMut<WinitSettings>,
    settings: Res<SimSettings>,
    keys: Res<ButtonInput<KeyCode>>,
    buttons: Res<ButtonInput<MouseButton>>,
) {
    let continuous = settings.is_animating()
        || keys.any_pressed(CONTROL_KEYS)
        || buttons.pressed(MouseButton::Left);

    if continuous == render_loop.continuous {
        return;
    }
    render_loop.continuous = continuous;
    *winit_settings = if continuous {
        // Slows down to 60 updates per second in the background
        WinitSettings::game()
    } else {
        idle()
    };
}

/// Waits for input to the window or a redraw request from the UI. Unlike Bevy's `desktop_app`,
/// it does not update every few seconds or when the mouse moves elsewhere.
pub fn idle() -> WinitSettings {
    // Bevy keeps polling with `Duration::MAX`, although its docs suggest it to wait forever
    let wait = UpdateMode::reactive_low_power(Duration::from_secs(60 * 60));
    WinitSettings {
        focused_mode: wait,
        unfocused_mode: wait,
    }
}

/// Drives the time based animations: power, zoom and auto rotation
pub fn animate(
    time: Res<Time>,
    render_loop: Res<RenderLoop>,
    mut settings: ResMut<SimSettings>,
    fractal: Res<FractalMaterial>,
    mut materials: ResMut<Assets<MandelbulbMaterial>>,
) {
    if !settings.is_animating() {
        return;
    }
    let dt = render_loop.delta_secs(&time);
    if settings.animate_power {
        settings.power_phase = (settings.power_phase + 0.1 * settings.power_speed * dt) % TAU;
    }
    if settings.animate_zoom {
        settings.zoom_phase = (settings.zoom_phase + settings.zoom_speed * dt) % TAU;
    }

    fractal.edit(&mut materials, |mat| {
        if settings.animate_power {
            // normalized 0.0 to 1.0 sine, goes 1 -> 16 -> 1 and loops
            let t = 0.5 + 0.5 * settings.power_phase.sin();
            // exponentially mapped because the power parameter has an exponential effect on the shape
            mat.power = MAX_ANIMATED_POWER.powf(t);
        }

        if settings.rotation_speed > 0.0 {
            let angle = settings.rotation_speed * dt;
            mat.rotate(Quat::from_rotation_y(angle) * Quat::from_rotation_x(angle));
        }

        if settings.animate_zoom {
            mat.camera_zoom = ZOOM_CENTER + ZOOM_REACH * settings.zoom_phase.sin();
        }
    });
}

/// Handles keyboard input for controlling camera movement and rotation.
///
/// # Key Bindings
/// - W/A/S/D: Move forward/left/backward/right
/// - Space/Left Shift: Move up/down
/// - Arrow Keys: Rotate camera (about its own axes)
pub fn keyboard_controls(
    keys: Res<ButtonInput<KeyCode>>,
    time: Res<Time>,
    render_loop: Res<RenderLoop>,
    fractal: Res<FractalMaterial>,
    mut materials: ResMut<Assets<MandelbulbMaterial>>,
    mut is_inside: Local<bool>,
) {
    if !keys.any_pressed(CONTROL_KEYS) {
        return;
    }

    let axis = |positive: KeyCode, negative: KeyCode| {
        keys.pressed(positive) as i8 as f32 - keys.pressed(negative) as i8 as f32
    };

    // camera space: +z forward, +x right, -y up
    let vertical = if keys.pressed(KeyCode::ShiftLeft) {
        1.0
    } else if keys.pressed(KeyCode::Space) {
        -1.0
    } else {
        0.0
    };
    let move_input = Vec3::new(
        axis(KeyCode::KeyD, KeyCode::KeyA),
        vertical,
        axis(KeyCode::KeyW, KeyCode::KeyS),
    );

    let dt = render_loop.delta_secs(&time);
    let yaw = axis(KeyCode::ArrowLeft, KeyCode::ArrowRight) * TURN_SPEED * dt;
    let pitch = axis(KeyCode::ArrowDown, KeyCode::ArrowUp) * TURN_SPEED * dt;

    fractal.edit(&mut materials, |mat| {
        if move_input != Vec3::ZERO {
            // slow down near the surface so close-up detail can be approached
            let distance = mat.distance(mat.eye());
            // The surface is a thick layer of ever finer detail, so once inside, getting out
            // takes the same speed until there is some space around
            *is_inside = distance == 0.0 || (*is_inside && distance < SPACE_OUTSIDE);
            let speed = if *is_inside {
                SPEED_INSIDE
            } else {
                distance.max(MIN_SURFACE_DISTANCE) * MOVE_SPEED
            };
            // move along the camera's own axes
            let local_move = move_input.normalize() * speed * dt;
            let position = mat.camera_position;
            mat.camera_position += mat.rotation().inverse() * local_move;

            let new_distance = mat.distance(mat.eye());
            if !*is_inside && new_distance < MIN_SURFACE_DISTANCE && new_distance < distance {
                mat.camera_position = position;
            }
        }

        if yaw != 0.0 || pitch != 0.0 {
            mat.rotate(Quat::from_rotation_y(yaw) * Quat::from_rotation_x(pitch));
        }
    });
}

/// Rotates the camera about the origin with the mouse
pub fn mouse_controls(
    motion: Res<AccumulatedMouseMotion>,
    fractal: Res<FractalMaterial>,
    mut materials: ResMut<Assets<MandelbulbMaterial>>,
) {
    let delta = motion.delta * MOUSE_SENSITIVITY;
    if delta == Vec2::ZERO {
        return;
    }
    fractal.edit(&mut materials, |mat| {
        mat.rotate(Quat::from_rotation_y(-delta.x) * Quat::from_rotation_x(delta.y));
    });
}
