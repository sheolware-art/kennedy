mod api;
mod decode;
mod media;
mod store;
mod stream;
mod security;
mod remote;
mod limits;
mod staging;

use std::io::Write;

fn main() {

    let argv: Vec<String> = std::env::args().collect();
    if argv.len() > 2 && argv[1] == "--cover" {
        media::cover_check(&argv[2]);
        return;
    }
    if argv.len() > 2 && argv[1] == "--info" {
        media::info_check(&argv[2]);
        return;
    }

    let mut web: Option<std::path::PathBuf> = None;
    let mut parent_pipe = false;
    let mut arg = std::env::args().skip(1);
    while let Some(a) = arg.next() {
        if a == "--parent-pipe" {
            parent_pipe = true;
        } else if a == "--web" {
            if let Some(v) = arg.next() {
                web = Some(std::path::PathBuf::from(v));
            }
        }
    }
    if web.is_none() {
        let d = std::env::current_dir().unwrap_or_default().join("src");
        if d.is_dir() {
            web = Some(d);
        }
    }
    if let Some(w) = web {
        eprintln!("[backend] web root: {}", w.display());
        stream::set_webroot(w);
    } else {
        eprintln!("[backend] no web root given (--web)");
    }

    if !security::init() {
        eprintln!("[backend] missing or invalid session credential; launch through Electron");
        std::process::exit(1);
    }
    let _instance=match store::initialize(){Ok(f)=>f,Err(e)=>{eprintln!("[store] {e}");std::process::exit(1);}};
    let port = match stream::start() {
        Some(p) => p,
        None => {
            eprintln!("[backend] could not start the local server");
            std::process::exit(1);
        }
    };

    if parent_pipe {
        std::thread::spawn(|| {
            let mut sink = [0u8; 64];
            let mut input = std::io::stdin().lock();
            loop {
                match std::io::Read::read(&mut input, &mut sink) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
            }
            eprintln!("[backend] parent closed, exiting");
            std::process::exit(0);
        });
    }

    println!("KENNEDY_PORT={}", port);
    let _ = std::io::stdout().flush();
    eprintln!("[backend] build 2026-09-07-c");
    eprintln!("[backend] ready, port {}", port);

    loop {
        std::thread::sleep(std::time::Duration::from_secs(3600));
    }
}
