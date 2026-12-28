use crate::controls::SimSettings;
use crate::material::{FractalMaterial, MandelbulbMaterial, PALETTES};
use bevy::prelude::*;
use bevy_egui::{EguiContexts, egui};

pub fn ui_controls(
    mut contexts: EguiContexts,
    fractal: Res<FractalMaterial>,
    mut materials: ResMut<Assets<MandelbulbMaterial>>,
    mut settings: ResMut<SimSettings>,
) -> Result {
    let ctx = contexts.ctx_mut()?;

    // Edit a copy so the material is only re-uploaded when a value actually changed
    fractal.edit(&mut materials, |mat| {
        egui::Window::new("Mandelbulb Settings")
            .default_width(300.0)
            .show(ctx, |ui| settings_panel(ui, mat, &mut settings));
    });
    Ok(())
}

fn settings_panel(ui: &mut egui::Ui, mat: &mut MandelbulbMaterial, settings: &mut SimSettings) {
    ui.heading("Fractal Parameters");

    ui.separator();
    ui.label("Shape");
    ui.add_enabled(
        !settings.animate_power,
        egui::Slider::new(&mut mat.power, -2.0..=16.0).text("Power"),
    );
    ui.add(egui::Slider::new(&mut mat.mandel_iters, 1..=50).text("Iterations"));

    ui.separator();
    ui.label("Rendering Quality");
    ui.add(egui::Slider::new(&mut mat.ray_steps, 10..=300).text("Ray Steps"));
    ui.add(
        egui::Slider::new(&mut mat.detail, 0.1..=4.0)
            .text("Detail")
            .logarithmic(true),
    );
    ui.add(egui::Slider::new(&mut mat.step_factor, 0.1..=1.0).text("Step Factor"));
    ui.add(egui::Slider::new(&mut mat.max_dist, 10.0..=100.0).text("Max Dist"));

    ui.separator();
    ui.label("Camera");
    ui.add_enabled(
        !settings.animate_zoom,
        egui::Slider::new(&mut mat.camera_zoom, 0.1..=10.0).text("Zoom"),
    );
    ui.add(egui::Slider::new(&mut settings.rotation_speed, 0.0..=1.0).text("Rotation Speed"));

    ui.separator();
    ui.heading("Animations");
    if ui
        .checkbox(&mut settings.animate_power, "Auto-Animate Power")
        .changed()
    {
        settings.start_power_at(mat.power);
    }
    if settings.animate_power {
        ui.indent("power_speed", |ui| {
            ui.add(egui::Slider::new(&mut settings.power_speed, 0.01..=4.0).text("Power Speed"));
        });
    }
    if ui
        .checkbox(&mut settings.animate_zoom, "Auto-Animate Zoom")
        .changed()
    {
        settings.start_zoom_at(mat.camera_zoom);
    }
    if settings.animate_zoom {
        ui.indent("zoom_speed", |ui| {
            ui.add(egui::Slider::new(&mut settings.zoom_speed, 0.1..=5.0).text("Zoom Speed"));
        });
    }

    ui.separator();
    ui.heading("Visual Style");
    ui.add(
        egui::Slider::new(&mut mat.background_glow_intensity, 0.0..=5.0)
            .text("Background Brightness"),
    );
    ui.horizontal(|ui| {
        ui.label("Color Palette");
        let selected = PALETTES
            .iter()
            .find(|(_, palette)| *palette == mat.palette)
            .map_or("Custom", |(name, _)| *name);
        egui::ComboBox::from_id_salt("palette_combo")
            .selected_text(selected)
            .show_ui(ui, |ui| {
                for (name, palette) in PALETTES {
                    ui.selectable_value(&mut mat.palette, palette, name);
                }
            });
    });
    ui.add(
        egui::Slider::new(&mut mat.color_scale, 0.1..=3.0)
            .text("Color Scale")
            .step_by(0.01),
    );
    ui.add(
        egui::Slider::new(&mut mat.color_offset, 0.0..=1.0)
            .text("Color Offset")
            .step_by(0.005),
    );

    ui.separator();
    ui.heading("Lighting");
    let mut light_angle = mat.light_angle.to_degrees();
    if ui
        .add(egui::Slider::new(&mut light_angle, 0.0..=360.0).text("Light Angle"))
        .changed()
    {
        mat.light_angle = light_angle.to_radians();
    }
    ui.add(
        egui::Slider::new(&mut mat.ao_strength, 0.0..=5.0)
            .text("Ambient Occlusion")
            .step_by(0.01),
    );
    ui.add(
        egui::Slider::new(&mut mat.rim_strength, 0.0..=2.0)
            .text("Rim Lighting")
            .step_by(0.01),
    );
    ui.add(
        egui::Slider::new(&mut mat.haze, 0.0..=3.0)
            .text("Haze")
            .step_by(0.01),
    );

    ui.separator();
    ui.heading("Julia Folding");
    let mut is_julia = mat.julia.w > 0.5;
    if ui.checkbox(&mut is_julia, "Enable Julia Mode").changed() {
        mat.julia.w = if is_julia { 1.0 } else { 0.0 };
    }
    if is_julia {
        ui.indent("julia_controls", |ui| {
            ui.label("Constant K");
            for (i, axis) in ["X", "Y", "Z"].into_iter().enumerate() {
                ui.add(
                    egui::Slider::new(&mut mat.julia[i], -2.0..=2.0)
                        .step_by(0.005)
                        .text(axis),
                );
            }
        });
    }

    ui.separator();
    ui.heading("Performance");
    let mut supersampling = mat.supersampling_enabled > 0;
    if ui
        .checkbox(&mut supersampling, "Supersampling (2x2)")
        .changed()
    {
        mat.supersampling_enabled = supersampling as u32;
    }
}
