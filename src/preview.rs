use std::{fs::File, io::{Read, Cursor}, path::Path};

const LIMIT: u64 = 32 * 1024 * 1024;
const MAX_LINES: usize = 30_000;
pub type Point = [f32; 3];

#[derive(Default)]
pub struct Preview { pub lines: Vec<(Point, Point)>, pub note: String }

fn number(s: &str) -> Option<f32> { s.parse::<f32>().ok().filter(|n| n.is_finite()) }
fn edges(out: &mut Vec<(Point, Point)>, a: Point, b: Point, c: Point) {
    if out.len() + 3 <= MAX_LINES { out.extend([(a,b), (b,c), (c,a)]); }
}
fn point(bytes: &[u8]) -> Option<Point> {
    if bytes.len() < 12 { return None; }
    let mut p = [0.; 3];
    for i in 0..3 { p[i] = f32::from_le_bytes(bytes[i*4..i*4+4].try_into().ok()?); if !p[i].is_finite() { return None; } }
    Some(p)
}
fn stl(data: &[u8]) -> Result<Preview, String> {
    let mut lines = Vec::new();
    if data.len() >= 84 {
        let count = u32::from_le_bytes(data[80..84].try_into().unwrap()) as usize;
        if count.checked_mul(50).and_then(|n| n.checked_add(84)) == Some(data.len()) {
            for tri in data[84..].chunks_exact(50) {
                if let (Some(a),Some(b),Some(c)) = (point(&tri[12..24]),point(&tri[24..36]),point(&tri[36..48])) { edges(&mut lines,a,b,c); }
            }
            return Ok(Preview { lines, note: format!("STL · {count} triangles") });
        }
    }
    let text = std::str::from_utf8(data).map_err(|_| "Invalid STL".to_string())?;
    let mut vertices = Vec::new();
    for line in text.lines() {
        let mut words = line.split_whitespace();
        if words.next() == Some("vertex") {
            if let (Some(x),Some(y),Some(z)) = (words.next().and_then(number),words.next().and_then(number),words.next().and_then(number)) { vertices.push([x,y,z]); }
        }
    }
    for tri in vertices.chunks_exact(3) { edges(&mut lines, tri[0],tri[1],tri[2]); }
    if lines.is_empty() { return Err("No triangles found in STL".into()); }
    Ok(Preview { lines, note: format!("STL · {} triangles", vertices.len()/3) })
}
fn obj(data: &[u8]) -> Result<Preview, String> {
    let text = std::str::from_utf8(data).map_err(|_| "Invalid OBJ".to_string())?;
    let mut vertices = Vec::new(); let mut lines = Vec::new();
    for line in text.lines() {
        let mut words = line.split_whitespace();
        match words.next() {
            Some("v") => if let (Some(x),Some(y),Some(z)) = (words.next().and_then(number),words.next().and_then(number),words.next().and_then(number)) { vertices.push([x,y,z]); },
            Some("f") => {
                let ids: Vec<usize> = words.filter_map(|w| {
                    let n = w.split('/').next()?.parse::<isize>().ok()?;
                    let i = if n < 0 { vertices.len() as isize + n } else { n - 1 };
                    if i >= 0 && (i as usize) < vertices.len() { Some(i as usize) } else { None }
                }).collect();
                for i in 1..ids.len().saturating_sub(1) { edges(&mut lines, vertices[ids[0]], vertices[ids[i]], vertices[ids[i+1]]); }
            }, _ => ()
        }
    }
    if lines.is_empty() { return Err("No faces found in OBJ".into()); }
    Ok(Preview { lines, note: format!("OBJ · {} vertices", vertices.len()) })
}
fn gcode(data: &[u8]) -> Result<Preview, String> {
    let text = std::str::from_utf8(data).map_err(|_| "Invalid G-code".to_string())?;
    let mut p = [0.;3]; let mut e = 0.; let mut absolute = true; let mut extruder_absolute = true; let mut lines = Vec::new();
    for line in text.lines() {
        let line = line.split(';').next().unwrap_or(""); let mut words = line.split_whitespace();
        let Some(command) = words.next() else { continue };
        match command.to_ascii_uppercase().as_str() {
            "G90" => absolute = true, "G91" => absolute = false, "M82" => extruder_absolute = true, "M83" => extruder_absolute = false,
            "G92" => for w in words { if w.len() < 2 || !w.is_ascii() { continue; } let (key,val) = w.split_at(1); if let Some(n) = number(val) { match key.to_ascii_uppercase().as_str() { "X" => p[0]=n, "Y" => p[1]=n, "Z" => p[2]=n, "E" => e=n, _=>() } } },
            "G0" | "G00" | "G1" | "G01" => {
                let mut next = p; let mut next_e = e;
                for w in words { if w.len() < 2 || !w.is_ascii() { continue; } let (key,val) = w.split_at(1); if let Some(n) = number(val) { match key.to_ascii_uppercase().as_str() { "X" => next[0]=if absolute {n} else {p[0]+n}, "Y" => next[1]=if absolute {n} else {p[1]+n}, "Z" => next[2]=if absolute {n} else {p[2]+n}, "E" => next_e=if extruder_absolute {n} else {e+n}, _=>() } } }
                if next_e > e && next != p && lines.len() < MAX_LINES { lines.push((p,next)); } p=next; e=next_e;
            }, _=>()
        }
    }
    if lines.is_empty() { return Err("No extruding moves found in G-code".into()); }
    Ok(Preview { note: format!("G-code · {} preview segments", lines.len()), lines })
}
fn three_mf(data: &[u8]) -> Result<Preview, String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(data)).map_err(|e| e.to_string())?;
    let mut lines = Vec::new();
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).map_err(|e| e.to_string())?;
        if !file.name().to_ascii_lowercase().ends_with(".model") { continue; }
        if file.size() > LIMIT { return Err("3MF model exceeds preview limit".into()); }
        let mut xml = String::new(); file.read_to_string(&mut xml).map_err(|e| e.to_string())?;
        let doc = roxmltree::Document::parse(&xml).map_err(|e| e.to_string())?;
        for mesh in doc.descendants().filter(|n| n.has_tag_name("mesh")) {
            let vertices: Vec<Point> = mesh.descendants().filter(|n| n.has_tag_name("vertex")).map(|n| [n.attribute("x").and_then(number).unwrap_or(0.),n.attribute("y").and_then(number).unwrap_or(0.),n.attribute("z").and_then(number).unwrap_or(0.)]).collect();
            for tri in mesh.descendants().filter(|n| n.has_tag_name("triangle")) {
                let idx = |name| tri.attribute(name).and_then(|s| s.parse::<usize>().ok()).and_then(|i| vertices.get(i)).copied();
                if let (Some(a),Some(b),Some(c)) = (idx("v1"),idx("v2"),idx("v3")) { edges(&mut lines,a,b,c); }
            }
        }
    }
    if lines.is_empty() { return Err("No mesh found in 3MF".into()); }
    Ok(Preview { note: "3MF · mesh preview (object transforms not applied)".into(), lines })
}
pub fn load(path: &Path) -> Result<Preview, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() > LIMIT { return Err("File exceeds 32 MB preview limit".into()); }
    let mut data = Vec::new(); file.take(LIMIT + 1).read_to_end(&mut data).map_err(|e| e.to_string())?;
    if data.len() as u64 > LIMIT { return Err("File exceeds 32 MB preview limit".into()); }
    match path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "stl" => stl(&data), "obj" => obj(&data), "3mf" => three_mf(&data), "gcode" | "gco" | "g" => gcode(&data),
        _ => Err("Preview not yet supported for this format".into()),
    }
}
