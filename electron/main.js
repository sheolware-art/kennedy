const { app, BrowserWindow, ipcMain, dialog, shell, screen, session } = require("electron");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const { randomBytes } = require("crypto");
const security = require("./security");
const sessionToken = randomBytes(32).toString("hex");

const ROOT = path.join(__dirname, "..");
const APP_ID = "com.sheolware.kennedy-hx900";
const ICON = path.join(__dirname, "icon.png");

if (process.platform === "win32") app.setAppUserModelId(APP_ID);

let win = null;
let appSession = null;
const primaryInstance=app.requestSingleInstanceLock();
if(!primaryInstance)app.quit();
app.on("second-instance",()=>{if(win&&!win.isDestroyed()){if(win.isMinimized())win.restore();win.show();win.focus();}});
let backend = null;
let port = 0;
let portWaiters = [];
let portError = null;
let quitting = false;
let miniMode = false;
let boundsTimer = null;
let closeReady = false;
let closeTimer = null;
let quitRequested = false;
let resizeStart = null;
let resizeLast = null;

const ozonePlatform = () => app.commandLine.getSwitchValue("ozone-platform") ||
  ((process.env.XDG_SESSION_TYPE === "wayland" || process.env.WAYLAND_DISPLAY) ? "wayland" : "x11");
const isWayland = () => process.platform === "linux" && ozonePlatform() === "wayland";
const RESIZE_EDGES = ["l", "r", "t", "b", "lt", "rt", "lb", "rb"];

function placeWindow(b) {
  if (!win || win.isDestroyed() || !b) return;
  win.setBounds(b);
  if (isWayland()) return;
  const r = win.getBounds();
  const e = { x: r.x - b.x, y: r.y - b.y, width: r.width - b.width, height: r.height - b.height };
  const off = Object.values(e);
  if (off.every(v => v === 0) || off.some(v => Math.abs(v) > 4)) return;
  win.setBounds({ x: b.x - e.x, y: b.y - e.y, width: b.width - e.width, height: b.height - e.height });
}

function windowStatePath() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function loadWindowBounds() {
  try {
    if(fs.statSync(windowStatePath()).size>4096)return null;
    const b = JSON.parse(fs.readFileSync(windowStatePath(), "utf8"));
    if (![b.x, b.y, b.width, b.height].every(Number.isFinite)) return null;

    const area = screen.getDisplayMatching(b).workArea;
    const width = Math.max(Math.min(530, area.width), Math.min(b.width, area.width));
    const height = Math.max(Math.min(520, area.height), Math.min(b.height, area.height));
    const x = Math.min(Math.max(b.x, area.x), area.x + area.width - width);
    const y = Math.min(Math.max(b.y, area.y), area.y + area.height - height);

    return { x, y, width, height, placed: b.placed === true };
  } catch (_) {
    return null;
  }
}

function saveWindowBounds(bounds) {
  if (!bounds) return;

  try {
    fs.writeFileSync(windowStatePath(), JSON.stringify({ ...bounds, placed: !isWayland() }));
  } catch (e) {
    console.warn("[shell] window state could not be saved:", e.message);
  }
}

function saveNormalWindowBounds() {
  if (!win || win.isDestroyed() || miniMode || win.isFullScreen()) return;
  saveWindowBounds(win.getBounds());
}

function scheduleWindowBoundsSave() {
  if (miniMode) return;
  if (boundsTimer) clearTimeout(boundsTimer);

  boundsTimer = setTimeout(() => {
    boundsTimer = null;
    saveNormalWindowBounds();
  }, 250);
}

function rejectPort(err) {
  portError = err instanceof Error ? err : new Error(String(err));
  portWaiters.forEach(({ reject }) => reject(portError));
  portWaiters = [];
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win._showTimer) clearTimeout(win._showTimer);
  win._showTimer = null;
  win.show();
}

function externalUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch (_) {
    return null;
  }
}

function isAppUrl(raw) {
  return security.isAppOrigin(raw, port);
}

