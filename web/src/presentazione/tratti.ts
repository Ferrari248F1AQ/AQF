import { getStroke } from 'perfect-freehand';
import type { Strumento } from './strumenti';

export { COLORI, SPESSORI, type Strumento } from './strumenti';

/** Un punto del segno: x, y normalizzati sulla pagina, e la pressione della punta se c'è. */
export type PuntoSegno = [number, number] | [number, number, number];

/**
 * Un segno sulla pagina.
 *
 * Coordinate normalizzate (0..1 in x e in y), spessore in millesimi della
 * larghezza: lo stesso segno si ridisegna identico sull'iPad, allo specchio e
 * nel PDF annotato. Le figure costruite (cerchio, arco, ellisse, rettangolo,
 * spezzata, retta) sono salvate già campionate come spezzate (vedi figure.ts);
 * quelle salvate prima con due soli punti (rettangolo, ellisse) si ridisegnano
 * come allora.
 */
export interface Tratto {
  id: string;
  s: Exclude<Strumento, 'laser' | 'gomma' | 'gommaFine' | 'angolo'>;
  c: string;
  w: number;
  p: PuntoSegno[];
  /** Il testo di una nota. */
  t?: string;
}

/** Larghezza di riferimento del viewBox SVG: x va da 0 a 1000. */
export const LARGHEZZA = 1000;

export const aManoLibera = (s: Strumento): boolean => s === 'penna' || s === 'evidenziatore';
/** Rettangolo ed ellisse salvati con i soli due estremi (versioni precedenti). */
export const figuraVecchia = (t: Pick<Tratto, 's' | 'p'>): boolean => (t.s === 'rettangolo' || t.s === 'ellisse') && t.p.length === 2;

function percorsoDaContorno(contorno: number[][]): string {
  if (contorno.length === 0) return '';
  const f = (n: number): string => n.toFixed(2);
  let d = `M ${f(contorno[0]![0]!)} ${f(contorno[0]![1]!)} Q`;
  for (let i = 0; i < contorno.length; i++) {
    const [x0, y0] = contorno[i]!;
    const [x1, y1] = contorno[(i + 1) % contorno.length]!;
    d += ` ${f(x0!)} ${f(y0!)} ${f((x0! + x1!) / 2)} ${f((y0! + y1!) / 2)}`;
  }
  return `${d} Z`;
}

/**
 * Il tratto a mano libera come forma piena (perfect-freehand), non come linea:
 * Safari, con i tanti segmenti corti della Pencil, lascia righe bianche nei
 * raccordi di una linea spessa. Una forma riempita non ne ha.
 */
export function contorno(t: Pick<Tratto, 'p' | 'w' | 's'>, altezza: number, finito = true): string {
  const passo = Math.max(0.5, t.w / 3);
  const punti: number[][] = [];
  for (let i = 0; i < t.p.length; i++) {
    const q = t.p[i]!;
    const v = [q[0] * LARGHEZZA, q[1] * altezza, q[2] ?? 0.5];
    const u = punti[punti.length - 1];
    if (!u || Math.hypot(v[0]! - u[0]!, v[1]! - u[1]!) >= passo) punti.push(v);
    else if (i === t.p.length - 1) punti[punti.length - 1] = v;
  }
  const evidenziatore = t.s === 'evidenziatore';
  return percorsoDaContorno(
    getStroke(punti, {
      size: evidenziatore ? t.w * 4 : t.w,
      // Assottigliamento lieve: con poca pressione il tratto restava quasi invisibile.
      thinning: evidenziatore ? 0 : 0.25,
      smoothing: 0.6,
      streamline: 0.35,
      simulatePressure: false,
      last: finito,
      start: { cap: !evidenziatore },
      end: { cap: !evidenziatore },
    }),
  );
}

/**
 * Le figure costruite come spezzata, con spigoli veri. Si tolgono i punti a
 * meno di mezza unità dal precedente: un lato lungo zero, Safari lo disegna
 * come una sottile interruzione del tratto.
 */
export function spezzata(p: PuntoSegno[], altezza: number): string {
  const xy: [number, number][] = [];
  for (let i = 0; i < p.length; i++) {
    const q: [number, number] = [p[i]![0] * LARGHEZZA, p[i]![1] * altezza];
    const u = xy[xy.length - 1];
    if (!u || i === p.length - 1 || Math.hypot(q[0] - u[0], q[1] - u[1]) >= 0.5) xy.push(q);
  }
  return xy.map((q) => `${q[0].toFixed(2)},${q[1].toFixed(2)}`).join(' ');
}

/** La punta della freccia, in coordinate del viewBox. */
export function puntaFreccia(t: Pick<Tratto, 'p' | 'w'>, altezza: number): string {
  const a = t.p[0]!;
  const b = t.p[t.p.length - 1]!;
  const [x1, y1, x2, y2] = [a[0] * LARGHEZZA, a[1] * altezza, b[0] * LARGHEZZA, b[1] * altezza];
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const l = Math.max(10, t.w * 5);
  return `${x2 - l * Math.cos(ang - 0.45)},${y2 - l * Math.sin(ang - 0.45)} ${x2},${y2} ${x2 - l * Math.cos(ang + 0.45)},${y2 - l * Math.sin(ang + 0.45)}`;
}

function distanzaSegmento(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const k = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + k * dx), py - (ay + k * dy));
}

