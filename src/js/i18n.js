import { NATIVE, invoke } from "./core.js";
import { fetchLimited } from "./net.js";

const FALLBACK = "en";

let dict = {};
let base = {};
let current = FALLBACK;

export function lang(){
  return current;
}

export function t(key, fallback){
  if (Object.hasOwn(dict, key)) return dict[key];
  if (Object.hasOwn(base, key)) return base[key];
  return fallback === undefined ? key : fallback;
}

async function fetchDict(code){
  try {
    if (!/^[a-z]{2}(?:-[a-z]{2})?$/.test(code)) return null;
    const d = JSON.parse(await fetchLimited("i18n/" + code + ".json", { maxBytes: 128 * 1024, timeout: 5000 }));
    if (!d || typeof d !== "object" || Array.isArray(d)) return null;
    return Object.fromEntries(Object.entries(d).filter(([, value]) => typeof value === "string"));
  } catch (_){
    return null;
  }
}

async function wanted(){
  let code = FALLBACK;

  if (NATIVE){
    try { code = (await invoke("app_lang")) || FALLBACK; }
    catch (_){ code = FALLBACK; }
  }

  if (code === "auto" || !code){
    code = (navigator.language || FALLBACK).slice(0, 2).toLowerCase();
  }
  return String(code).slice(0, 5).toLowerCase();
}

export function apply(root){
  const scope = root || document;

  scope.querySelectorAll("[data-i18n]").forEach(el => {
    const v = t(el.getAttribute("data-i18n"), null);
    if (v !== null) el.textContent = v;
  });

  scope.querySelectorAll("[data-i18n-title]").forEach(el => {
    const v = t(el.getAttribute("data-i18n-title"), null);
    if (v !== null) el.setAttribute("title", v);
  });

  document.documentElement.style.setProperty(
    "--drop-label", JSON.stringify(t("drop_files", "DROP FILES"))
  );
  document.documentElement.lang = current;
}

export async function initI18n(){
  base = (await fetchDict(FALLBACK)) || {};

  const code = await wanted();
  if (code === FALLBACK){
    dict = base;
    current = FALLBACK;
  } else {
    const d = await fetchDict(code);
    if (d){
      dict = d;
      current = code;
    } else {
      dict = base;
      current = FALLBACK;
      if (code) console.info("[i18n] no dictionary for " + code + ", using " + FALLBACK);
    }
  }

  apply(document);
  return current;
}
