import { FONT6_B64, FONT6_CHARS, FONT8_B64, FONT8_CHARS } from "./font_data.js";

function b64ToBytes(b64) {
  if (typeof atob === "function") {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, "base64"));
}

function buildFont(chars, b64, rows) {
  const data = b64ToBytes(b64);
  const map = new Map();
  let i = 0;
  for (const ch of chars) {
    map.set(ch, i * rows);
    i += 1;
  }
  return { data, map, rows };
}

const f6 = buildFont(FONT6_CHARS, FONT6_B64, 6);
const f8 = buildFont(FONT8_CHARS, FONT8_B64, 8);

// Normalize common full-width punctuation to ASCII present in haruka_apps_8.bdf
const FALLBACK_CHAR_MAP = {
  "！": "!",
  "？": "?",
  "：": ":",
  "　": " ",
};

/**
 * Draws crisp haruka_apps pixel font text into indexed framebuffer `fb`.
 * Automatically selects 8x8 Japanese font when non-ASCII characters are present.
 */
export function drawText(fb, fbW, fbH, x, y, text, color = 10, scale = 1, prefer8 = false) {
  const s = String(text ?? "");
  let use8 = prefer8;
  if (!use8) {
    for (let i = 0; i < s.length; i++) {
      if (s.charCodeAt(i) > 127) {
        use8 = true;
        break;
      }
    }
  }
  const font = use8 ? f8 : f6;
  const adv = (use8 ? 8 : 6) * scale;
  const rows = font.rows;
  const c = color & 63;
  let cx = Math.round(x);
  let cy = Math.round(y);

  for (const rawCh of s) {
    if (rawCh === "\n") {
      cx = Math.round(x);
      cy += adv;
      continue;
    }
    const ch = FALLBACK_CHAR_MAP[rawCh] || rawCh;
    let off = font.map.get(ch);
    if (off === undefined && use8) off = f6.map.get(ch);
    if (off !== undefined) {
      const src = use8 && font.map.has(ch) ? font.data : use8 && f6.map.has(ch) ? f6.data : font.data;
      const gRows = use8 && !font.map.has(ch) && f6.map.has(ch) ? 6 : rows;
      const gW = gRows === 8 ? 8 : 6;
      for (let r = 0; r < gRows; r++) {
        const bits = src[off + r];
        if (!bits) continue;
        for (let col = 0; col < gW; col++) {
          if ((bits & (128 >> col)) === 0) continue;
          const px0 = cx + col * scale;
          const py0 = cy + r * scale;
          for (let sy = 0; sy < scale; sy++) {
            const py = py0 + sy;
            if (py < 0 || py >= fbH) continue;
            const rowBase = py * fbW;
            for (let sx = 0; sx < scale; sx++) {
              const px = px0 + sx;
              if (px >= 0 && px < fbW) fb[rowBase + px] = c;
            }
          }
        }
      }
    } else if (ch.trim() !== "") {
      // Not in the font (e.g. kanji): draw a small box so the missing character is visible.
      const gW = (use8 ? 8 : 6) * scale;
      const gH = rows * scale;
      for (let py = cy + scale; py < cy + gH - scale; py++) {
        if (py < 0 || py >= fbH) continue;
        for (let px = cx + scale; px < cx + gW - 2 * scale; px++) {
          if (px < 0 || px >= fbW) continue;
          const edge = py < cy + 2 * scale || py >= cy + gH - 2 * scale || px < cx + 2 * scale || px >= cx + gW - 3 * scale;
          if (edge) fb[py * fbW + px] = c;
        }
      }
    }
    cx += adv;
  }
}

export function measureTextWidth(text, scale = 1, prefer8 = false) {
  const s = String(text ?? "");
  let use8 = prefer8;
  if (!use8) {
    for (let i = 0; i < s.length; i++) {
      if (s.charCodeAt(i) > 127) {
        use8 = true;
        break;
      }
    }
  }
  const adv = (use8 ? 8 : 6) * scale;
  let maxW = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch === "\n") {
      if (cur > maxW) maxW = cur;
      cur = 0;
    } else {
      cur += adv;
    }
  }
  return Math.max(maxW, cur);
}
