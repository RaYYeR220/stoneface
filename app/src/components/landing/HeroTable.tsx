// @ts-nocheck
/* eslint-disable */
"use client";
// The landing hero: a six-seat table drawn on canvas. Cards leave a point (there is no deck), land as
// live ciphertext, and only the seat marked You resolves. Board cards appear street by street and
// decrypt in public; at showdown the winner flips and losing hands stay sealed. The hands are seeded
// examples, labelled as such on the canvas.
import { useEffect, useRef } from "react";
import Link from "next/link";
import { Nav } from "@/components/ui/Brand";

export function HeroTable({ proof }: { proof: string }) {
  const heroRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!canvasRef.current || !heroRef.current || !copyRef.current || !tipRef.current) return;
    let raf = 0;
    let alive = true;
  /* ---------- facts: example hands, verbatim rows from design/facts/sample-hands.json ---------- */
  const HANDS = [{"id":"example-12","seats":6,"dealOrder":["2d","5d","8s","9d","9c","Qd","As","8h","Qc","3s","Ac","Td","6s","5s","Ad","9s","8c"],"board":{"flop":["6s","5s","Ad"],"turn":"9s","river":"8c"},"seatsDetail":[{"seat":1,"hole":["2d","5d"],"hand":"One pair, Fives","winner":false},{"seat":2,"hole":["8s","9d"],"hand":"Two pair, Nines and Eights","winner":false},{"seat":3,"hole":["9c","Qd"],"hand":"One pair, Nines","winner":false},{"seat":4,"hole":["As","8h"],"hand":"Two pair, Aces and Eights","winner":true},{"seat":5,"hole":["Qc","3s"],"hand":"High card, Ace","winner":false},{"seat":6,"hole":["Ac","Td"],"hand":"One pair, Aces","winner":false}],"never":[1,2,3,5,6]},{"id":"example-09","seats":6,"dealOrder":["8c","7c","Js","5c","6c","Kc","4h","8s","4d","Ad","Jc","Tc","Qc","3c","Kd","3s","Td"],"board":{"flop":["Qc","3c","Kd"],"turn":"3s","river":"Td"},"seatsDetail":[{"seat":1,"hole":["8c","7c"],"hand":"One pair, Threes","winner":false},{"seat":2,"hole":["Js","5c"],"hand":"One pair, Threes","winner":false},{"seat":3,"hole":["6c","Kc"],"hand":"Two pair, Kings and Threes","winner":true},{"seat":4,"hole":["4h","8s"],"hand":"One pair, Threes","winner":false},{"seat":5,"hole":["4d","Ad"],"hand":"One pair, Threes","winner":false},{"seat":6,"hole":["Jc","Tc"],"hand":"Two pair, Tens and Threes","winner":false}],"never":[1,2,4,5,6]},{"id":"example-19","seats":6,"dealOrder":["6s","7c","Ah","Jd","7s","4s","2c","9s","4d","3h","Ad","8d","5c","Jh","6h","2h","8h"],"board":{"flop":["5c","Jh","6h"],"turn":"2h","river":"8h"},"seatsDetail":[{"seat":1,"hole":["6s","7c"],"hand":"One pair, Sixes","winner":false},{"seat":2,"hole":["Ah","Jd"],"hand":"Flush, Ace high","winner":true},{"seat":3,"hole":["7s","4s"],"hand":"Straight, Eight high","winner":false},{"seat":4,"hole":["2c","9s"],"hand":"One pair, Twos","winner":false},{"seat":5,"hole":["4d","3h"],"hand":"Flush, Jack high","winner":false},{"seat":6,"hole":["Ad","8d"],"hand":"One pair, Eights","winner":false}],"never":[1,3,4,5,6]},{"id":"example-11","seats":6,"dealOrder":["Td","6c","5s","8d","3c","Th","Qc","4h","7d","9d","Qd","Ks","Js","6h","Kh","2c","As"],"board":{"flop":["Js","6h","Kh"],"turn":"2c","river":"As"},"seatsDetail":[{"seat":1,"hole":["Td","6c"],"hand":"One pair, Sixes","winner":false},{"seat":2,"hole":["5s","8d"],"hand":"High card, Ace","winner":false},{"seat":3,"hole":["3c","Th"],"hand":"High card, Ace","winner":false},{"seat":4,"hole":["Qc","4h"],"hand":"High card, Ace","winner":false},{"seat":5,"hole":["7d","9d"],"hand":"High card, Ace","winner":false},{"seat":6,"hole":["Qd","Ks"],"hand":"One pair, Kings","winner":true}],"never":[1,2,3,4,5]}];
  /* presentation only: which seat is "You", which seats are bots */
  const CAST = { 'example-12': { you: 4, bots: [2, 5] }, 'example-09': { you: 1, bots: [3, 5] },
                 'example-19': { you: 5, bots: [3, 6] }, 'example-11': { you: 2, bots: [1, 4] } };
  const ORDER = ['example-12', 'example-09', 'example-19', 'example-11'];

  const RANKS = '23456789TJQKA', SUITS = 'cdhs';           // id = rank*4 + suit; 0=♣ 1=♦ 2=♥ 3=♠
  const RLABEL = ['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
  const cardId = s => RANKS.indexOf(s[0]) * 4 + SUITS.indexOf(s[1]);
  const HEX = '0123456789abcdef';

  const INK = '#15140f', INK2 = '#4b4943', INK3 = '#8a877f', GROUND = '#f1efea', CARD = '#f8f7f3',
        HAIR = 'rgba(21,20,15,.13)', HAIR2 = 'rgba(21,20,15,.24)', GLYPH = 'rgba(21,20,15,.46)',
        ACC = '#2d4bff', ACC_SOFT = 'rgba(45,75,255,.28)';
  const SANS = '"General Sans", ui-sans-serif, system-ui, sans-serif', MONO = '"Geist Mono", ui-monospace, monospace';

  const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
  const easeOut = p => 1 - Math.pow(1 - p, 3);
  const smooth = p => p * p * (3 - 2 * p);
  function h32(a) { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return (t ^ t >>> 14) >>> 0; }

  function prep(h, hi) {
    const n = h.seats, cast = CAST[h.id], seatOf = {}, cnt = {};
    h.seatsDetail.forEach(s => s.hole.forEach(c => seatOf[c] = s.seat));
    const draws = h.dealOrder.slice(0, 2 * n).map((c, i) => {
      const seat = seatOf[c]; const slot = cnt[seat] = (cnt[seat] === undefined ? 0 : 1);
      return { card: cardId(c), seat, slot, idx: i, seed: hi * 1000 + i * 17 + 3 };
    });
    const bd = [...h.board.flop, h.board.turn, h.board.river].map((c, j) => ({ card: cardId(c), idx: 2 * n + j, seed: hi * 1000 + 500 + j * 13 }));
    const seats = h.seatsDetail.map(s => ({ seat: s.seat, hand: s.hand, winner: s.winner,
      bot: cast.bots.includes(s.seat), you: s.seat === cast.you, pos: (s.seat - cast.you + n) % n }));
    return { id: h.id, num: h.id.split('-')[1], n, draws, board: bd, seats, total: 2 * n + 5 };
  }
  const PREP = ORDER.map((id, i) => prep(HANDS.find(h => h.id === id), i));

  /* ---------- timeline (one 18 s hand) ---------- */
  const T = 18;
  const DEAL0 = .45, GAP = .22, GLIDE = .6, YOU = [3.5, 5.0], RES = .6;
  const STREETS = [ { cards: [0, 1, 2], c: 6.2, r0: 6.8, r1: 8.3, name: 'flop' },
                    { cards: [3], c: 8.9, r0: 9.3, r1: 10.8, name: 'turn' },
                    { cards: [4], c: 11.4, r0: 11.8, r1: 13.3, name: 'river' } ];
  const SHOW = [13.9, 15.0], FLIP = 15.0, OUT = 17.4;

  /* ---------- canvas & layout ---------- */
  const cv = canvasRef.current, ctx = cv.getContext('2d');
  const hero = heroRef.current, copyEl = copyRef.current, tip = tipRef.current;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const POS = [125, 180, 236, 304, 0, 55];
  let W = 0, H = 0, DPR = 1, G = {};

  function layout() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    const mobile = W < 760;
    G.mobile = mobile;
    if (!mobile) {
      G.cx = W / 2; G.cy = H * .535; G.rx = Math.min(W * .41, 760); G.ry = Math.min(H * .43, 470);
      G.cw = clamp(W * .04, 48, 68); G.ch = G.cw * 1.4; G.bw = G.cw; G.bh = G.ch; G.gap = 6; G.fs = 12.5;
      const cr = copyEl.getBoundingClientRect(), hr = cv.getBoundingClientRect();
      G.boardY = Math.max(cr.bottom - hr.top + 34 + G.bh / 2, G.cy + G.ry * .36);
    } else {
      G.cx = W / 2; G.cy = H * .43; G.rx = W * .36; G.ry = H * .35;
      G.cw = 32; G.ch = 45; G.bw = 30; G.bh = 42; G.gap = 4; G.fs = 11;
      G.boardY = G.cy;
    }
    G.seatPts = POS.map(d => { const a = d * Math.PI / 180, s = Math.sin(a);
      return { x: G.cx + G.rx * Math.cos(a), y: G.cy + G.ry * s, top: s < -0.2 }; });
    const bg = mobile ? 5 : 10, bwTot = 5 * G.bw + 4 * bg;
    G.boardPts = [0, 1, 2, 3, 4].map(j => ({ x: G.cx - bwTot / 2 + G.bw / 2 + j * (G.bw + bg), y: G.boardY }));
    G.origin = { x: G.cx, y: G.boardY };
  }

  /* ---------- drawing primitives ---------- */
  function rr(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r); ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.closePath(); }

  function suitPath(s, x, y, k) {           // vector suits, one fill → clean union
    ctx.beginPath();
    const C = (cx, cy, r) => { ctx.moveTo(x + (cx + r) * k, y + cy * k); ctx.arc(x + cx * k, y + cy * k, r * k, 0, Math.PI * 2); };
    const P = pts => { ctx.moveTo(x + pts[0][0] * k, y + pts[0][1] * k); for (let i = 1; i < pts.length; i++) ctx.lineTo(x + pts[i][0] * k, y + pts[i][1] * k); ctx.closePath(); };
    if (s === 1) P([[0, -.5], [.38, 0], [0, .5], [-.38, 0]]);
    else if (s === 2) { C(-.235, -.16, .25); C(.235, -.16, .25); P([[-.47, -.08], [.47, -.08], [0, .47]]); }
    else if (s === 3) { C(-.235, .1, .24); C(.235, .1, .24); P([[-.46, .04], [0, -.5], [.46, .04]]); C(0, .12, .1); P([[0, .1], [.15, .5], [-.15, .5]]); }
    else { C(0, -.24, .2); C(-.235, .09, .2); C(.235, .09, .2); C(0, 0, .1); P([[0, .02], [.14, .5], [-.14, .5]]); }
  }

  // centre x,y; o: {card, seed, r (0 cipher → 1 face), a, s, ring, hot}
  function card(x, y, w, h, o, step) {
    if (o.a <= 0.001) return;
    ctx.save(); ctx.globalAlpha = o.a; ctx.translate(x, y); if (o.s !== 1) ctx.scale(o.s, o.s);
    const x0 = -w / 2, y0 = -h / 2, rad = Math.max(3, w * .07);
    rr(x0, y0, w, h, rad); ctx.fillStyle = CARD; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = o.hot ? ACC_SOFT : HAIR2; ctx.stroke();
    if (o.r < 1) {
      const px = w * .11, py = h * .085, cwid = (w - 2 * px) / 8, chgt = (h - 2 * py) / 8;
      ctx.font = `500 ${Math.max(5, chgt * .8).toFixed(1)}px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i < 64; i++) {
        const th = (h32(o.seed * 97 + i) % 1000) / 1000;
        const ca = clamp((th * .85 + .15 - o.r) / .15);
        if (ca <= 0) continue;
        const per = 1 + h32(o.seed * 7 + i * 3) % 4, off = h32(o.seed + i * 11) % 9;
        const g = HEX[h32(o.seed * 131 + i * 7 + Math.floor((step + off) / per) * 977) & 15];
        ctx.globalAlpha = o.a * ca; ctx.fillStyle = GLYPH;
        ctx.fillText(g, x0 + px + cwid * (i % 8 + .5), y0 + py + chgt * ((i >> 3) + .55));
      }
      ctx.globalAlpha = o.a;
    }
    const fa = smooth(clamp((o.r - .35) / .65));
    if (fa > 0) {
      const rk = o.card >> 2, st = o.card & 3, col = (st === 1 || st === 2) ? ACC : INK;
      ctx.globalAlpha = o.a * fa; ctx.fillStyle = col;
      ctx.font = `600 ${(h * .3).toFixed(1)}px ${SANS}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.save(); ctx.translate(x0 + w * .13, y0 + h * .34); ctx.scale(rk === 8 ? .82 : 1, 1); ctx.fillText(RLABEL[rk], 0, 0); ctx.restore();
      suitPath(st, x0 + w * .27, y0 + h * .5, h * .17); ctx.fill();
      suitPath(st, x0 + w * .64, y0 + h * .73, h * .3); ctx.fill();
      ctx.globalAlpha = o.a;
    }
    if (o.ring >= 0) {
      const per = 2 * (w + h) - (8 - 2 * Math.PI) * rad;
      rr(x0 - 3, y0 - 3, w + 6, h + 6, rad + 3);
      ctx.setLineDash([per * o.ring, per * 2]); ctx.strokeStyle = ACC; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();
  }

  function pill(x, y, text, mode, hot) {      // mode: 'you' | 'seat' | 'chip' | 'chipyou'
    ctx.font = `500 ${G.fs}px ${SANS}`;
    const tw = ctx.measureText(text).width, ph = G.fs + (G.mobile ? 9 : 12), pw = tw + (G.mobile ? 14 : 20);
    rr(x - pw / 2, y - ph / 2, pw, ph, ph / 2);
    if (mode === 'you') { ctx.fillStyle = ACC; ctx.fill(); ctx.fillStyle = '#fff'; }
    else { ctx.fillStyle = GROUND; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = (hot || mode === 'chipyou') ? ACC : HAIR2; ctx.stroke();
           ctx.fillStyle = mode === 'chipyou' ? ACC : INK2; }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y + .5);
    return { x0: x - pw / 2, x1: x + pw / 2, y0: y - ph / 2, y1: y + ph / 2, w: pw, h: ph };
  }

  function label(x, y, text, color, weight, size, align) {
    ctx.font = `${weight || 500} ${size || G.fs}px ${SANS}`; ctx.fillStyle = color; ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y); return ctx.measureText(text).width;
  }

  /* ---------- state + render ---------- */
  let t0 = performance.now(), hover = null, hits = [], last = { hi: 0, t: 0 };
  const FROZEN = 16.6;
  const QS = new URLSearchParams(window.location.search), FIX_T = QS.has('t') ? +QS.get('t') : null, FIX_H = QS.has('h') ? +QS.get('h') : 0;

  function render(now) {
    const frozen = reduced || FIX_T !== null;
    const tt = frozen ? (FIX_T !== null ? FIX_T : FROZEN) : Math.max(0, (now - t0) / 1000);
    const hi = frozen ? FIX_H % PREP.length : Math.floor(tt / T) % PREP.length;
    const t = frozen ? tt : tt % T;
    const step = reduced ? 0 : Math.floor(tt * 10);            // stepped 10 fps glyph churn
    const H_ = PREP[hi]; last = { hi, t };
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
    const fadeOut = 1 - smooth(clamp((t - OUT) / .6)), fadeIn = smooth(clamp(t / .45));
    hits = [];

    // table: two hairline ellipses (rim + rail), never felt
    ctx.lineWidth = 1; ctx.strokeStyle = HAIR2;
    ctx.beginPath(); ctx.ellipse(G.cx, G.cy, G.rx, G.ry, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = HAIR; ctx.beginPath(); ctx.ellipse(G.cx, G.cy, G.rx * .9, G.ry * .87, 0, 0, Math.PI * 2); ctx.stroke();

    // soft accent pool under "You"
    const yp = G.seatPts[0];
    const pg = ctx.createRadialGradient(yp.x, yp.y, 0, yp.x, yp.y, G.cw * 3.2);
    pg.addColorStop(0, 'rgba(45,75,255,.08)'); pg.addColorStop(1, 'rgba(45,75,255,0)');
    ctx.fillStyle = pg; ctx.fillRect(yp.x - G.cw * 4, yp.y - G.cw * 4, G.cw * 8, G.cw * 8);

    // draw point: there is no deck, only a point cards leave from
    const O = G.origin, dealing = t > DEAL0 && t < DEAL0 + GAP * H_.draws.length + GLIDE;
    const anyStreet = STREETS.some(s => t > s.c && t < s.c + GLIDE + .1);
    ctx.strokeStyle = (dealing || anyStreet) ? ACC : HAIR2; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(O.x, O.y, 4.5, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = (dealing || anyStreet) ? ACC : INK3; ctx.beginPath(); ctx.arc(O.x, O.y, 1.6, 0, Math.PI * 2); ctx.fill();

    // showdown: encrypted comparison pulses seats → point → winner
    const winners = H_.seats.filter(s => s.winner);
    if (t > SHOW[0] && t < FLIP + .5) {
      const p1 = clamp((t - SHOW[0]) / .7), p2 = clamp((t - SHOW[0] - .75) / .35), fade = 1 - clamp((t - FLIP) / .5);
      H_.seats.forEach(s => {
        const sp = G.seatPts[s.pos];
        ctx.globalAlpha = .55 * fade; ctx.strokeStyle = HAIR2; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(sp.x, sp.y); ctx.lineTo(sp.x + (O.x - sp.x) * easeOut(p1), sp.y + (O.y - sp.y) * easeOut(p1)); ctx.stroke();
        const dx = sp.x + (O.x - sp.x) * easeOut(p1), dy = sp.y + (O.y - sp.y) * easeOut(p1);
        ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(dx, dy, 1.8, 0, Math.PI * 2); ctx.fill();
      });
      if (p2 > 0) winners.forEach(s => {
        const sp = G.seatPts[s.pos]; ctx.globalAlpha = fade; ctx.strokeStyle = ACC; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(O.x, O.y); ctx.lineTo(O.x + (sp.x - O.x) * easeOut(p2), O.y + (sp.y - O.y) * easeOut(p2)); ctx.stroke();
      });
      ctx.globalAlpha = 1;
    }

    // seats: plates + hole cards
    H_.seats.forEach(s => {
      const sp = G.seatPts[s.pos], hot = hover && hover.kind === 'seat' && hover.seat === s.seat;
      const settled = t > FLIP + .6, lost = settled && !s.winner;
      // cards
      const pair = H_.draws.filter(d => d.seat === s.seat);
      pair.forEach(d => {
        const st = DEAL0 + d.idx * GAP, p = clamp((t - st) / GLIDE);
        if (p <= 0) return;
        const tx = sp.x + (d.slot ? 1 : -1) * (G.cw / 2 + G.gap / 2), ty = sp.y, e = easeOut(p);
        const x = O.x + (tx - O.x) * e, y = O.y + (ty - O.y) * e;
        let r = 0, ring = -1;
        if (s.you) {
          ring = (t > YOU[0] && t < YOU[1] + RES) ? clamp((t - YOU[0]) / (YOU[1] - YOU[0])) : -1;
          r = clamp((t - YOU[1]) / RES);
          if (!s.winner) r = Math.min(r, 1 - clamp((t - FLIP) / RES));   // your losing hand dissolves back
        } else if (s.winner) r = clamp((t - FLIP) / RES);
        const dim = lost ? 1 - .45 * clamp((t - FLIP - .6) / .5) : 1;
        card(x, y, G.cw, G.ch, { card: d.card, seed: d.seed, r, a: (p < 1 ? .35 + .65 * p : 1) * fadeOut * dim, s: .7 + .3 * e, ring, hot: hot || (s.you && t > YOU[0]) }, step);
      });
      // plate
      const plateY = sp.top ? sp.y - G.ch / 2 - (G.mobile ? 13 : 18) : sp.y + G.ch / 2 + (G.mobile ? 13 : 18);
      const txt = s.you ? `You · seat ${s.seat}` : `Seat ${s.seat} · ${s.bot ? 'bot' : 'player'}`;
      ctx.globalAlpha = fadeIn;
      const pr = pill(sp.x, plateY, txt, s.you ? 'you' : 'seat', hot);
      ctx.globalAlpha = 1;
      // inside label: decrypting / winner / hidden
      const inY = sp.top ? sp.y + G.ch / 2 + (G.mobile ? 12 : 16) : sp.y - G.ch / 2 - (G.mobile ? 12 : 16);
      if (s.you && t > YOU[0] && t < YOU[1] + .9 && !G.mobile) {
        ctx.globalAlpha = fadeOut * smooth(clamp((t - YOU[0]) / .3)) * (1 - smooth(clamp((t - YOU[1] - .5) / .4)));
        label(sp.x, inY, 'decrypting on this device', ACC, 500, G.fs - .5); ctx.globalAlpha = 1;
      }
      if (t > FLIP) {
        const a = smooth(clamp((t - FLIP - .2) / .5)) * fadeOut; ctx.globalAlpha = a;
        if (s.winner) {
          label(sp.x, inY, s.hand, INK, 500, G.fs + (G.mobile ? 0 : .5));
        } else {
          const lw = G.mobile ? 'hidden' : s.bot ? 'hidden · nobody can show' : (s.you ? 'hidden from the table' : 'hidden');
          if (s.bot) label(sp.x, inY, lw, INK3, 400, G.fs - .5);
          else {
            ctx.font = `400 ${G.fs - .5}px ${SANS}`; const w1 = ctx.measureText(lw).width;
            ctx.font = `500 ${G.fs}px ${SANS}`; const cw2 = ctx.measureText('Show').width + (G.mobile ? 14 : 20);
            const gx = sp.x - (w1 + 8 + cw2) / 2;
            label(gx, inY, lw, INK3, 400, G.fs - .5, 'left');
            pill(gx + w1 + 8 + cw2 / 2, inY, 'Show', s.you ? 'chipyou' : 'chip', false);
          }
        }
        ctx.globalAlpha = 1;
      }
      const pw = 2 * G.cw + G.gap + 12;
      hits.push({ kind: 'seat', seat: s.seat, s, x0: Math.min(sp.x - pw / 2, pr.x0), x1: Math.max(sp.x + pw / 2, pr.x1),
                  y0: Math.min(sp.y - G.ch / 2 - 6, pr.y0), y1: Math.max(sp.y + G.ch / 2 + 6, pr.y1), cx: sp.x, cy: sp.y, top: sp.top });
    });

    // board: cards do not exist until their street
    STREETS.forEach(S => S.cards.forEach((j, k) => {
      const st = S.c + k * .08, p = clamp((t - st) / GLIDE);
      if (p <= 0) return;
      const bp = G.boardPts[j], e = easeOut(p), b = H_.board[j];
      const x = O.x + (bp.x - O.x) * e, y = O.y + (bp.y - O.y) * e;
      const ring = (t > S.r0 && t < S.r1 + RES) ? clamp((t - S.r0) / (S.r1 - S.r0)) : -1;
      card(x, y, G.bw, G.bh, { card: b.card, seed: b.seed, r: clamp((t - S.r1) / RES), a: (p < 1 ? .3 + .7 * p : 1) * fadeOut, s: .6 + .4 * e, ring, hot: false }, step);
    }));
    const bw = G.boardPts[4].x - G.boardPts[0].x + G.bw;
    hits.push({ kind: 'board', x0: G.cx - bw / 2 - 8, x1: G.cx + bw / 2 + 8, y0: G.boardY - G.bh / 2 - 8, y1: G.boardY + G.bh / 2 + 8, cx: G.cx, cy: G.boardY });

    // stage line under the board
    let stage, detail;
    const nDealt = H_.draws.filter(d => t > DEAL0 + d.idx * GAP).length;
    if (t < YOU[0]) { stage = 'Dealing under encryption'; detail = nDealt ? `draw ${nDealt} of ${H_.total} · uniform over the ${52 - nDealt + 1} cards not yet drawn` : 'no deck exists · cards are drawn one by one'; }
    else if (t < 5.6) { stage = 'Your two cards decrypt on your device'; detail = 'only your key can open them · ~4.6 s on Sepolia'; }
    else if (t < STREETS[0].c) { stage = 'Betting · preflop'; detail = 'stacks and bets are public · cards are not'; }
    else if (t < SHOW[0]) { const S = [...STREETS].reverse().find(S => t >= S.c); const i0 = 2 * H_.n + S.cards[0] + 1;
      stage = t < S.r1 + .3 ? `KMS decrypting the ${S.name} in public` : `${S.name[0].toUpperCase() + S.name.slice(1)} is public`;
      detail = `draw ${i0}${S.cards.length > 1 ? '–' + (i0 + 2) : ''} of ${H_.total} · public decrypt ~4.8 s on Sepolia`; }
    else if (t < FLIP) { stage = 'Showdown judged blind'; detail = 'hands are compared under encryption'; }
    else { stage = 'Winner shows · losing hands stay hidden'; detail = 'unless their owner presses Show'; }
    const ly = G.mobile ? H - 64 : G.boardY + G.bh / 2 + 26;
    ctx.globalAlpha = fadeIn;
    label(G.cx, ly, stage, INK, 500, G.mobile ? 12 : 14);
    ctx.globalAlpha = .9 * fadeIn;
    ctx.font = `400 ${G.mobile ? 9.5 : 11}px ${MONO}`; ctx.fillStyle = INK3; ctx.textAlign = 'center'; ctx.fillText(detail, G.cx, ly + (G.mobile ? 16 : 20));
    ctx.fillText(`example hand ${H_.num} · demo ciphertext · timings compressed`, G.cx, ly + (G.mobile ? 30 : 37));
    ctx.globalAlpha = 1;
  }

  /* ---------- hover: who can decrypt this seat ---------- */
  function seatCopy(h) {
    const s = h.s, t = last.t, settled = t > FLIP + .3;
    if (settled && s.winner) return [`Seat ${s.seat} · wins`, `${s.hand}. The winner's two cards are made public; nothing else is.`];
    if (s.you) return settled ? [`You · seat ${s.seat}`, 'You lost this one, so your cards stay ciphertext for everyone else. Only you can press Show.']
                              : [`You · seat ${s.seat}`, 'Your two cards decrypt only on this device. Everyone else at the table sees a handle.'];
    if (s.bot) return [`Seat ${s.seat} · bot`, 'Its cards: decryptable by nobody, including the bot. It plays them under encryption.'];
    return settled ? [`Seat ${s.seat} · player`, 'Lost at showdown. Never revealed unless its owner presses Show.']
                   : [`Seat ${s.seat} · player`, 'Their cards decrypt only on their device. You see ciphertext.'];
  }
  function showTip(h, mx, my) {
    let head, body;
    if (h.kind === 'seat') [head, body] = seatCopy(h);
    else [head, body] = ['Board', 'No deck holds these. Each card is drawn on its street, then decrypted in public with KMS signatures.'];
    tip.innerHTML = `<strong>${head}</strong>${body}`;
    const cr = cv.getBoundingClientRect(), hr = hero.getBoundingClientRect(), offY = cr.top - hr.top;
    const tw = tip.offsetWidth || 260, th = tip.offsetHeight || 70;
    let x = clamp(h.cx - tw / 2, 12, W - tw - 12);
    let y = (h.kind === 'seat' && h.top) ? h.y1 + 12 : h.y0 - th - 12;
    if (h.kind === 'seat' && !h.top && y < 70) y = h.y1 + 12;
    tip.style.left = x + 'px'; tip.style.top = (y + offY) + 'px'; tip.classList.add('on');
  }
  function onMove(e) {
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    const h = hits.find(h => mx >= h.x0 && mx <= h.x1 && my >= h.y0 && my <= h.y1) || null;
    hover = h; cv.style.cursor = h ? 'help' : '';
    if (h) showTip(h, mx, my); else tip.classList.remove('on');
    if (reduced) render(performance.now());
  }
  hero.addEventListener('mousemove', onMove);
  hero.addEventListener('mouseleave', () => { hover = null; tip.classList.remove('on'); });
  cv.addEventListener('click', onMove);


    function loop(now) { if (!alive) return; render(now); raf = requestAnimationFrame(loop); }
    const onResize = () => { layout(); if (reduced) render(performance.now()); };
    const onLeave = () => { hover = null; tip.classList.remove("on"); };
    hero.addEventListener("mousemove", onMove);
    hero.addEventListener("mouseleave", onLeave);
    cv.addEventListener("click", onMove);
    window.addEventListener("resize", onResize);
    layout();
    hero.querySelectorAll(".rv").forEach((el) => el.classList.add("in"));
    if (reduced) render(performance.now()); else raf = requestAnimationFrame(loop);
    const fontsReady = document.fonts && document.fonts.ready ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))]) : Promise.resolve();
    fontsReady.then(() => { if (!alive) return; layout(); if (reduced) render(performance.now()); });
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      hero.removeEventListener("mousemove", onMove);
      hero.removeEventListener("mouseleave", onLeave);
      cv.removeEventListener("click", onMove);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <section ref={heroRef} className="sf-hero">
      <canvas
        ref={canvasRef}
        className="sf-table"
        role="img"
        aria-label="A six-seat poker table seen from above. Cards are dealt face-down as live ciphertext; only the seat marked You resolves. Board cards appear street by street; at showdown only the winner's hand is shown."
      />
      <Nav overlay />
      <div ref={copyRef} className="sf-copy">
        <p className="sf-proof rv" style={{ "--d": ".05s" } as React.CSSProperties}>
          <span className="sf-dots"><b /><b /><b /></span>
          {proof}
        </p>
        <h1 className="sf-h1 rv" style={{ "--d": ".12s" } as React.CSSProperties}>
          Nobody at this table <br />
          can see your cards.
        </h1>
        <p className="sf-sub rv" style={{ "--d": ".2s" } as React.CSSProperties}>
          No-limit Hold&apos;em for 2–6 seats on Sepolia. Every card is drawn under encryption, so no deck order exists anywhere. Only the
          winner shows, and empty seats are bots playing cards nobody can read, the bot included.
        </p>
        <div className="sf-ctas rv" style={{ "--d": ".28s" } as React.CSSProperties}>
          <Link className="btn" href="/play">
            Sit down <span className="arr">→</span>
          </Link>
          <Link className="link text-[15px]" href="/how">
            How the deal works
          </Link>
        </div>
      </div>
      <div ref={tipRef} className="sf-tip" role="status" aria-live="polite" />
    </section>
  );
}
