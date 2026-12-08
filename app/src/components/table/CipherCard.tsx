"use client";
import { useEffect, useRef } from "react";

/**
 * A card drawn the way the landing page draws them: a sealed card is live ciphertext (an 8×8 grid
 * of hex glyphs taken from its on-chain handle, churning), and a known card resolves into its rank
 * and a vector suit. `card` undefined means sealed.
 */

const RLABEL = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const HEX = "0123456789abcdef";
const INK = "#15140f";
const ACC = "#2d4bff";
const CARD_BG = "#f8f7f3";
const HAIR2 = "rgba(21,20,15,.24)";
const GLYPH = "rgba(21,20,15,.46)";
const SANS = '"General Sans", ui-sans-serif, system-ui, sans-serif';
const MONO = '"Geist Mono", ui-monospace, monospace';

// One shared 10 fps clock for every card on the page.
type Tick = (step: number) => void;
const subscribers = new Set<Tick>();
let step = 0;
let timer: ReturnType<typeof setInterval> | null = null;
function subscribe(fn: Tick) {
  subscribers.add(fn);
  if (!timer) {
    timer = setInterval(() => {
      step++;
      subscribers.forEach((f) => f(step));
    }, 100);
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

function h32(a: number) {
  a |= 0;
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) >>> 0;
}

function seedOf(handle: string | undefined) {
  if (!handle) return 7;
  let s = 0;
  for (let i = 2; i < Math.min(handle.length, 18); i++) s = (s * 31 + handle.charCodeAt(i)) | 0;
  return s;
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function suitPath(ctx: CanvasRenderingContext2D, s: number, x: number, y: number, k: number) {
  ctx.beginPath();
  const C = (cx: number, cy: number, r: number) => {
    ctx.moveTo(x + (cx + r) * k, y + cy * k);
    ctx.arc(x + cx * k, y + cy * k, r * k, 0, Math.PI * 2);
  };
  const P = (pts: number[][]) => {
    ctx.moveTo(x + pts[0][0] * k, y + pts[0][1] * k);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(x + pts[i][0] * k, y + pts[i][1] * k);
    ctx.closePath();
  };
  if (s === 1) P([[0, -0.5], [0.38, 0], [0, 0.5], [-0.38, 0]]);
  else if (s === 2) {
    C(-0.235, -0.16, 0.25);
    C(0.235, -0.16, 0.25);
    P([[-0.47, -0.08], [0.47, -0.08], [0, 0.47]]);
  } else if (s === 3) {
    C(-0.235, 0.1, 0.24);
    C(0.235, 0.1, 0.24);
    P([[-0.46, 0.04], [0, -0.5], [0.46, 0.04]]);
    C(0, 0.12, 0.1);
    P([[0, 0.1], [0.15, 0.5], [-0.15, 0.5]]);
  } else {
    C(0, -0.24, 0.2);
    C(-0.235, 0.09, 0.2);
    C(0.235, 0.09, 0.2);
    C(0, 0, 0.1);
    P([[0, 0.02], [0.14, 0.5], [-0.14, 0.5]]);
  }
}

export interface CipherCardProps {
  card?: number | null;
  handle?: string;
  width?: number;
  dim?: boolean;
  ring?: boolean; // accent outline: decrypting or highlighted
  title?: string;
}

export function CipherCard({ card, handle, width = 52, dim = false, ring = false, title }: CipherCardProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reveal = useRef({ r: card == null ? 0 : 1, target: card == null ? 0 : 1, last: card });
  const w = width;
  const h = Math.round(width * 1.4);

  useEffect(() => {
    const st = reveal.current;
    st.target = card == null ? 0 : 1;
    if (card != null && st.last == null) st.r = 0; // just became known: animate the resolve
    st.last = card;
  }, [card]);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round((w + 8) * dpr);
    cv.height = Math.round((h + 8) * dpr);
    const ctx = cv.getContext("2d")!;
    const seed = seedOf(handle);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const draw = (s: number) => {
      const st = reveal.current;
      st.r += (st.target - st.r) * (reduced ? 1 : 0.18);
      if (Math.abs(st.target - st.r) < 0.01) st.r = st.target;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w + 8, h + 8);
      ctx.save();
      ctx.translate(4, 4);
      ctx.globalAlpha = dim ? 0.45 : 1;
      const rad = Math.max(3, w * 0.07);
      rr(ctx, 0, 0, w, h, rad);
      ctx.fillStyle = CARD_BG;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = HAIR2;
      ctx.stroke();
      const r = st.r;
      if (r < 1) {
        const px = w * 0.11,
          py = h * 0.085,
          cw = (w - 2 * px) / 8,
          ch = (h - 2 * py) / 8;
        ctx.font = `500 ${Math.max(5, ch * 0.8).toFixed(1)}px ${MONO}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (let i = 0; i < 64; i++) {
          const th = (h32(seed * 97 + i) % 1000) / 1000;
          const ca = Math.min(1, Math.max(0, (th * 0.85 + 0.15 - r) / 0.15));
          if (ca <= 0) continue;
          const per = 1 + (h32(seed * 7 + i * 3) % 4);
          const off = h32(seed + i * 11) % 9;
          const g = HEX[h32(seed * 131 + i * 7 + Math.floor((reduced ? 0 : s + off) / per) * 977) & 15];
          ctx.globalAlpha = (dim ? 0.45 : 1) * ca;
          ctx.fillStyle = GLYPH;
          ctx.fillText(g, px + cw * ((i % 8) + 0.5), py + ch * ((i >> 3) + 0.55));
        }
        ctx.globalAlpha = dim ? 0.45 : 1;
      }
      const fa = Math.min(1, Math.max(0, (r - 0.35) / 0.65));
      const known = reveal.current.last;
      if (fa > 0 && known != null) {
        const rk = known >> 2,
          su = known & 3,
          col = su === 1 || su === 2 ? ACC : INK;
        ctx.globalAlpha = (dim ? 0.45 : 1) * fa * fa * (3 - 2 * fa);
        ctx.fillStyle = col;
        ctx.font = `600 ${(h * 0.3).toFixed(1)}px ${SANS}`;
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        ctx.save();
        ctx.translate(w * 0.13, h * 0.34);
        ctx.scale(rk === 8 ? 0.82 : 1, 1);
        ctx.fillText(RLABEL[rk], 0, 0);
        ctx.restore();
        suitPath(ctx, su, w * 0.27, h * 0.5, h * 0.17);
        ctx.fill();
        suitPath(ctx, su, w * 0.64, h * 0.73, h * 0.3);
        ctx.fill();
      }
      if (ring) {
        rr(ctx, -3, -3, w + 6, h + 6, rad + 3);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = ACC;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    };
    draw(0);
    return subscribe(draw);
  }, [w, h, handle, dim, ring]);

  return (
    <canvas
      ref={ref}
      style={{ width: w + 8, height: h + 8, margin: -4 }}
      role="img"
      aria-label={card == null ? "Sealed card" : `Card ${card}`}
      title={title ?? (card == null ? "Sealed: this card is ciphertext to everyone who is not allowed to read it" : undefined)}
    />
  );
}

export function EmptySlot({ width = 52 }: { width?: number }) {
  return (
    <div
      style={{ width, height: Math.round(width * 1.4) }}
      className="rounded-[4px] border border-dashed border-[var(--hair-2)]"
      title="Not dealt yet: this card does not exist until its street"
    />
  );
}
