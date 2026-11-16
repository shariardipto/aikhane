// Builds the extension (Node, for VS Code) and its panel (the webview: script + styles) into dist/.
//   node build.mjs           once, minified
//   node build.mjs --watch   rebuild on change (for F5 debugging)
import { copyFileSync, mkdirSync } from "node:fs";
import * as esbuild from "esbuild";

const watch = process.argv.includes("--watch");
const common = { bundle: true, sourcemap: watch, minify: !watch, logLevel: "info" };

/** @type {esbuild.BuildOptions} */
const extension = {
  ...common,
  entryPoints: ["src/extension.ts"],
  outfile: "dist/extension.js",
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
};

/** @type {esbuild.BuildOptions} */
const webview = {
  ...common,
  entryPoints: { webview: "webview/main.ts" },
  outdir: "dist",
  platform: "browser",
  format: "iife",
  target: "es2022",
  // AiKhane's fonts (the pixel labels, the serif wordmark): copied next to webview.css, which points at them.
  loader: { ".ttf": "file", ".woff2": "file" },
  assetNames: "fonts/[name]-[hash]",
};

if (watch) {
  const contexts = await Promise.all([esbuild.context(extension), esbuild.context(webview)]);
  await Promise.all(contexts.map((c) => c.watch()));
} else {
  await Promise.all([esbuild.build(extension), esbuild.build(webview)]);
}

// The fonts' licences go with them (CC0 and SIL Open Font License).
mkdirSync("dist/fonts", { recursive: true });
for (const f of ["PixelOperatorHB-LICENSE.txt", "InstrumentSerif-LICENSE.txt"]) copyFileSync(`webview/fonts/${f}`, `dist/fonts/${f}`);
