// JCAM Reader desktop app: runs the same server as the Docker image on 127.0.0.1 and shows it in a window.
const { app, BrowserWindow, shell, Menu } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// Portable build: keep data next to the .exe so the app can live on a USB stick.
function dataDir() {
  if (process.env.JCAM_DATA) return process.env.JCAM_DATA;
  if (process.env.PORTABLE_EXECUTABLE_DIR) return path.join(process.env.PORTABLE_EXECUTABLE_DIR, "JCAM Reader Data");
  return path.join(app.getPath("userData"), "data");
}

let origin = "";
async function boot() {
  const appDir = path.join(__dirname, "app");
  const { startServer } = await import(pathToFileURL(path.join(appDir, "server", "server.js")).href);
  const { port } = await startServer({ port: 0, host: "127.0.0.1", dataDir: dataDir(), webDir: path.join(appDir, "web"), password: "" });
  origin = `http://127.0.0.1:${port}`;
  createWindow(origin + "/");
}

function createWindow(url) {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 360, minHeight: 480,
    title: "JCAM Reader",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true }
  });
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (u.startsWith(origin + "/")) return { action: "allow" }; // e.g. an LMOU original opened in its own window
    if (/^https:\/\//.test(u)) shell.openExternal(u);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, u) => { if (!u.startsWith(origin + "/")) { e.preventDefault(); if (/^https:\/\//.test(u)) shell.openExternal(u); } });
  win.loadURL(url);
  return win;
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  app.whenReady().then(() => {
    if (process.platform !== "darwin") Menu.setApplicationMenu(null);
    boot().catch(err => { console.error(err); app.quit(); });
  });
  app.on("window-all-closed", () => app.quit());
}