/** Vero se il punto (in unità del viewBox) tocca il segno, entro `raggio`: per la gomma. */
export function tocca(t: Tratto, x: number, y: number, raggio: number, altezza: number): boolean {
  const r = raggio + (t.s === 'evidenziatore' ? t.w * 2 : t.w / 2);
  const P = t.p.map(([px, py]) => [px * LARGHEZZA, py * altezza] as const);
  if (P.length === 0) return false;
  const a = P[0]!;
  const b = P[P.length - 1]!;
  if (t.s === 'nota') return Math.hypot(x - a[0], y - a[1]) <= r + 24;
  if (figuraVecchia(t)) {
    if (t.s === 'rettangolo') {
      const [x1, y1, x2, y2] = [a[0], a[1], b[0], b[1]];
      return (
        distanzaSegmento(x, y, x1, y1, x2, y1) <= r ||
        distanzaSegmento(x, y, x2, y1, x2, y2) <= r ||
        distanzaSegmento(x, y, x2, y2, x1, y2) <= r ||
        distanzaSegmento(x, y, x1, y2, x1, y1) <= r
      );
    }
    const cx = (a[0] + b[0]) / 2;
    const cy = (a[1] + b[1]) / 2;
    const rx = Math.max(1e-6, Math.abs(b[0] - a[0]) / 2);
    const ry = Math.max(1e-6, Math.abs(b[1] - a[1]) / 2);
    return Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry) <= r;
  }
  if (P.length === 1) return Math.hypot(x - a[0], y - a[1]) <= r;
  for (let i = 1; i < P.length; i++) {
    const p = P[i - 1]!;
    const q = P[i]!;
    if (distanzaSegmento(x, y, p[0], p[1], q[0], q[1]) <= r) return true;
  }
  return false;
}

/**
 * La gomma fine (da drAwQ): toglie da un segno il pezzo sotto la punta e lo
 * spezza lì. I lati che passano sotto la punta si infittiscono prima di
 * cancellare, così anche un segmento lungo si taglia a metà. Da un segno ne
 * escono zero, uno o più; `null` se la gomma non l'ha toccato.
 *
 * Si lavora sul piano della pagina (raggio in unità del viewBox), perché in
 * coordinate normalizzate la punta sarebbe un'ellisse.
 */
export function cancellaPezzo(t: Tratto, x: number, y: number, raggio: number, altezza: number): Tratto[] | null {
  if (t.s === 'nota' || figuraVecchia(t) || t.s === 'freccia') return tocca(t, x, y, raggio, altezza) ? [] : null;
  const sulPiano = (q: PuntoSegno): [number, number, number] => [q[0] * LARGHEZZA, q[1] * altezza, q[2] ?? 0.5];
  const P = t.p.map(sulPiano);
  if (P.length === 1) return Math.hypot(P[0]![0] - x, P[0]![1] - y) < raggio ? [] : null;
  const fitti: [number, number, number][] = [P[0]!];
  for (let i = 1; i < P.length; i++) {
    const da = P[i - 1]!;
    const a = P[i]!;
    const lungo = Math.hypot(a[0] - da[0], a[1] - da[1]);
    if (distanzaSegmento(x, y, da[0], da[1], a[0], a[1]) < raggio && lungo > raggio / 3) {
      const passi = Math.ceil(lungo / (raggio / 3));
      for (let k = 1; k < passi; k++) {
        fitti.push([da[0] + ((a[0] - da[0]) * k) / passi, da[1] + ((a[1] - da[1]) * k) / passi, da[2] + ((a[2] - da[2]) * k) / passi]);
      }
    }
    fitti.push(a);
  }
  const pezzi: [number, number, number][][] = [];
  let corrente: [number, number, number][] = [];
  let tolti = false;
  for (const q of fitti) {
    if (Math.hypot(q[0] - x, q[1] - y) < raggio) {
      tolti = true;
      if (corrente.length) pezzi.push(corrente);
      corrente = [];
    } else corrente.push(q);
  }
  if (!tolti) return null;
  if (corrente.length) pezzi.push(corrente);
  const torna = (q: [number, number, number]): PuntoSegno =>
    aManoLibera(t.s)
      ? [Math.round((q[0] / LARGHEZZA) * 1e5) / 1e5, Math.round((q[1] / altezza) * 1e5) / 1e5, Math.round(q[2] * 100) / 100]
      : [Math.round((q[0] / LARGHEZZA) * 1e5) / 1e5, Math.round((q[1] / altezza) * 1e5) / 1e5];
  return pezzi
    .filter((pz) => pz.length >= 2)
    .map((pz, i) => ({ ...t, id: i === 0 ? t.id : nuovoId(), p: pz.map(torna) }));
}

/** Toglie i punti che non cambiano la forma (Ramer–Douglas–Peucker). */
export function semplifica(punti: [number, number, number][], tolleranza: number): [number, number, number][] {
  if (punti.length < 3) return punti;
  const tieni = new Uint8Array(punti.length);
  tieni[0] = 1;
  tieni[punti.length - 1] = 1;
  const pila: [number, number][] = [[0, punti.length - 1]];
  while (pila.length) {
    const [i, j] = pila.pop()!;
    const a = punti[i]!;
    const b = punti[j]!;
    let massimo = 0;
    let indice = -1;
    for (let k = i + 1; k < j; k++) {
      const p = punti[k]!;
      const d = distanzaSegmento(p[0], p[1], a[0], a[1], b[0], b[1]);
      if (d > massimo) {
        massimo = d;
        indice = k;
      }
    }
    if (massimo > tolleranza && indice > 0) {
      tieni[indice] = 1;
      pila.push([i, indice], [indice, j]);
    }
  }
  return punti.filter((_, k) => tieni[k]).map(([x, y, p]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5, Math.round(p * 100) / 100]);
}

export function nuovoId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