function binaryPath() {
  const name = process.platform === "win32" ? "kennedy-hx900.exe" : "kennedy-hx900";
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath || "", name)]
    : [
        path.join(ROOT, "backend", "target", "debug", name),
        path.join(ROOT, "backend", "target", "release", name),
      ];

  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch (_) {}
  }

  return null;
}

function startBackend() {
  const bin = binaryPath();

  if (!bin) {
    dialog.showErrorBox(
      "Backend not found",
      "The kennedy-hx900 binary is missing.\n\nRun this in the backend folder:\n\n  cargo build --release"
    );
    app.quit();
    return;
  }

  port = 0;
  portError = null;

  const packagedWeb = path.join(process.resourcesPath || "", "web");
  const web = app.isPackaged ? packagedWeb : path.join(ROOT, "src");
  const child = spawn(bin, ["--parent-pipe", "--web", web], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, KENNEDY_SESSION_TOKEN: sessionToken }
  });

  backend = child;
  child.stdin.on("error", () => {});

  let failed = false;
  const readyTimer = setTimeout(
    () => fail("Backend startup timed out."),
                                15000
  );

  function fail(message) {
    if (failed || quitting) return;

    failed = true;
    clearTimeout(readyTimer);
    port = 0;
    rejectPort(new Error(message));
    dialog.showErrorBox("Backend error", message);

    try {
      child.kill();
    } catch (_) {}

    app.quit();
  }

  let buffer = "";

  child.stdout.on("data", (d) => {
    buffer += d.toString();

    const m = /(?:^|\n)KENNEDY_PORT=(\d{1,5})\r?\n/.exec(buffer);

    if (m && !port && Number(m[1]) > 0 && Number(m[1]) <= 65535) {
      clearTimeout(readyTimer);
      port = parseInt(m[1], 10);

      console.log("[backend] port", port);

      portWaiters.forEach(({ resolve }) => resolve(port));
      portWaiters = [];
      buffer = "";
    } else if (buffer.length > 4096) {
      buffer = buffer.slice(-4096);
    }
  });

  child.stderr.on("data", (d) => {
    process.stderr.write("[backend] " + d);
  });

  child.on("error", (err) => {
    fail("The backend could not be started: " + err.message);
  });

  child.on("exit", (code) => {
    clearTimeout(readyTimer);

    const wasReady = port > 0;
    port = 0;

    if (quitting) {
      console.log("[backend] stopped");
    } else {
      console.error("[backend] exited, code", code);
    }

    if (backend === child) backend = null;

    if (!quitting && !failed) {
      fail(
        wasReady
        ? "The backend stopped unexpectedly (code " + code + ")."
        : "The backend exited before it became ready (code " + code + ")."
      );
    }
  });
}

function portAl() {
  if (port) return Promise.resolve(port);
  if (portError) return Promise.reject(portError);

  return new Promise((resolve, reject) => {
    portWaiters.push({ resolve, reject });
  });
}

