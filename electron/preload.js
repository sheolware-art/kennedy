const { contextBridge, ipcRenderer, webUtils } = require("electron");

const KABUK = new Set([
  "pick_audio_files",
  "pick_folder",
  "pick_image",
  "pick_m3u",
  "open_external",
  "win_show",
  "win_minimize",
  "win_close",
  "win_mini",
  "win_fullscreen",
  "win_resize",
  "win_resize_edges",
  "app_lang",
]);

let portOnbellek = 0;

const COMMAND_TIMEOUTS = { scan_paths: 195000, track_level: 195000, wave_peaks: 75000 };
const BACKEND_COMMANDS = new Set([
  "scan_paths", "read_lyrics", "read_m3u", "cover_data", "image_data",
  "write_tags", "write_cover", "remove_cover", "dec_probe", "wave_peaks", "track_level",
  "proxy_port", "probe_stream", "stream_info", "load_state", "save_state", "state_recovery",
  "load_radio_config", "save_radio_config", "load_radio_cache", "save_radio_cache"
]);
let inFlight = 0;
const timeoutFor = cmd => COMMAND_TIMEOUTS[cmd] || 45000;

async function port(){
  if (!portOnbellek) portOnbellek = await ipcRenderer.invoke("port");
  return portOnbellek;
}

async function invoke(cmd, args){
  if (KABUK.has(cmd)) return ipcRenderer.invoke("cmd", cmd, args || {});
  if (!BACKEND_COMMANDS.has(cmd)) throw new Error("Unknown command");
  if (inFlight >= 16) throw new Error("Too many pending commands");
  inFlight++;
  try {
  const p = await port();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutFor(cmd));
  try {
    const r = await fetch("http://127.0.0.1:" + p + "/cmd/" + cmd, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args || {}),
      signal: controller.signal,
    });

    if (!r.ok) throw new Error(cmd + " failed: " + r.status);
    return await r.json();
  } catch (e) {
    if (controller.signal.aborted) throw new Error(cmd + " timed out");
    throw e;
  } finally {
    clearTimeout(timer);
  }
  } finally { inFlight--; }
}

function filePath(file){
  try {
    if (webUtils && typeof webUtils.getPathForFile === "function"){
      return webUtils.getPathForFile(file) || "";
    }
  } catch (_){}
  return (file && file.path) || "";
}

let closeHandler = null;
function onBeforeClose(handler) {
  if (typeof handler === "function") closeHandler = handler;
}
ipcRenderer.on("before-close", async () => {
  let saved = true;
  try { if (closeHandler) saved = await closeHandler(); }
  catch (_) { saved = false; }
  ipcRenderer.invoke("close-ready", saved !== false).catch(() => {});
});
contextBridge.exposeInMainWorld("KHX", { invoke, filePath, onBeforeClose });

const markShell = () => {
  if (typeof document === "undefined") return true;
  if (!document.documentElement) return false;
  document.documentElement.classList.add("shell");
  return true;
};
if (!markShell()) {
  const watch = new MutationObserver(() => { if (markShell()) watch.disconnect(); });
  watch.observe(document, { childList: true });
}

window.addEventListener("DOMContentLoaded", () => {
  const st = document.createElement("style");

  st.textContent = [
    "html.shell,body.shell{background:#050506}",
    ".header,.miniface{app-region:drag;-webkit-app-region:drag}",
    ".header button,.header input,.header a,.miniface button,.miniface input,.miniface a,.minibar{app-region:no-drag;-webkit-app-region:no-drag}"
  ].join("");

  document.head.appendChild(st);
});
