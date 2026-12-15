// ============================================================
// FIND IT! — symbols.js
// Os 57 símbolos (mesma lista do jogo original) desenhados com Twemoji
// (gratuito, CC-BY 4.0), para ficarem iguais em qualquer aparelho.
// Monta um "atlas": uma única textura com todos os símbolos — 1 textura na
// placa de vídeo em vez de 57, o que deixa o 3D bem mais leve.
// ============================================================
import { SYMBOLS } from './symbols-data.js';

export const SYMBOL_POOL = SYMBOLS.map(([e]) => e);
const SVG = new Map(SYMBOLS);

export const ATLAS_COLS = 8;            // 8 × 8 = 64 células (usamos 57)
const urlCache = new Map();

export function symbolURL(sym) {
  if (urlCache.has(sym)) return urlCache.get(sym);
  const svg = SVG.get(sym);
  const url = svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : '';
  urlCache.set(sym, url);
  return url;
}

export function symbolIndex(sym) { return SYMBOL_POOL.indexOf(sym); }

function loadImg(src) {
  return new Promise((res) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

/**
 * Desenha todos os símbolos numa tela (canvas) quadrada.
 * Cada símbolo ganha uma sombrinha suave para "descolar" da carta.
 * Se um SVG falhar, usa o emoji do sistema como reserva.
 */
export async function buildAtlas(size = 2048) {
  const cell = size / ATLAS_COLS;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const imgs = await Promise.all(SYMBOL_POOL.map((s) => loadImg(symbolURL(s))));
  const inner = cell * 0.76;             // cabe dentro do círculo clicável
  SYMBOL_POOL.forEach((sym, i) => {
    const cx = (i % ATLAS_COLS) * cell + cell / 2;
    const cy = Math.floor(i / ATLAS_COLS) * cell + cell / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(40, 10, 80, .38)';
    ctx.shadowBlur = cell * 0.05;
    ctx.shadowOffsetY = cell * 0.025;
    const img = imgs[i];
    if (img) ctx.drawImage(img, cx - inner / 2, cy - inner / 2, inner, inner);
    else {
      ctx.font = `${inner * 0.9}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(sym, cx, cy + inner * 0.05);
    }
    ctx.restore();
  });
  return { canvas: cv, cols: ATLAS_COLS };
}
