mod preview;

use eframe::egui::{self, Color32, Pos2, Rect, Sense, Stroke, Vec2};
use preview::Preview;
use std::{collections::HashSet, path::{Path, PathBuf}, sync::mpsc::{self, Receiver}, thread};
use walkdir::{DirEntry, WalkDir};

const EXTENSIONS: &[&str] = &["stl", "3mf", "obj", "ply", "amf", "gcode", "gco", "g", "bgcode", "step", "stp", "scad", "x3d", "wrl", "vrml", "3ds", "blend", "f3d", "f3z", "iges", "igs"];
struct Item { path: PathBuf, size: u64, kept: bool, preview: Result<Preview, String> }
enum ScanMessage { Item(Item), Error(String), Done }
#[derive(Default)]
struct App { roots: Vec<PathBuf>, items: Vec<Item>, rx: Option<Receiver<ScanMessage>>, errors: Vec<String>, search: String, pending: Option<Vec<PathBuf>>, status: String }

fn visible(entry: &DirEntry) -> bool {
    if entry.depth() == 0 { return true; }
    let name = entry.file_name().to_string_lossy();
    !name.starts_with('.') && !matches!(name.as_ref(), "node_modules" | "Library" | "Applications" | "Music" | "Movies") && !name.ends_with(".photoslibrary") && !name.ends_with(".app")
}
fn supported(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).map(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}
fn scan(roots: Vec<PathBuf>, tx: mpsc::Sender<ScanMessage>, ctx: egui::Context) {
    let mut seen = HashSet::new();
    for root in roots {
        for entry in WalkDir::new(root).follow_links(false).into_iter().filter_entry(visible) {
            match entry {
                Ok(entry) if entry.file_type().is_file() && supported(entry.path()) => {
                    let path = entry.path().to_path_buf();
                    let key = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
                    if !seen.insert(key) { continue; }
                    let Ok(meta) = entry.metadata() else { continue };
                    let item = Item { preview: preview::load(&path), path, size: meta.len(), kept: false };
                    if tx.send(ScanMessage::Item(item)).is_err() { return; } ctx.request_repaint();
                },
                Err(e) => { if tx.send(ScanMessage::Error(e.to_string())).is_err() { return; } }, _ => ()
            }
        }
    }
    let _ = tx.send(ScanMessage::Done); ctx.request_repaint();
}
fn pretty_size(n: u64) -> String {
    if n >= 1_048_576 { format!("{:.1} MB", n as f64 / 1_048_576.) } else if n >= 1024 { format!("{:.1} KB", n as f64 / 1024.) } else { format!("{n} B") }
}
fn paint_preview(painter: &egui::Painter, rect: Rect, preview: &Preview) {
    let project = |p: [f32;3]| -> [f32;2] { [(p[0] - p[1]) * 0.866, (p[0] + p[1]) * 0.38 - p[2] * 0.85] };
    let mut min = [f32::INFINITY;2]; let mut max = [f32::NEG_INFINITY;2];
    for (a,b) in &preview.lines { for p in [*a,*b] { let v = project(p); for i in 0..2 { min[i] = min[i].min(v[i]); max[i] = max[i].max(v[i]); } } }
    if !min[0].is_finite() { return; }
    let scale = ((rect.width()-16.) / (max[0]-min[0]).max(0.001)).min((rect.height()-16.) / (max[1]-min[1]).max(0.001));
    if !scale.is_finite() { return; }
    let center = [(max[0]+min[0])/2.,(max[1]+min[1])/2.];
    let to_pos = |p| { let q = project(p); Pos2::new(rect.center().x+(q[0]-center[0])*scale,rect.center().y+(q[1]-center[1])*scale) };
    // Subsample the wireframe to keep scrolling responsive.
    let stride = (preview.lines.len()/2500).max(1);
    for (a,b) in preview.lines.iter().step_by(stride) { painter.line_segment([to_pos(*a),to_pos(*b)], Stroke::new(1., Color32::from_rgb(83, 155, 200))); }
}
impl eframe::App for App {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        let mut done = false;
        if let Some(rx) = &self.rx {
            for msg in rx.try_iter().take(100) {
                match msg { ScanMessage::Item(item) => self.items.push(item), ScanMessage::Error(e) => self.errors.push(e), ScanMessage::Done => done = true }
            }
            if !done { ctx.request_repaint_after(std::time::Duration::from_millis(100)); }
        }
        if done { self.rx = None; self.items.sort_by(|a,b| a.path.cmp(&b.path)); self.status = format!("Scan complete: {} files, {} errors", self.items.len(), self.errors.len()); }
        egui::TopBottomPanel::top("header").show(ctx, |ui| {
            ui.set_enabled(self.pending.is_none());
            ui.heading("Slop Remover"); ui.label("Review your 3D printing files. Keep what matters; move the rest to Trash.");
            ui.horizontal_wrapped(|ui| {
                if ui.add_enabled(self.rx.is_none(), egui::Button::new("Add folder…")).clicked() { if let Some(path) = rfd::FileDialog::new().pick_folder() { if !self.roots.contains(&path) { self.roots.push(path); } } }
                if ui.add_enabled(self.rx.is_none() && !self.roots.is_empty(), egui::Button::new("Scan folders")).clicked() {
                    self.items.clear(); self.errors.clear(); self.status = "Scanning…".into();
                    let (tx,rx) = mpsc::channel(); self.rx = Some(rx); let roots = self.roots.clone(); let ctx = ctx.clone(); thread::spawn(move || scan(roots,tx,ctx));
                }
                if ui.add_enabled(self.rx.is_none() && !self.roots.is_empty(), egui::Button::new("Clear folders")).clicked() { self.roots.clear(); self.items.clear(); self.errors.clear(); }
            });
            for root in &self.roots { ui.label(root.display().to_string()); }
            ui.horizontal(|ui| { ui.label("Search:"); ui.text_edit_singleline(&mut self.search); ui.label(format!("{} files · {} kept", self.items.len(), self.items.iter().filter(|i| i.kept).count())); });
            ui.horizontal(|ui| {
                if ui.add_enabled(self.rx.is_none() && !self.items.is_empty(), egui::Button::new("Keep all")).clicked() { for item in &mut self.items { item.kept = true; } }
                if ui.add_enabled(self.rx.is_none() && !self.items.is_empty(), egui::Button::new("Clear keep marks")).clicked() { for item in &mut self.items { item.kept = false; } }
                let count = self.items.iter().filter(|i| !i.kept).count();
                if ui.add_enabled(self.rx.is_none() && count > 0, egui::Button::new(format!("Move {count} unkept files to Trash…"))).clicked() { self.pending = Some(self.items.iter().filter(|i| !i.kept).map(|i| i.path.clone()).collect()); }
            });
            ui.label(&self.status);
            if !self.errors.is_empty() { egui::CollapsingHeader::new(format!("{} scan errors", self.errors.len())).show(ui, |ui| { for error in &self.errors { ui.label(error); } }); }
        });
        egui::CentralPanel::default().show(ctx, |ui| {
            ui.set_enabled(self.pending.is_none());
            egui::ScrollArea::vertical().show(ui, |ui| {
                ui.horizontal_wrapped(|ui| {
                    for item in &mut self.items {
                        if !item.path.to_string_lossy().to_lowercase().contains(&self.search.to_lowercase()) { continue; }
                        egui::Frame::group(ui.style()).show(ui, |ui| {
                            ui.set_width(180.);
                            let (rect, _) = ui.allocate_exact_size(Vec2::new(180., 125.), Sense::hover());
                            ui.painter().rect_filled(rect, 4., Color32::from_rgb(28, 34, 42));
                            match &item.preview { Ok(p) => paint_preview(ui.painter(), rect, p), Err(_) => { ui.painter().text(rect.center(), egui::Align2::CENTER_CENTER, "No preview", egui::FontId::proportional(14.), Color32::GRAY); } }
                            let name = item.path.file_name().unwrap_or_default().to_string_lossy();
                            ui.label(egui::RichText::new(name).strong()).on_hover_text(item.path.display().to_string());
                            ui.label(pretty_size(item.size));
                            match &item.preview { Ok(p) => { ui.small(&p.note); }, Err(e) => { ui.small(e); } }
                            ui.checkbox(&mut item.kept, "Keep this file");
                        });
                    }
                });
            });
        });
        if self.pending.is_some() {
            let mut confirm = false; let mut cancel = false;
            egui::Window::new("Confirm move to Trash").collapsible(false).resizable(true).show(ctx, |ui| {
                let pending = self.pending.as_ref().unwrap();
                ui.label(format!("Move {} unkept files to the system Trash? Kept files will not be moved.", pending.len()));
                ui.label("This includes files hidden by search. Review the full paths below.");
                egui::ScrollArea::vertical().max_height(250.).show(ui, |ui| { for path in pending { ui.label(path.display().to_string()); } });
                ui.horizontal(|ui| { if ui.button("Cancel").clicked() { cancel = true; } if ui.button("Move to Trash").clicked() { confirm = true; } });
            });
            if cancel { self.pending = None; }
            if confirm {
                let mut failures = Vec::new(); let mut moved = HashSet::new();
                for path in self.pending.take().unwrap_or_default() {
                    // Do not follow a symlink substituted after scanning, and do not move a directory.
                    match std::fs::symlink_metadata(&path) {
                        Ok(meta) if meta.file_type().is_file() => match trash::delete(&path) { Ok(()) => { moved.insert(path); }, Err(e) => failures.push(format!("{}: {e}", path.display())) },
                        _ => failures.push(format!("{}: no longer a regular file", path.display())),
                    }
                }
                self.items.retain(|i| !moved.contains(&i.path));
                self.status = format!("Moved {} files to Trash; {} failed. Use Finder to restore files.", moved.len(), failures.len()); self.errors.extend(failures);
            }
        }
    }
}
fn main() -> eframe::Result<()> {
    let options = eframe::NativeOptions { viewport: egui::ViewportBuilder::default().with_inner_size([1200., 800.]).with_min_inner_size([640., 480.]), ..Default::default() };
    eframe::run_native("Slop Remover", options, Box::new(|_cc| Box::<App>::default()))
}
