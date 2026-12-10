import { applyAccent, NATIVE, S, emit, initProxy, mountIcons, stateRecovery, whenReady, winShow } from "./core.js";
import { initI18n } from "./i18n.js";
import { initAnalyzer, initVu, initLyrics, initPlayer, initWaveform } from "./audio.js";
import { initChannels, initRadio, initPersist, initPlaylist, loadDemo, rebuild, restoreState } from "./list.js";
import { initCtxMenu, initDisplay, initMixer, initChannelDialog, initMini, initScrollFade, initShell, initTips, initTransport, restoreMixer } from "./ui.js";
import { initFx, powerOn } from "./fx.js";

async function boot(){

  if (NATIVE){
    document.documentElement.classList.add("shell");
    document.body.classList.add("shell");
  }

  whenReady(() => mountIcons(document));

  await initProxy();
  await initI18n();

  const restored = await restoreState();
  const restoredView = {
    tv: S.tv,
    lyrics: S.lyricsMode,
    eqCollapsed: S.eqCollapsed,
    meter: S.meter
  };

  applyAccent(S.accent);

  initPlayer();

  initAnalyzer();
  initVu();
  initMixer();
  initWaveform();
  initLyrics();
  initDisplay();
  initPlaylist();
  initTransport();
  initCtxMenu();
  initShell();
  initMini();
  initScrollFade();
  initTips();
  initChannels();
  initRadio();
  initChannelDialog();
  initPersist();
  initFx();

  restoreMixer();

  if (restored) rebuild(); else loadDemo();
  S.tv = restoredView.tv;
  S.lyricsMode = restoredView.lyrics;
  S.eqCollapsed = restoredView.eqCollapsed;
  S.meter = restoredView.meter;
  emit("view:restore", restoredView);
  emit("layout:changed");

  await winShow();
  await new Promise(resolve => {
    const fallback = setTimeout(resolve, 700);
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(fallback); resolve(); }));
  });
  document.body.classList.add("ready");
  powerOn();

  const recovered = await stateRecovery();
  if (recovered){
    window.alert(
      "Your saved settings were damaged and could not be loaded, so the player " +
      "started with default settings.\n\nA copy of the damaged file was kept at:\n" + recovered
    );
  }

  console.info("KENNEDY HX-900 · UI build 2026-09-07-c · " + (NATIVE ? "shell" : "browser"));
}

function start(){
  boot().catch(async error => {
    console.error("[boot]", error);
    document.body.classList.add("ready");
    const box = document.createElement("div");
    box.setAttribute("role", "alert");
    box.style.cssText = "position:fixed;inset:20px;z-index:99999;background:#17191c;color:white;padding:24px";
    const text = document.createElement("p");
    text.textContent = "The application could not start: " + (error?.message || "Unknown error");
    const retry = document.createElement("button");
    retry.textContent = "Retry";
    retry.onclick = () => location.reload();
    box.append(text, retry);
    document.body.appendChild(box);
    await winShow();
  });
}
if (document.readyState === "loading")
  document.addEventListener("DOMContentLoaded", start, { once: true });
else start();
