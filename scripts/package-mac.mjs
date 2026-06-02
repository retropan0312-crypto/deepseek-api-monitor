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
const appIconset = path.join(releaseDir, "DeepSeekMonitor.iconset");
const appIcon = path.join(outApp, "Contents", "Resources", "DeepSeekMonitor.icns");

function writeIcns(entries, outputPath) {
  const chunks = entries.map((entry) => {
    const data = fs.readFileSync(entry.file);
    const chunk = Buffer.alloc(8 + data.length);
    chunk.write(entry.type, 0, 4, "ascii");
    chunk.writeUInt32BE(chunk.length, 4);
    data.copy(chunk, 8);
    return chunk;
  });
  const totalLength = 8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const header = Buffer.alloc(8);
  header.write("icns", 0, 4, "ascii");
  header.writeUInt32BE(totalLength, 4);
  fs.writeFileSync(outputPath, Buffer.concat([header, ...chunks], totalLength));
}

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

const originalExecutable = path.join(outApp, "Contents", "MacOS", "Electron");
const renamedExecutable = path.join(outApp, "Contents", "MacOS", appName);
if (fs.existsSync(originalExecutable)) {
  fs.renameSync(originalExecutable, renamedExecutable);
}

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
set("CFBundleExecutable", appName);
set("CFBundleIdentifier", "com.retropan.deepseek-monitor");
set("CFBundleShortVersionString", "0.1.0");
set("CFBundleVersion", "0.1.0");
set("CFBundleIconFile", "DeepSeekMonitor.icns");

fs.rmSync(appIconset, { recursive: true, force: true });
fs.mkdirSync(appIconset, { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  execFileSync("/usr/bin/sips", [
    "-z",
    String(size),
    String(size),
    path.join(root, "assets", "app-icon.png"),
    "--out",
    path.join(appIconset, `icon_${size}x${size}.png`)
  ]);
  execFileSync("/usr/bin/sips", [
    "-z",
    String(size * 2),
    String(size * 2),
    path.join(root, "assets", "app-icon.png"),
    "--out",
    path.join(appIconset, `icon_${size}x${size}@2x.png`)
  ]);
}
writeIcns(
  [
    { type: "icp4", file: path.join(appIconset, "icon_16x16.png") },
    { type: "icp5", file: path.join(appIconset, "icon_32x32.png") },
    { type: "icp6", file: path.join(appIconset, "icon_32x32@2x.png") },
    { type: "ic07", file: path.join(appIconset, "icon_128x128.png") },
    { type: "ic08", file: path.join(appIconset, "icon_256x256.png") },
    { type: "ic09", file: path.join(appIconset, "icon_512x512.png") },
    { type: "ic10", file: path.join(appIconset, "icon_512x512@2x.png") }
  ],
  appIcon
);
fs.rmSync(appIconset, { recursive: true, force: true });

execFileSync("/usr/bin/xattr", ["-cr", outApp]);
execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", outApp]);
execFileSync("/usr/bin/xattr", ["-cr", outApp]);

console.log(outApp);
