export async function fetchLimited(url, { maxBytes = 4 * 1024 * 1024,
  timeout = 10000, signal, headers } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeout);
  let reader;
  try {
    const response = await fetch(url, { cache: "no-store", headers, signal: controller.signal });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const advertised = Number(response.headers.get("content-length"));
    if (advertised > maxBytes) throw new Error("Response too large");
    if (!response.body) return "";
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parts = [];
    let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error("Response too large");
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join("");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    controller.abort();
    if (reader) { try { await reader.cancel(); } catch (_) {} }
  }
}

export function webUrl(raw) {
  if (typeof raw !== "string" || raw.length > 16384) return "";
  try {
    const u = new URL(raw);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : "";
  } catch (_) { return ""; }
}
