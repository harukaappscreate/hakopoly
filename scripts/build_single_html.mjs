import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const MODULE_ORDER = [
  "font_data.js",
  "palette.js",
  "font.js",
  "glb.js",
  "renderer.js",
  "audio.js",
  "input.js",
  "save.js",
  "hakopoly.js",
];

const MAX_ENGINE_BYTES = 65536;

function stripModuleSyntax(code) {
  return code
    .replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^\s*export\s+default\s+HakoPoly;\s*$/gm, "")
    .replace(/^\s*export\s+(?=(const|let|var|function|class)\b)/gm, "");
}

/**
 * Lexical JS comment + safe whitespace minifier preserving strings, template literals, and regexes.
 */
function minifyJs(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  let prevTok = "";

  const isIdent = (c) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "_" || c === "$";
  const regexAllowedAfter = new Set(["", "(", "[", "{", ",", ";", "=", ":", "!", "&", "|", "?", "+", "-", "*", "/", "%", "<", ">", "~", "^", "return", "typeof", "throw", "case", "else"]);

  while (i < n) {
    const c = src[i];
    const next = src[i + 1];

    // Single-line comment
    if (c === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    // Multi-line comment
    if (c === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    // String or template literal
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      let s = q;
      i += 1;
      while (i < n) {
        const ch = src[i++];
        s += ch;
        if (ch === "\\" && i < n) {
          s += src[i++];
        } else if (q === "`" && ch === "$" && src[i] === "{") {
          s += "{";
          i += 1;
          let depth = 1;
          while (i < n && depth > 0) {
            const ic = src[i++];
            s += ic;
            if (ic === "\\" && i < n) s += src[i++];
            else if (ic === "{") depth += 1;
            else if (ic === "}") depth -= 1;
          }
        } else if (ch === q) {
          break;
        }
      }
      out += s;
      prevTok = q;
      continue;
    }
    // Regex literal heuristic
    if (c === "/" && regexAllowedAfter.has(prevTok)) {
      let s = "/";
      i += 1;
      let inClass = false;
      while (i < n) {
        const ch = src[i++];
        s += ch;
        if (ch === "\\" && i < n) s += src[i++];
        else if (ch === "[") inClass = true;
        else if (ch === "]") inClass = false;
        else if (ch === "/" && !inClass) break;
      }
      while (i < n && isIdent(src[i])) s += src[i++];
      out += s;
      prevTok = "/";
      continue;
    }
    // Whitespace
    if (c === " " || c === "\t" || c === "\r" || c === "\n") {
      let hasNewline = c === "\n";
      while (i < n && (src[i] === " " || src[i] === "\t" || src[i] === "\r" || src[i] === "\n")) {
        if (src[i] === "\n") hasNewline = true;
        i += 1;
      }
      const prevChar = out[out.length - 1] || "";
      const nextChar = src[i] || "";
      if (isIdent(prevChar) && isIdent(nextChar)) {
        out += hasNewline ? "\n" : " ";
      } else if (
        hasNewline &&
        (prevChar === "}" || prevChar === "]" || prevChar === ")" || prevChar === "`" || prevChar === '"' || prevChar === "'" || isIdent(prevChar)) &&
        nextChar &&
        !/^[.,;)\]}?:+\-*/=<>&|]/.test(nextChar)
      ) {
        out += "\n";
      } else if ((prevChar === "+" && nextChar === "+") || (prevChar === "-" && nextChar === "-") || (prevChar === "/" && (nextChar === "/" || nextChar === "*"))) {
        out += " ";
      }
      continue;
    }
    // Identifier / keyword token
    if (isIdent(c)) {
      let word = "";
      while (i < n && isIdent(src[i])) word += src[i++];
      out += word;
      prevTok = word;
      continue;
    }
    out += c;
    prevTok = c;
    i += 1;
  }
  return out;
}

export function buildEngineBundle() {
  const parts = MODULE_ORDER.map((file) =>
    stripModuleSyntax(readFileSync(path.join(ROOT, "src", file), "utf8"))
  );
  const rawBundle = `(function(){\n"use strict";\n${parts.join("\n")}\nglobalThis.HakoPoly=HakoPoly;\n})();\n`;
  const minBundle = minifyJs(rawBundle);
  // Syntax check bundled JS via V8 parser
  new vm.Script(minBundle, { filename: "hakopoly.min.js" });
  return minBundle;
}

export function buildVpadBundle() {
  const rawVpad = readFileSync(path.join(ROOT, "vendor", "vpad-pyxel-dpad.js"), "utf8");
  const minVpad = minifyJs(rawVpad);
  new vm.Script(minVpad, { filename: "vpad-pyxel-dpad.js" });
  return minVpad;
}

// License notices kept in every built HTML (the minifier removes source comments).
// The audio code is a port of Pyxel 3.0.5, whose MIT License requires this notice in copies.
export function buildLicenseBanner() {
  const pyxelLicense = readFileSync(path.join(ROOT, "THIRD_PARTY_NOTICES.md"), "utf8")
    .split("```")[1]
    .trim();
  const ownLicense = readFileSync(path.join(ROOT, "LICENSE"), "utf8").trim();
  const text = [
    "hakopoly (with haruka-apps-font and web-game-vpad, by the same author):",
    "",
    ownLicense,
    "",
    "----",
    "The audio code is ported from Pyxel 3.0.5 (https://github.com/kitao/pyxel):",
    "",
    pyxelLicense,
  ].join("\n");
  return `<!--\n${text.replace(/--/g, "- -")}\n-->\n`;
}

