import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";

const outdir = path.resolve("dist");
const assetsDir = path.join(outdir, "assets");

fs.rmSync(outdir, { recursive: true, force: true });
fs.mkdirSync(assetsDir, { recursive: true });

await esbuild.build({
  entryPoints: ["src/main.tsx"],
  bundle: true,
  sourcemap: true,
  minify: false,
  format: "esm",
  target: ["chrome120"],
  outfile: path.join(assetsDir, "main.js"),
  loader: {
    ".svg": "dataurl"
  }
});

fs.writeFileSync(
  path.join(outdir, "index.html"),
  `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>DeepSeek Monitor</title>
    <link rel="stylesheet" href="./assets/main.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./assets/main.js"></script>
  </body>
</html>
`
);
