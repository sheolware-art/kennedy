"use strict";

function isAppOrigin(raw, port) {
  try {
    const u = new URL(raw);
    return Number.isInteger(port) && port > 0 && u.protocol === "http:" &&
      u.hostname === "127.0.0.1" && Number(u.port) === port &&
      !u.username && !u.password;
  } catch (_) { return false; }
}

function isAppDocument(raw, port) {
  if (!isAppOrigin(raw, port)) return false;
  const u = new URL(raw);
  return (u.pathname === "/" || u.pathname === "/index.html") && !u.search;
}

function trustedSender(event, win, port) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    isAppDocument(event.senderFrame.url, port);
}

function requestHeaders(details, win, port, token) {
  const headers = { ...details.requestHeaders };
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === "x-kennedy-token") delete headers[name];
  }
  if (isAppOrigin(details.url, port)) {
    if (!win || win.isDestroyed() || details.webContentsId !== win.webContents.id)
      return { cancel: true };
    const u = new URL(details.url);
    if ((details.resourceType === "mainFrame" && !isAppDocument(details.url, port)) ||
        details.resourceType === "subFrame") return { cancel: true };
    if (details.resourceType === "script" &&
        !/^\/(?:js|vendor)\/[^?]+\.js$/.test(u.pathname)) return { cancel: true };
    headers["X-Kennedy-Token"] = token;
  }
  return { requestHeaders: headers };
}

module.exports = { isAppOrigin, isAppDocument, trustedSender, requestHeaders };
