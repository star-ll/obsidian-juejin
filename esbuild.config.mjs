import esbuild from "esbuild";
import process from "process";

const mode = process.argv[2] ?? "dev";

if (mode === "test") {
  await esbuild.build({
    entryPoints: ["tests/test.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    outfile: "tests/out.mjs",
    logLevel: "info",
  });
  process.exit(0);
}

const prod = mode === "production";
const context = await esbuild.context({
  banner: { js: "/* Juejin for Obsidian - MIT */" },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", "crypto", "zlib", "node:crypto", "node:zlib", "@codemirror/*", "@lezer/*"],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
