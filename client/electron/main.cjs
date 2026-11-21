const { app, BrowserWindow, net, protocol, session } = require("electron");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const dist = path.resolve(__dirname, "../dist");
const lanConfig = path.join(dist, "lan-origin.json");
const appUrl = existsSync(lanConfig) ? JSON.parse(readFileSync(lanConfig, "utf8")) : "crm://app/index.html";

protocol.registerSchemesAsPrivileged([
  { scheme: "crm", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

async function serveAsset(request) {
  try {
    const url = new URL(request.url);
    if (url.host !== "app" || request.method !== "GET") return new Response(null, { status: 404 });
    const requested = path.resolve(dist, "." + decodeURIComponent(url.pathname));
    if (!requested.startsWith(dist + path.sep)) return new Response(null, { status: 404 });
    return await net.fetch(pathToFileURL(requested).href);
  } catch {
    return new Response(null, { status: 404 });
  }
}

function openWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 680,
    minHeight: 520,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", event => event.preventDefault());
  win.webContents.on("will-redirect", event => event.preventDefault());
  win.webContents.on("will-attach-webview", event => event.preventDefault());
  void win.loadURL(appUrl);
}

app.whenReady().then(() => {
  protocol.handle("crm", serveAsset);
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  openWindow();
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) openWindow(); });
});

app.on("window-all-closed", () => { app.quit(); });
