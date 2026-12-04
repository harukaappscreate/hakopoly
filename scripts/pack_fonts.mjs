import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FONT_DIR = path.resolve(__dirname, "../../../../published/github/haruka-apps-font");
const OUT_FILE = path.resolve(__dirname, "../src/font_data.js");

function parseBdf(bdfPath, rowsPerGlyph) {
  const lines = readFileSync(bdfPath, "utf8").split(/\r?\n/);
  const glyphs = [];
  let enc = null;
  let inBitmap = false;
  let rows = [];

  for (const line of lines) {
    if (line.startsWith("ENCODING ")) {
      enc = Number.parseInt(line.slice(9).trim(), 10);
    } else if (line === "BITMAP") {
      inBitmap = true;
      rows = [];
    } else if (line === "ENDCHAR") {
      if (enc !== null && rows.length === rowsPerGlyph) {
        glyphs.push({ enc, rows });
      }
      enc = null;
      inBitmap = false;
    } else if (inBitmap && line.trim()) {
      rows.push(Number.parseInt(line.trim(), 16) & 0xff);
    }
  }

  glyphs.sort((a, b) => a.enc - b.enc);
  const chars = glyphs.map((g) => String.fromCodePoint(g.enc)).join("");
  const bytes = Buffer.alloc(glyphs.length * rowsPerGlyph);
  glyphs.forEach((g, idx) => {
    for (let r = 0; r < rowsPerGlyph; r++) {
      bytes[idx * rowsPerGlyph + r] = g.rows[r];
    }
  });

  return {
    count: glyphs.length,
    rowsPerGlyph,
    chars,
    b64: bytes.toString("base64"),
  };
}

const f6 = parseBdf(path.join(FONT_DIR, "haruka_apps_6x6.bdf"), 6);
const f8 = parseBdf(path.join(FONT_DIR, "haruka_apps_8.bdf"), 8);

const out = `// Auto-generated from haruka-apps-font (MIT License, Copyright (c) 2026 haruka_apps)
export const FONT6_CHARS = ${JSON.stringify(f6.chars)};
export const FONT6_B64 = ${JSON.stringify(f6.b64)};
export const FONT8_CHARS = ${JSON.stringify(f8.chars)};
export const FONT8_B64 = ${JSON.stringify(f8.b64)};
`;

writeFileSync(OUT_FILE, out, "utf8");
console.log(
  `Packed fonts -> src/font_data.js (${Buffer.byteLength(out, "utf8")} B; 6x6:${f6.count}, 8x8:${f8.count})`
);
