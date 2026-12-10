use std::fs::{self,File,OpenOptions};
use std::io::{self,Write};
use std::path::{Path,PathBuf};
use std::sync::atomic::{AtomicU64,Ordering};
const MARKER:&[u8]=b"Kennedy media staging v1\n";
static NEXT:AtomicU64=AtomicU64::new(0);
fn journal()->io::Result<PathBuf>{crate::store::cfg_dir().map(|p|p.join("pending-edit.json")).map_err(io::Error::other)}
pub fn recover()->io::Result<()>{
 let record=journal()?;if !record.try_exists()?{return Ok(());}
 let bytes=crate::limits::read_file(&record,32768).ok_or_else(||io::Error::other("unreadable edit recovery record"))?;
 let dir:PathBuf=serde_json::from_slice(&bytes).map_err(io::Error::other)?;
 if !dir.is_absolute()||!dir.file_name().and_then(|x|x.to_str()).is_some_and(|n|n.strip_prefix(".kennedy-stage-").is_some_and(|s|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_digit()||b==b'-'))){return Err(io::Error::other("invalid edit recovery location"));}
 match fs::symlink_metadata(&dir){
  Err(e) if e.kind()==io::ErrorKind::NotFound=>{fs::remove_file(record)?;return Ok(());}
  Err(e)=>return Err(e),Ok(m) if !m.is_dir()||m.file_type().is_symlink()=>return Err(io::Error::other("unsafe edit recovery location")),_=>{}
 }
 if fs::read_dir(&dir)?.next().is_none(){fs::remove_dir(&dir)?;fs::remove_file(record)?;return Ok(());}
 let marker=dir.join("owner");
 if fs::symlink_metadata(&marker)?.file_type().is_symlink()||crate::limits::read_file(&marker,64).as_deref()!=Some(MARKER){return Err(io::Error::other("edit recovery ownership mismatch"));}
 let entries:Vec<_>=fs::read_dir(&dir)?.take(3).collect::<Result<_,_>>()?;
 if entries.len()>2||entries.iter().any(|e|!e.file_type().is_ok_and(|t|t.is_file())||(e.file_name()!="owner"&&!(e.file_name().to_string_lossy().starts_with("media.")&&crate::media::kind_of(&e.path()).is_some()))){return Err(io::Error::other("unexpected file in edit recovery directory"));}
 for e in entries{if e.file_name()!="owner"{fs::remove_file(e.path())?;}}
 fs::remove_file(marker)?;fs::remove_dir(&dir)?;fs::remove_file(record)
}
pub struct EditStage{pub path:PathBuf}
impl EditStage{
 pub fn new(target:&Path,ext:&str)->io::Result<Self>{
  recover()?;
  let stamp=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(io::Error::other)?.as_nanos();
  let dir=target.with_file_name(format!(".kennedy-stage-{}-{}-{}",std::process::id(),stamp,NEXT.fetch_add(1,Ordering::Relaxed)));
  let mut builder=fs::DirBuilder::new();
  #[cfg(unix)]{use std::os::unix::fs::DirBuilderExt;builder.mode(0o700);}
  builder.create(&dir)?;
  let record=journal()?;let pending=record.with_extension("tmp");
  let mut owns_pending=false;
  let result=(||{
   let mut owner=File::create_new(dir.join("owner"))?;owner.write_all(MARKER)?;owner.sync_all()?;
   let mut options=OpenOptions::new();options.write(true).create_new(true);
   #[cfg(unix)]{use std::os::unix::fs::OpenOptionsExt;options.mode(0o600);}
   let mut file=options.open(&pending)?;owns_pending=true;
   file.write_all(&serde_json::to_vec(&dir).map_err(io::Error::other)?)?;file.sync_all()?;drop(file);
   fs::rename(&pending,&record)
  })();
  if let Err(e)=result{if owns_pending{let _=fs::remove_file(&pending);}let _=fs::remove_file(dir.join("owner"));let _=fs::remove_dir(&dir);return Err(e);}
  Ok(Self{path:dir.join(format!("media.{ext}"))})
 }
}
impl Drop for EditStage{fn drop(&mut self){if let Err(e)=recover(){eprintln!("[edit] cleanup deferred: {e}");}}}