function createWindow() {
  closeReady = false;
  const area = screen.getPrimaryDisplay().workAreaSize;
  const savedBounds = loadWindowBounds();

  const width = savedBounds
  ? savedBounds.width
  : Math.max(360, Math.min(792, area.width - 40));

  const height = savedBounds
  ? savedBounds.height
  : Math.max(400, Math.min(960, area.height - 40));

  const placed = !!(savedBounds && savedBounds.placed);

  win = new BrowserWindow({
    ...(placed ? { x: savedBounds.x, y: savedBounds.y } : {}),
                          width,
                          height,
                          minWidth: Math.min(530, width),
                          minHeight: Math.min(520, height),
                          frame: false,
                          transparent: true,
                          backgroundColor: "#00000000",
                          show: false,
                          center: !placed,
                          title: "Kennedy",
                          ...(fs.existsSync(ICON) ? { icon: ICON } : {}),

                          webPreferences: {
                            preload: path.join(__dirname, "preload.js"),
                            session: appSession,
                            spellcheck: false,
                            contextIsolation: true,
                            nodeIntegration: false,
                            sandbox: true,
                            webSecurity: true,
                          },
  });

  if (placed) placeWindow(savedBounds);
  else {
    const r = win.getBounds();
    placeWindow({
      x: r.x + Math.round((r.width - width) / 2), y: r.y + Math.round((r.height - height) / 2),
      width, height
    });
  }

  portAl()
  .then((p) => {
    if (win && !win.isDestroyed()) return win.loadURL("http://127.0.0.1:" + p + "/");
  })
  .catch((e) => {
    console.error("[ui] backend unavailable:", e.message);
  });

  win._showTimer = setTimeout(showWindow, 15000);

  win.on("move", scheduleWindowBoundsSave);
  win.on("resize", scheduleWindowBoundsSave);

  win.on("close", event => {
    if (!closeReady && !win.webContents.isDestroyed() &&
        security.isAppDocument(win.webContents.getURL(), port)) {
      event.preventDefault();
      if (!closeTimer) {
        closeTimer = setTimeout(finishClose, 5000);
        win.webContents.send("before-close");
      }
      return;
    }
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = null;
    saveNormalWindowBounds();
  });

  win.on("closed", () => {
    if (win && win._showTimer) {
      clearTimeout(win._showTimer);
    }

    win = null;
  });

  win.webContents.on("console-message", (...a) => {
    const d =
    a.length === 2 && a[1] && typeof a[1] === "object"
    ? a[1]
    : {
      level: a[1],
      message: a[2],
      lineNumber: a[3],
      sourceId: a[4],
    };

    const name = ["LOG", "INFO", "WARN", "ERROR"][d.level] || "LOG";

    const at = d.sourceId
    ? "  (" +
    String(d.sourceId).split("/").pop() +
    ":" +
    d.lineNumber +
    ")"
    : "";

    console.log("[ui " + name + "] " + d.message + at);
  });

  win.webContents.on("did-fail-load", (_e, code, reason, url) => {
    console.error("[ui] load failed:", code, reason, url);
  });

  win.webContents.on("render-process-gone", (_e, detail) => {
    console.error("[ui] renderer gone:", detail && detail.reason);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    const safe = externalUrl(url);

    if (safe && !isAppUrl(safe)) {
      shell.openExternal(safe).catch((e) => {
        console.warn("[link] could not open:", e.message);
      });
    }

    return { action: "deny" };
  });

  for (const name of ["will-navigate", "will-redirect"]) {
    win.webContents.on(name, (event, url) => {
      if (!security.isAppDocument(url, port)) event.preventDefault();
    });
  }
  win.webContents.on("will-attach-webview", event => event.preventDefault());
}

function trustedSender(event) {
  return security.trustedSender(event, win, port);
}

function finishClose() {
  clearTimeout(closeTimer);
  closeTimer = null;
  closeReady = true;
  if (quitRequested) app.quit();
  else if (win && !win.isDestroyed()) win.close();
}

ipcMain.handle("close-ready", (event, saved) => {
  if (!trustedSender(event) || !closeTimer) return false;
  if (!saved) dialog.showErrorBox("Save failed", "The latest settings could not be saved. Your previously saved settings have been kept.");
  finishClose();
  return true;
});

ipcMain.handle("port", (event) => {
  if (!trustedSender(event)) throw new Error("Unauthorized IPC sender");
  return portAl();
});

function configuredLang() {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, "package.json"), "utf8")
    );

    const want = (pkg.kennedy && pkg.kennedy.language) || "en";

    if (want !== "auto") {
      return String(want).toLowerCase();
    }

    return String(app.getLocale() || "en")
    .slice(0, 2)
    .toLowerCase();
  } catch (_) {
    return "en";
  }
}

let pickerBusy=false;
async function pick(options){
  if(pickerBusy)return {canceled:true,filePaths:[]};
  pickerBusy=true;try{return await dialog.showOpenDialog(win,options);}finally{pickerBusy=false;}
}

