
const { spawn, spawnSync } = require("child_process");
const path = require("path");
const fs = require("fs");

const ROOT = path.join(__dirname, "..");

function npmElectron() {
  try {
    const dir = path.join(ROOT, "node_modules", "electron");
    const pt = path.join(dir, "path.txt");
    if (fs.existsSync(pt)) {
      const name = fs.readFileSync(pt, "utf8").trim();
      const full = path.join(dir, "dist", name);
      if (name && fs.existsSync(full)) return full;
    }
  } catch (_) {}
  return null;
}

function ensureBackend() {
  const sourceDirs=["src","vendor"].map(name=>path.join(ROOT,"backend",name));
  const exe = process.platform === "win32" ? "kennedy-hx900.exe" : "kennedy-hx900";
  const binary = path.join(ROOT, "backend", "target", "debug", exe);

  let newest = 0;
  try {
    for(const file of sourceDirs.flatMap(dir=>fs.readdirSync(dir,{recursive:true}).map(name=>path.join(dir,name)))){
      const stat=fs.statSync(file);
      if (stat.isFile() && stat.mtimeMs > newest) newest = stat.mtimeMs;
    }
    const manifest = path.join(ROOT, "backend", "Cargo.toml");
    if (fs.existsSync(manifest)) {
      const t = fs.statSync(manifest).mtimeMs;
      if (t > newest) newest = t;
    }
    const lock = path.join(ROOT, "backend", "Cargo.lock");
    if (fs.existsSync(lock)) {
      const t = fs.statSync(lock).mtimeMs;
      if (t > newest) newest = t;
    }
  } catch (_) {
    newest = Infinity;
  }

  let binaryTime = 0;
  try {
    binaryTime = fs.statSync(binary).mtimeMs;
  } catch (_) {}

  if (binaryTime > newest) return true;

  console.log(
    binaryTime
    ? "[launcher] backend sources changed, rebuilding"
    : "[launcher] backend not built, building"
  );

  const r = spawnSync(
    "cargo",
    ["build", "--locked", "--manifest-path", path.join(ROOT, "backend", "Cargo.toml")],
                      { stdio: "inherit", shell: false }
  );

  if (r.error || r.status !== 0) {
    console.error(
      "\nThe backend could not be built. The previous binary will not be used.\n\n" +
      "  Fix the Rust error shown above, then run: npm run dev\n" +
      (r.error ? "  Build command error: " + r.error.message + "\n" : "")
    );
    return false;
  }
  return true;
}

if (!ensureBackend()) process.exit(1);

const bin = npmElectron();

if (!bin) {
  console.error(
    "\nElectron was not found.\n\n" +
    "  Run npm ci, then npm run electron:fetch\n"
  );
  process.exit(1);
}

console.log("[launcher] electron:", bin);

const extra = process.argv.slice(2);
const platformArgs = process.platform === "linux" && !extra.some(a => a.startsWith("--ozone-platform"))
  ? ["--ozone-platform=x11"] : [];

const p = spawn(bin, [...platformArgs, ROOT, ...extra], {
  stdio: "inherit",
  shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(bin)
});
p.on("exit", code => process.exit(code === null ? 1 : code));
p.on("error", error => {
  console.error("[launcher] Electron could not start:", error.message);
  process.exitCode = 1;
});
