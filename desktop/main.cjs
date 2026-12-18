// Steward Helper desktop app: runs the same server as the Docker image on 127.0.0.1 and shows it in a window.
const { app, BrowserWindow, shell, Menu, session } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");

// Portable build: keep data next to the .exe so the app can live on a USB stick.
function dataDir() {
  if (process.env.JCAM_DATA) return process.env.JCAM_DATA;
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    const old = path.join(process.env.PORTABLE_EXECUTABLE_DIR, "JCAM Reader Data"); // the app's name before 1.5.0
    return fs.existsSync(old) ? old : path.join(process.env.PORTABLE_EXECUTABLE_DIR, "Steward Helper Data");
  }
  return path.join(app.getPath("userData"), "data");
}

// Web links (steward resources live on many union sites) open in the system browser; other schemes
// (file:, custom app protocols) are ignored, except the Contact us email address. http links are allowed because some branch sites lack https.
const openExternal = u => { try { const x = new URL(u); if (((x.protocol === "https:" || x.protocol === "http:") && !x.username && !x.password) || (x.protocol === "mailto:" && x.pathname === "stewardhelper@gmail.com")) shell.openExternal(x.href); } catch { } };

let origin = "";
async function boot() {
  // A fresh secret each launch. The window sends it as a cookie; other programs on this computer
  // and web pages in other browsers don't have it, so they can't use the app's local server.
  const token = crypto.randomBytes(32).toString("hex");
  const appDir = path.join(__dirname, "app");
  const { startServer } = await import(pathToFileURL(path.join(appDir, "server", "server.js")).href);
  const { port } = await startServer({ port: 0, host: "127.0.0.1", dataDir: dataDir(), webDir: path.join(appDir, "web"), startersDir: path.join(appDir, "starters"), formsDir: path.join(appDir, "forms"), password: "", token, flavor: "desktop", accounts: false }); // one person, one computer: never user accounts
  origin = `http://127.0.0.1:${port}`;
  await session.defaultSession.cookies.set({ url: origin, name: "jcam_t", value: token, httpOnly: true, sameSite: "strict" });
  createWindow(origin + "/");
}

function createWindow(url) {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 360, minHeight: 480,
    title: "Steward Helper",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: true, webviewTag: false, navigateOnDragDrop: false }
  });
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (u.startsWith(origin + "/_blob/")) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } }; // an LMOU original
    openExternal(u);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, u) => { if (!u.startsWith(origin + "/")) { e.preventDefault(); openExternal(u); } });
  win.webContents.on("will-attach-webview", e => e.preventDefault());
  win.loadURL(url);
  return win;
}

// The app was called JCAM Reader before 1.5.0: keep using that folder (data, window state) if it's there.
{ const old = path.join(app.getPath("appData"), "JCAM Reader"); if (fs.existsSync(old)) app.setPath("userData", old); }

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  app.on("web-contents-created", (_e, wc) => { wc.on("will-redirect", (e, u) => { if (origin && !u.startsWith(origin + "/")) e.preventDefault(); }); });
  app.whenReady().then(() => {
    // The app needs no camera, microphone, location, notifications or other device access.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === "clipboard-sanitized-write"));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === "clipboard-sanitized-write");
    if (process.platform !== "darwin") Menu.setApplicationMenu(null);
    boot().catch(err => { console.error(err); app.quit(); });
  });
  app.on("window-all-closed", () => app.quit());
}
