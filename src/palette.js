// 64-color retro palette, 4x4 Bayer matrix, linear->sRGB converter, and Bayer shade LUT.

export const BAYER4 = new Uint8Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
]);

// Cohesive 64-color palette: grays, space darks, warm/cool hues, neons, skin/earth tones.
export const DEFAULT_HEX_PALETTE = [
  "#000000", "#0b0e18", "#161b2e", "#222940", "#333c57", "#485470", "#657392", "#8b9bb4",
  "#b4c2d8", "#dde5f0", "#ffffff", "#3a1d2a", "#6e253b", "#a92f41", "#e43b44", "#ff7777",
  "#ffb3a7", "#4a2216", "#7a3620", "#b85828", "#e88234", "#f7b538", "#fee761", "#fff7b2",
  "#132b20", "#1f4e34", "#267346", "#38b764", "#73d673", "#a7f070", "#13293d", "#184664",
  "#1d708c", "#28a6b5", "#41debf", "#94f7e6", "#161d42", "#22316b", "#29549c", "#3b7dd8",
  "#4fa4f7", "#8ae0ff", "#241740", "#3f2269", "#653191", "#9246c2", "#c66be0", "#f2a6ff",
  "#3d1633", "#6b1f52", "#a3296e", "#d63e8e", "#ff73b6", "#ffbfd9", "#2e241c", "#523d2d",
  "#785a42", "#a37c59", "#c9a37d", "#ebcca6", "#23302c", "#425951", "#68857a", "#9fb8ab",
];

export const PALETTE_SIZE = 64;
export const SHADE_LEVELS = 9; // 0 (darkest) .. 8 (brightest)

export const palR = new Uint8Array(PALETTE_SIZE);
export const palG = new Uint8Array(PALETTE_SIZE);
export const palB = new Uint8Array(PALETTE_SIZE);
export const palABGR = new Uint32Array(PALETTE_SIZE);

export const shadeA = new Uint8Array(PALETTE_SIZE * SHADE_LEVELS);
export const shadeB = new Uint8Array(PALETTE_SIZE * SHADE_LEVELS);
export const shadeMix = new Uint8Array(PALETTE_SIZE * SHADE_LEVELS); // 0..16 vs BAYER4 (0..15)

const nearestCache = new Map();

export function linearToSrgbByte(v) {
  const c = v <= 0 ? 0 : v >= 1 ? 1 : v;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

export function nearestColor(r, g, b) {
  const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
  const hit = nearestCache.get(key);
  if (hit !== undefined) return hit;
  let best = 0;
  let bestDist = 1e12;
  for (let i = 0; i < PALETTE_SIZE; i++) {
    const dr = r - palR[i];
    const dg = g - palG[i];
    const db = b - palB[i];
    // Perceptual luminance weighting
    const d = dr * dr * 3 + dg * dg * 4 + db * db * 2;
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  nearestCache.set(key, best);
  return best;
}

export function rebuildShadeTable() {
  for (let c = 0; c < PALETTE_SIZE; c++) {
    const br = palR[c];
    const bg = palG[c];
    const bb = palB[c];
    for (let lv = 0; lv < SHADE_LEVELS; lv++) {
      const idx = c * SHADE_LEVELS + lv;
      if (c === 0) {
        shadeA[idx] = 0;
        shadeB[idx] = 0;
        shadeMix[idx] = 0;
        continue;
      }
      const k = 0.22 + (lv / (SHADE_LEVELS - 1)) * 0.86;
      const tr = Math.min(255, Math.round(br * k));
      const tg = Math.min(255, Math.round(bg * k));
      const tb = Math.min(255, Math.round(bb * k));
      const p1 = nearestColor(tr, tg, tb);
      // Pick companion color toward black or highlight for subtle 4x4 Bayer dithering
      const errR = tr - palR[p1];
      const errG = tg - palG[p1];
      const errB = tb - palB[p1];
      const p2 = nearestColor(
        Math.max(0, Math.min(255, palR[p1] + errR * 2)),
        Math.max(0, Math.min(255, palG[p1] + errG * 2)),
        Math.max(0, Math.min(255, palB[p1] + errB * 2))
      );
      if (p1 === p2) {
        shadeA[idx] = p1;
        shadeB[idx] = p1;
        shadeMix[idx] = 0;
      } else {
        const vx = palR[p2] - palR[p1];
        const vy = palG[p2] - palG[p1];
        const vz = palB[p2] - palB[p1];
        const denom = vx * vx * 3 + vy * vy * 4 + vz * vz * 2;
        const proj = denom > 0
          ? ((tr - palR[p1]) * vx * 3 + (tg - palG[p1]) * vy * 4 + (tb - palB[p1]) * vz * 2) / denom
          : 0;
        const m = Math.max(0, Math.min(16, Math.round(proj * 16)));
        shadeA[idx] = p1;
        shadeB[idx] = p2;
        shadeMix[idx] = m;
      }
    }
  }
}

export function setPalette(hexList) {
  nearestCache.clear();
  for (let i = 0; i < PALETTE_SIZE; i++) {
    const hex = (hexList[i] || DEFAULT_HEX_PALETTE[i] || "#000000").replace("#", "");
    const n = Number.parseInt(hex, 16) || 0;
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    palR[i] = r;
    palG[i] = g;
    palB[i] = b;
    palABGR[i] = (255 << 24) | (b << 16) | (g << 8) | r;
  }
  rebuildShadeTable();
}

setPalette(DEFAULT_HEX_PALETTE);
