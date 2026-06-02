import { app, BrowserWindow, Menu, nativeImage, nativeTheme, screen, type MenuItemConstructorOptions } from "electron";
import path from "node:path";
import { closeDatabase, openDatabase } from "./database";
import { registerIpcHandlers } from "./ipc";

const APP_NAME = "DeepSeek Monitor";
let leftWindow: BrowserWindow | null = null;
let rightWindow: BrowserWindow | null = null;
let isQuitting = false;

function getIconPath() {
  return path.join(app.getAppPath(), "assets", "app-icon.png");
}

function getAppIcon() {
  return nativeImage.createFromPath(getIconPath());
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

function loadRenderer(win: BrowserWindow, panel: "left" | "right") {
  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    const url = new URL(devServerUrl);
    url.searchParams.set("panel", panel);
    win.loadURL(url.toString());
  } else {
    win.loadFile(path.join(app.getAppPath(), "dist", "index.html"), { query: { panel } });
  }
}

function createMonitorWindow(panel: "left" | "right", bounds: { x: number; y: number }) {
  nativeTheme.themeSource = "dark";
  const icon = getAppIcon();

  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: 549,
    height: 604,
    minWidth: 549,
    minHeight: 604,
    maxWidth: 549,
    maxHeight: 604,
    resizable: false,
    show: false,
    title: "DeepSeek Monitor",
    icon,
    transparent: true,
    hasShadow: false,
    backgroundColor: "#00000000",
    ...(panel === "left"
      ? {
          titleBarStyle: "hiddenInset" as const,
          trafficLightPosition: { x: 18, y: 28 }
        }
      : {
          frame: false
        }),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  loadRenderer(win, panel);

  win.once("ready-to-show", () => {
    win.show();
  });

  win.on("closed", () => {
    if (panel === "left") {
      leftWindow = null;
      if (!isQuitting) rightWindow?.close();
    } else {
      rightWindow = null;
    }
  });

  return win;
}

function createWindows() {
  const { workArea } = screen.getPrimaryDisplay();
  const totalWidth = 549 * 2 + 22;
  const baseX = Math.round(workArea.x + (workArea.width - totalWidth) / 2);
  const baseY = Math.round(workArea.y + (workArea.height - 604) / 2);

  leftWindow = createMonitorWindow("left", { x: baseX, y: baseY });
  rightWindow = createMonitorWindow("right", { x: baseX + 571, y: baseY });
}

app.setName(APP_NAME);

app.whenReady().then(() => {
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion()
  });
  app.dock?.setIcon(getAppIcon());
  installApplicationMenu();
  openDatabase(app.getPath("userData"));
  registerIpcHandlers();
  createWindows();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindows();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  isQuitting = true;
  closeDatabase();
});