ipcMain.handle("cmd", async (event, name, args) => {
  if (!trustedSender(event)) throw new Error("Unauthorized IPC sender");

  switch (name) {
    case "app_lang":
      return configuredLang();

    case "pick_audio_files": {
      const video = args && args.kind === "video";

      const audioExtensions = [
        "mp3",
        "m4a",
        "m4b",
        "aac",
        "flac",
        "wav",
        "ogg",
        "oga",
        "opus",
        "aif",
        "aiff",
        "alac",
      ];

      const videoExtensions = [
        "mp4",
        "m4v",
        "webm",
        "mov",
        "mkv",
        "avi",
      ];

      const r = await pick({
        title: video
        ? "Select video files"
        : "Select music files",

        properties: ["openFile", "multiSelections"],

        filters: [
          {
            name: video ? "Video" : "Audio",
            extensions: video
            ? videoExtensions
            : audioExtensions,
          },
          {
            name: "All files",
            extensions: ["*"],
          },
        ],
      });

      return r.canceled ? [] : r.filePaths;
    }

    case "pick_folder": {
      const r = await pick({
        title: "Select folder",
        properties: ["openDirectory"],
      });

      return r.canceled || !r.filePaths.length
      ? null
      : r.filePaths[0];
    }

    case "pick_image": {
      const r = await pick({
        title: "Select cover image",
        properties: ["openFile"],

        filters: [
          {
            name: "Images",
            extensions: [
              "jpg",
              "jpeg",
              "png",
              "webp",
              "gif",
              "bmp",
            ],
          },
        ],
      });

      return r.canceled || !r.filePaths.length
      ? null
      : r.filePaths[0];
    }

    case "pick_m3u": {
      const r = await pick({
        title: "Select M3U playlist",
        properties: ["openFile"],

        filters: [
          {
            name: "Playlist",
            extensions: ["m3u", "m3u8"],
          },
        ],
      });

      return r.canceled || !r.filePaths.length
      ? null
      : r.filePaths[0];
    }

    case "open_external": {
      const safe = externalUrl(args && args.url);
      if (!safe || isAppUrl(safe)) return false;
      await shell.openExternal(safe);
      return true;
    }

    case "win_show":
      showWindow();
      return true;

    case "win_minimize":
      if (win) win.minimize();
      return true;

    case "win_close":
      if (win) win.close();
      return true;

    case "win_fullscreen": {
      if (!win) return false;

      const on = !!(args && args.on);
      const prev = win.getMaximumSize();

      if (on) {
        createWindow.prevMaxSize = prev;
        win.setMaximumSize(0, 0);
        win.setFullScreen(true);
      } else {
        win.setFullScreen(false);

        const o = createWindow.prevMaxSize;

        if (o) {
          win.setMaximumSize(o[0], o[1]);
        }
      }

      return win.isFullScreen();
    }

    case "win_resize_edges":
      return isWayland() ? ["r", "b", "rb"] : RESIZE_EDGES;

    case "win_resize": {
      if (!win || win.isFullScreen()) return false;
      if (args && args.start){
        const now = win.getBounds();
        const same = resizeLast && ["x", "y", "width", "height"].every(k => Math.abs(now[k] - resizeLast[k]) <= 2);
        resizeStart = same ? { ...resizeLast } : now;
        return true;
      }
      const edge = String((args && args.edge) || "");
      if (miniMode && /[tb]/.test(edge)) return false;
      if (!resizeStart || !RESIZE_EDGES.includes(edge)) return false;
      const dx = Number.isFinite(args.dx) ? args.dx : 0;
      const dy = Number.isFinite(args.dy) ? args.dy : 0;
      const [minW, minH] = win.getMinimumSize();
      const [maxW, maxH] = win.getMaximumSize();
      const fit = (value, min, max) => Math.round(Math.max(min || 1, max > 0 ? Math.min(max, value) : value));
      const s = resizeStart;
      const b = { ...s };
      if (edge.includes("r")) b.width = fit(s.width + dx, minW, maxW);
      if (edge.includes("b")) b.height = fit(s.height + dy, minH, maxH);
      if (edge.includes("l")){
        b.width = fit(s.width - dx, minW, maxW);
        b.x = s.x + s.width - b.width;
      }
      if (edge.includes("t")){
        b.height = fit(s.height - dy, minH, maxH);
        b.y = s.y + s.height - b.height;
      }
      if (isWayland()) win.setSize(b.width, b.height);
      else win.setBounds(b);
      resizeLast = b;
      return true;
    }

    case "win_mini": {
      if (!win) return false;

      const enable = !!(args && args.on);
      if (enable === miniMode) return true;
      const area = screen.getDisplayMatching(win.getBounds()).workArea;
      const size = (value, fallback, min, max) => Number.isFinite(value)
        ? Math.round(Math.max(min, Math.min(max, value))) : Math.min(fallback, max);
      const g = size(args && (args.width || args.w), 300, 200, area.width);
      const y = size(args && (args.height || args.h), 120, 100, area.height);
      const inset = (v) => Number.isFinite(v) ? Math.round(Math.max(0, Math.min(64, v))) : 0;
      const insetRight = inset(args && args.inset && args.inset.right);
      const insetTop = inset(args && args.inset && args.inset.top);

      if (enable) {
        createWindow.prevBounds = win.getBounds();
        saveWindowBounds(createWindow.prevBounds);
        miniMode = true;

        const ekran = area;
        const maxMiniWidth = Math.max(g, ekran.width - 32);

        win.setMinimumSize(200, 100);
        win.setMaximumSize(0, 0);

        win.setBounds({
          x: ekran.x + ekran.width - g - 16 + insetRight,
          y: ekran.y + 16 - insetTop,
          width: g,
          height: y,
        });

        win.setMinimumSize(g, y);
        win.setMaximumSize(maxMiniWidth, y);
        win.setResizable(true);
        win.setAlwaysOnTop(true, "floating");
      } else {
        miniMode = false;

        win.setAlwaysOnTop(false);
        win.setMaximumSize(0, 0);
        win.setMinimumSize(530, 520);
        win.setResizable(true);

        const o = createWindow.prevBounds;

        if (o) {
          placeWindow(o);
        }
      }

      return true;
    }

    default:
      return null;
  }
});

