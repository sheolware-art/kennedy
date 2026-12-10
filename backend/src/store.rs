use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

const APP_ID: &str = "com.sheolware.kennedy-hx900";
const LEGACY_APP_IDS: &[&str] = &["dev.centaurs.kennedy-hx900"];
const MAX_JSON_BYTES: u64 = 8 * 1024 * 1024;
static IO_LOCK: Mutex<()> = Mutex::new(());
static TMP_ID: AtomicU64 = AtomicU64::new(0);
static RECOVERED: Mutex<Option<PathBuf>> = Mutex::new(None);

pub(crate) fn cfg_dir() -> Result<PathBuf, String> {
    let base: PathBuf = if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .ok_or("APPDATA not found")?
    } else if cfg!(target_os = "macos") {
        let h = std::env::var_os("HOME").ok_or("HOME not found")?;
        PathBuf::from(h).join("Library").join("Application Support")
    } else {
        match std::env::var_os("XDG_CONFIG_HOME") {
            Some(v) if !v.is_empty() => PathBuf::from(v),
            _ => {
                let h = std::env::var_os("HOME").ok_or("HOME not found")?;
                PathBuf::from(h).join(".config")
            }
        }
    };

    let dir = base.join(APP_ID);
    adopt_legacy(&base, &dir);
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)] {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn adopt_legacy(base: &std::path::Path, dir: &std::path::Path) {
    if fs::symlink_metadata(dir).is_ok() {
        return;
    }
    for id in LEGACY_APP_IDS {
        let old = base.join(id);
        if !fs::symlink_metadata(&old).is_ok_and(|m| m.is_dir()) {
            continue;
        }
        match fs::rename(&old, dir) {
            Ok(_) => eprintln!("[store] settings moved from {} to {}", old.display(), dir.display()),
            Err(e) => eprintln!("[store] settings in {} could not be moved: {e}", old.display()),
        }
        return;
    }
}

fn state_file() -> Result<PathBuf, String> {
    Ok(cfg_dir()?.join("state.json"))
}
fn radio_file() -> Result<PathBuf, String> {
    Ok(cfg_dir()?.join("radio.json"))
}
fn cache_file() -> Result<PathBuf, String> {
    Ok(cfg_dir()?.join("radio-cache.json"))
}

enum Damaged {
    Keep,
    Discard,
}

fn read_json(path: &PathBuf, damaged: Damaged) -> Result<(Value, Option<PathBuf>), String> {
    let _guard = IO_LOCK
        .lock()
        .map_err(|_| "store lock poisoned".to_string())?;
    if !path.exists() {
        return Ok((Value::Null, None));
    }
    let size = fs::metadata(path).map_err(|e| e.to_string())?.len();
    let parsed = if size > MAX_JSON_BYTES {
        None
    } else {
        let bytes = crate::limits::read_file(path, MAX_JSON_BYTES)
            .ok_or("stored JSON cannot be read")?;
        serde_json::from_slice(&bytes).ok()
    };
    match (parsed, damaged) {
        (Some(value), _) => Ok((value, None)),
        (None, Damaged::Discard) => Ok((Value::Null, None)),
        (None, Damaged::Keep) => {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let kept = path.with_extension(format!("json.broken-{stamp}"));
            fs::rename(path, &kept).map_err(|e| e.to_string())?;
            eprintln!("[store] {} was damaged and was kept as {}", path.display(), kept.display());
            Ok((Value::Null, Some(kept)))
        }
    }
}

fn write_json(path: &PathBuf, value: &Value) -> Result<(), String> {
    let _guard = IO_LOCK
        .lock()
        .map_err(|_| "store lock poisoned".to_string())?;
    let text=serde_json::to_string(value).map_err(|e|e.to_string())?;
    if text.len() as u64>MAX_JSON_BYTES{return Err("stored JSON exceeds the limit".into());}
    let id = TMP_ID.fetch_add(1, Ordering::Relaxed);
    if path.exists()&&path.file_name().is_none_or(|n|n!="radio-cache.json"){
        let bytes = crate::limits::read_file(path, MAX_JSON_BYTES).ok_or("existing state cannot be read safely")?;
        serde_json::from_slice::<Value>(&bytes).map_err(|_| "existing state is invalid; original retained")?;
        if bytes==text.as_bytes(){return Ok(());}
    }
    let tmp = path.with_extension(format!("json.{}.{}.tmp", std::process::id(), id));

    use std::io::Write;
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)] {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file=options.open(&tmp).map_err(|e|e.to_string())?;
    let result = (|| {
        file.write_all(text.as_bytes())?;
        file.sync_all()
    })();
    drop(file);
    if let Err(e) = result { let _ = fs::remove_file(&tmp); return Err(e.to_string()); }
    match fs::rename(&tmp, path) {
        Ok(_) => Ok(()),
        Err(first) => {
            let _ = fs::remove_file(&tmp);
            Err(first.to_string())
        }
    }
}

