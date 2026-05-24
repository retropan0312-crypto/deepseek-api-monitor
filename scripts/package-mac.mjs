import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as esbuild from "esbuild";

const appName = "DeepSeek Monitor";
const root = process.cwd();
const electronApp = path.join(root, "node_modules", "electron", "dist", "Electron.app");
const releaseDir = path.join(root, "release");
const outApp = path.join(releaseDir, `${appName}.app`);
const appResourceDir = path.join(outApp, "Contents", "Resources", "app");

if (!fs.existsSync(electronApp)) {
  throw new Error("Electron runtime not found. Run install first.");
}

await import("./build-renderer.mjs");

await esbuild.build({
  entryPoints: ["electron/main.ts", "electron/preload.ts"],
  bundle: true,
  platform: "node",
  target: ["node20"],
  external: ["electron", "better-sqlite3"],
  outdir: "dist-electron",
  outExtension: { ".js": ".cjs" }
});

fs.rmSync(outApp, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });
execFileSync("/usr/bin/ditto", [electronApp, outApp]);

fs.rmSync(appResourceDir, { recursive: true, force: true });
fs.mkdirSync(appResourceDir, { recursive: true });

for (const item of ["package.json", "dist", "dist-electron", "assets"]) {
  fs.cpSync(path.join(root, item), path.join(appResourceDir, item), {
    recursive: true,
    dereference: false
  });
}

const runtimeModules = ["better-sqlite3", "bindings", "file-uri-to-path"];
const bundledNodeModules = path.join(appResourceDir, "node_modules");
fs.mkdirSync(bundledNodeModules, { recursive: true });
for (const item of runtimeModules) {
  fs.cpSync(path.join(root, "node_modules", item), path.join(bundledNodeModules, item), {
    recursive: true,
    dereference: false
  });
}

const plist = path.join(outApp, "Contents", "Info.plist");
const plistBuddy = "/usr/libexec/PlistBuddy";
const set = (key, value) => {
  try {
    execFileSync(plistBuddy, ["-c", `Set :${key} ${value}`, plist]);
  } catch {
    execFileSync(plistBuddy, ["-c", `Add :${key} string ${value}`, plist]);
  }
};

set("CFBundleName", appName);
set("CFBundleDisplayName", appName);
set("CFBundleExecutable", "Electron");
set("CFBundleIdentifier", "com.retropan.deepseek-monitor");
set("CFBundleShortVersionString", "0.1.0");
set("CFBundleVersion", "0.1.0");

execFileSync("/usr/bin/xattr", ["-cr", outApp]);
execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", outApp]);
execFileSync("/usr/bin/xattr", ["-cr", outApp]);

console.log(outApp);