app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch(
  "autoplay-policy",
  "no-user-gesture-required"
);

if (process.env.KENNEDY_FORCE_GPU === "1") {
  app.commandLine.appendSwitch("ignore-gpu-blocklist");
}

if (process.platform === "linux") {
  app.commandLine.appendSwitch("disable-vulkan");

  app.commandLine.appendSwitch(
    "disable-features",
    "Vulkan,VulkanFromANGLE,DefaultANGLEVulkan,WaylandColorManagementV1"
  );

  if (process.env.KENNEDY_FORCE_GPU === "1") {
    app.commandLine.appendSwitch("use-gl", "angle");
    app.commandLine.appendSwitch("use-angle", "gl");
  }
}

app.whenReady().then(async () => {
  if(!primaryInstance)return;
  console.log("[shell] build 2026-09-07-c");

  appSession=session.fromPartition("kennedy-player",{cache:false});
  await appSession.setProxy({mode:"direct"});
  appSession.on("will-download",event=>event.preventDefault());
  await session.defaultSession.clearCache();
  await session.defaultSession.clearCodeCaches({});

  appSession.setPermissionCheckHandler(() => false);
  appSession.webRequest.onBeforeSendHeaders((details, callback) => {
    callback(security.requestHeaders(details, win, port, sessionToken));
  });
  appSession.setPermissionRequestHandler(
    (_webContents, _permission, callback) => callback(false)
  );

  startBackend();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}).catch(error => {
  dialog.showErrorBox("Startup failed", error.message);
  app.quit();
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", event => {
  if (!closeReady && win && !win.isDestroyed()) {
    event.preventDefault();
    quitRequested = true;
    win.close();
    if (!win || win.isDestroyed()) { closeReady = true; app.quit(); }
    return;
  }
  quitting = true;

  if (backend) {
    try {
      backend.kill();
    } catch (_) {}

    backend = null;
  }
});

process.on("exit", () => {
  if (backend) {
    try {
      backend.kill();
    } catch (_) {}
  }
});