const escHtml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// gameDir: a folder with game.js and (optional) assets/*.glb
export function buildGameHtml(rawTitle, gameDir, engineJs, vpadJs) {
  const title = escHtml(rawTitle);
  const assetsDir = path.join(gameDir, "assets");
  const assetsObj = {};
  if (existsSync(assetsDir)) {
    for (const fn of readdirSync(assetsDir).sort()) {
      if (fn.toLowerCase().endsWith(".glb")) {
        assetsObj[fn] = readFileSync(path.join(assetsDir, fn)).toString("base64");
      }
    }
  }
  const gameFile = path.join(gameDir, "game.js");
  if (!existsSync(gameFile)) throw new Error(`game.js not found in ${gameDir}`);
  const gameJs = minifyJs(readFileSync(gameFile, "utf8"));
  new vm.Script(gameJs, { filename: gameFile });

  // Escape closing script sequences cleanly if any appear
  const safeJson = JSON.stringify(assetsObj).replace(/<\/script>/gi, "<\\/script>");

  return `<!DOCTYPE html>
${buildLicenseBanner()}<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="icon" href="data:,">
<title>${title} | hakopoly</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;height:100%;background:#090b12;color:#e5ebf5;font-family:monospace,sans-serif;overflow-x:hidden;touch-action:manipulation}
.tp-wrap{display:flex;flex-direction:column;align-items:center;justify-content:space-between;min-height:100vh;width:100%;max-width:100vw;padding:8px}
.tp-bar{width:100%;max-width:960px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 8px;background:#131726;border:1px solid #26304a;border-radius:8px;font-size:12px}
.tp-title{font-weight:700;color:#8ae0ff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tp-btns{display:flex;gap:6px;flex-shrink:0}
.tp-btns button{background:#1d253b;color:#e5ebf5;border:1px solid #354369;border-radius:6px;padding:4px 9px;font-size:11px;cursor:pointer}
.tp-stage{flex:1;width:100%;max-width:960px;display:flex;align-items:center;justify-content:center;padding:6px 0;min-height:0}
#tp-screen{width:100%;max-height:78vh;aspect-ratio:16/9;object-fit:contain;background:#000;image-rendering:pixelated;border:1px solid #2a3450;border-radius:6px;display:block}
@media(max-width:820px),(pointer:coarse){.tp-stage{align-items:flex-start;padding-top:8px}#tp-screen{max-height:54vh}}
</style>
</head>
<body>
<div class="tp-wrap">
  <div class="tp-bar">
    <span class="tp-title">${title}</span>
    <div class="tp-btns">
      <button id="tp-mute" type="button">音:ON</button>
    </div>
  </div>
  <div class="tp-stage">
    <canvas id="tp-screen" width="320" height="180"></canvas>
  </div>
</div>
<script>globalThis.__HAKOPOLY_ASSETS__=${safeJson};</script>
<script>${vpadJs}</script>
<script>${engineJs}</script>
<script>${gameJs}</script>
</body>
</html>
`;
}

function buildEngineChecked() {
  const engineJs = buildEngineBundle();
  const vpadJs = buildVpadBundle();
  const engineBytes = Buffer.byteLength(engineJs, "utf8");
  const engineGz = zlib.gzipSync(engineJs).length;
  const vpadBytes = Buffer.byteLength(vpadJs, "utf8");
  console.log(`Engine bundle: ${engineBytes} B (${(engineBytes / 1024).toFixed(2)} KB), gzip ${engineGz} B | web-game-vpad: ${vpadBytes} B`);
  if (engineBytes > MAX_ENGINE_BYTES) {
    throw new Error(`Engine size ${engineBytes} B exceeds 64 KB (${MAX_ENGINE_BYTES} B) limit!`);
  }
  return { engineJs, vpadJs, engineBytes, engineGz, vpadBytes };
}

function writeHtml(outPath, html) {
  writeFileSync(outPath, html, "utf8");
  const htmlBytes = Buffer.byteLength(html, "utf8");
  const htmlGz = zlib.gzipSync(html).length;
  console.log(`Built ${outPath}: ${htmlBytes} B (${(htmlBytes / 1024).toFixed(2)} KB), gzip ${htmlGz} B`);
  return { htmlBytes, htmlGz };
}

/** Builds one game folder into one HTML file (default: <folder>/<folder name>.html). */
export function buildGame(gameDir, title, outPath) {
  const dir = path.resolve(gameDir);
  const { engineJs, vpadJs } = buildEngineChecked();
  const out = path.resolve(outPath || path.join(dir, `${path.basename(dir)}.html`));
  return { out, ...writeHtml(out, buildGameHtml(title || path.basename(dir), dir, engineJs, vpadJs)) };
}

export function buildAll() {
  const { engineJs, vpadJs, engineBytes, engineGz, vpadBytes } = buildEngineChecked();

  const samples = [
    ["STAR DRIFT", "star_drift", "dist/star_drift.html"],
    ["HAKO SHIFT", "hako_shift", "dist/hako_shift.html"],
  ];

  const report = { engineBytes, engineGz, vpadBytes, htmls: {} };
  for (const [title, dir, outRel] of samples) {
    const html = buildGameHtml(title, path.join(ROOT, "samples", dir), engineJs, vpadJs);
    report.htmls[outRel] = writeHtml(path.join(ROOT, outRel), html);
  }
  return report;
}

// Usage:
//   node scripts/build_single_html.mjs                       -> rebuild the two samples into dist/
//   node scripts/build_single_html.mjs <game folder> [--title "MY GAME"] [--out my_game.html]
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const args = process.argv.slice(2);
  const opt = (k) => {
    const i = args.indexOf(k);
    if (i < 0) return undefined;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const title = opt("--title");
  const out = opt("--out");
  if (args.length) buildGame(args[0], title, out);
  else buildAll();
}