pub fn load_state() -> Result<Value, String> {
    let (state, kept) = read_json(&state_file()?, Damaged::Keep)?;
    if kept.is_some() {
        if let Ok(mut g) = RECOVERED.lock() {
            *g = kept;
        }
    }
    Ok(state)
}

pub fn state_recovery() -> Option<String> {
    RECOVERED.lock().ok()?.take().map(|p| p.display().to_string())
}

pub fn save_state(state: Value) -> Result<(), String> {
    write_json(&state_file()?, &state)
}

pub fn load_radio_config() -> Result<Value, String> {
    read_json(&radio_file()?, Damaged::Keep).map(|(config, _)| config)
}

pub fn save_radio_config(config: Value) -> Result<(), String> {
    write_json(&radio_file()?, &config)
}

pub fn load_radio_cache() -> Result<Value, String> {
    read_json(&cache_file()?, Damaged::Discard).map(|(cache, _)| cache)
}

pub fn save_radio_cache(cache: Value) -> Result<(), String> {
    write_json(&cache_file()?, &cache)
}

pub fn initialize() -> Result<fs::File,String>{
 let dir=cfg_dir()?;
 let lock=fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join("instance.lock")).map_err(|e|e.to_string())?;
 lock.try_lock().map_err(|_|"another backend is using these settings")?;
 for entry in fs::read_dir(&dir).map_err(|e|e.to_string())?.flatten().take(1000){
  let name=entry.file_name().to_string_lossy().into_owned();let p:Vec<_>=name.split('.').collect();
  if p.len()==5&&["state","radio","radio-cache"].contains(&p[0])&&p[1]=="json"&&p[4]=="tmp"&&p[2..4].iter().all(|s|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_digit()))&&entry.file_type().is_ok_and(|t|t.is_file()){
   fs::remove_file(entry.path()).map_err(|e|e.to_string())?;
  }
 }
 let pending=dir.join("pending-edit.tmp");if pending.try_exists().map_err(|e|e.to_string())?{fs::remove_file(pending).map_err(|e|e.to_string())?;}
 crate::staging::recover().map_err(|e|e.to_string())?;Ok(lock)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let base = std::env::temp_dir().join(format!("kennedy-store-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        base
    }

    #[test]
    fn legacy_settings_move_to_the_new_folder() {
        let base = scratch("move");
        let old = base.join(LEGACY_APP_IDS[0]);
        fs::create_dir(&old).unwrap();
        fs::write(old.join("state.json"), "{\"v\":1}").unwrap();
        let dir = base.join(APP_ID);
        adopt_legacy(&base, &dir);
        assert_eq!(fs::read_to_string(dir.join("state.json")).unwrap(), "{\"v\":1}");
        assert!(!old.exists());
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn existing_new_folder_is_never_replaced() {
        let base = scratch("keep");
        let old = base.join(LEGACY_APP_IDS[0]);
        let dir = base.join(APP_ID);
        fs::create_dir(&old).unwrap();
        fs::create_dir(&dir).unwrap();
        fs::write(old.join("state.json"), "old").unwrap();
        fs::write(dir.join("state.json"), "new").unwrap();
        adopt_legacy(&base, &dir);
        assert_eq!(fs::read_to_string(dir.join("state.json")).unwrap(), "new");
        assert!(old.join("state.json").exists());
        fs::remove_dir_all(&base).unwrap();
    }
}
