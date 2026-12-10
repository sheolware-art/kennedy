use std::fs::File;
use std::io::Read;
use std::path::Path;

pub fn read_file(path: &Path, limit: u64) -> Option<Vec<u8>> {
    let meta = path.metadata().ok()?;
    if !meta.is_file() || meta.len() > limit { return None; }
    let file = File::open(path).ok()?;
    if !file.metadata().ok()?.is_file() { return None; }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > limit { None } else { Some(bytes) }
}
