import {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  nativeImage,
  nativeTheme,
  screen,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions
} from "electron";
import path from "node:path";
import { closeDatabase, openDatabase } from "./database";
import { registerIpcHandlers } from "./ipc";

const APP_NAME = "DeepSeek Monitor";
const DEFAULT_WINDOW_WIDTH = 549;
const DEFAULT_WINDOW_HEIGHT = 604;
const MIN_WINDOW_WIDTH = 420;
const MIN_WINDOW_HEIGHT = 420;
const MINI_WINDOW_WIDTH = 360;
const MINI_WINDOW_HEIGHT = 220;
const MINI_MIN_WIDTH = 320;
const MINI_MIN_HEIGHT = 190;
const WINDOW_GAP = 22;
let leftWindow: BrowserWindow | null = null;
let rightWindow: BrowserWindow | null = null;
let miniWindow: BrowserWindow | null = null;
let currentMode: "full" | "mini" = "full";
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
      submenu: [
        { label: "小窗口模式", click: () => switchWindowMode("mini") },
        { label: "完整模式", click: () => switchWindowMode("full") },
        { type: "separator" },
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "togglefullscreen" }
      ]
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function loadRenderer(win: BrowserWindow, panel: "left" | "right" | "mini") {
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
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    resizable: true,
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

function createMiniWindow(bounds: { x: number; y: number }) {
  nativeTheme.themeSource = "dark";
  const icon = getAppIcon();

  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: MINI_WINDOW_WIDTH,
    height: MINI_WINDOW_HEIGHT,
    minWidth: MINI_MIN_WIDTH,
    minHeight: MINI_MIN_HEIGHT,
    resizable: true,
    show: false,
    title: "DeepSeek Monitor",
    icon,
    transparent: true,
    hasShadow: false,
    backgroundColor: "#00000000",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 20 },
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  loadRenderer(win, "mini");

  win.once("ready-to-show", () => {
    win.show();
  });

  win.on("closed", () => {
    miniWindow = null;
  });

  return win;
}

function createWindows() {
  const { workArea } = screen.getPrimaryDisplay();
  const totalWidth = DEFAULT_WINDOW_WIDTH * 2 + WINDOW_GAP;
  const baseX = Math.round(workArea.x + (workArea.width - totalWidth) / 2);
  const baseY = Math.round(workArea.y + (workArea.height - DEFAULT_WINDOW_HEIGHT) / 2);

  leftWindow = createMonitorWindow("left", { x: baseX, y: baseY });
  rightWindow = createMonitorWindow("right", { x: baseX + DEFAULT_WINDOW_WIDTH + WINDOW_GAP, y: baseY });
}

function createMiniModeWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const baseX = Math.round(workArea.x + workArea.width - MINI_WINDOW_WIDTH - 28);
  const baseY = Math.round(workArea.y + 28);
  miniWindow = createMiniWindow({ x: baseX, y: baseY });
}

function closeFullWindows() {
  leftWindow?.close();
  rightWindow?.close();
  leftWindow = null;
  rightWindow = null;
}

function closeMiniWindow() {
  miniWindow?.close();
  miniWindow = null;
}

function switchWindowMode(mode: "full" | "mini") {
  if (currentMode === mode) return;
  currentMode = mode;

  if (mode === "mini") {
    closeFullWindows();
    createMiniModeWindow();
    return;
  }

  closeMiniWindow();
  createWindows();
}

function isTrustedRenderer(event: IpcMainInvokeEvent) {
  const url = event.senderFrame?.url ?? "";
  if (process.env.VITE_DEV_SERVER_URL) {
    try {
      return new URL(url).origin === new URL(process.env.VITE_DEV_SERVER_URL).origin;
    } catch {
      return false;
    }
  }

  return url.startsWith("file://") && url.includes("/dist/index.html");
}

function installWindowIpcHandlers() {
  ipcMain.handle("window:setMode", (event, mode: "full" | "mini") => {
    if (!isTrustedRenderer(event)) {
      throw new Error("不可信的窗口控制请求。");
    }

    if (mode !== "full" && mode !== "mini") {
      throw new Error("未知窗口模式。");
    }

    switchWindowMode(mode);
    return { ok: true };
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
  installWindowIpcHandlers();
  openDatabase(app.getPath("userData"));
  registerIpcHandlers();
  createWindows();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (currentMode === "mini") {
        createMiniModeWindow();
      } else {
        createWindows();
      }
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
