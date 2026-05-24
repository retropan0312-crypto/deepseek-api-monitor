import { app, BrowserWindow, Menu, nativeImage, nativeTheme, type MenuItemConstructorOptions } from "electron";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { closeDatabase, openDatabase } from "./database";
import { registerIpcHandlers } from "./ipc";

const APP_NAME = "DeepSeek Monitor";
let mainWindow: BrowserWindow | null = null;

function getIconPath() {
  return path.join(app.getAppPath(), "assets", "app-icon.png");
}

function getAppIcon() {
  return nativeImage.createFromPath(getIconPath());
}

function migrateLegacyUserData() {
  const newUserData = app.getPath("userData");
  const legacyUserDataCandidates = [
    path.join(app.getPath("appData"), "deepseek-api-monitor"),
    path.join(app.getPath("appData"), "Electron")
  ];
  const dbName = "deepseek-monitor.sqlite";
  const newDb = path.join(newUserData, dbName);
  const legacyDb = legacyUserDataCandidates.map((dir) => path.join(dir, dbName)).find((file) => fs.existsSync(file));

  if (!legacyDb || databaseHasApiKey(newDb)) {
    return;
  }

  fs.mkdirSync(newUserData, { recursive: true });
  fs.copyFileSync(legacyDb, newDb);
}

function databaseHasApiKey(databasePath: string) {
  if (!fs.existsSync(databasePath)) return false;

  try {
    const database = new Database(databasePath, { readonly: true });
    const row = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'")
      .get();
    const hasKey = row
      ? Boolean(database.prepare("SELECT value FROM settings WHERE key = 'deepseek_api_key' LIMIT 1").get())
      : false;
    database.close();
    return hasKey;
  } catch {
    return false;
  }
}

function installApplicationMenu() {
  const template: MenuItemConstructorOptions[] = [
    {
      label: APP_NAME,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" }
      ]
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "View",
      submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "togglefullscreen" }]
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  nativeTheme.themeSource = "dark";
  const icon = getAppIcon();

  mainWindow = new BrowserWindow({
    width: 880,
    height: 620,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: "DeepSeek Monitor",
    icon,
    transparent: true,
    backgroundColor: "#11181a",
    vibrancy: "under-window",
    visualEffectState: "active",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(app.getAppPath(), "dist", "index.html"));
  }

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });
}

app.setName(APP_NAME);

app.whenReady().then(() => {
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion()
  });
  app.dock?.setIcon(getAppIcon());
  installApplicationMenu();
  migrateLegacyUserData();
  openDatabase(app.getPath("userData"));
  registerIpcHandlers();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  closeDatabase();
});
