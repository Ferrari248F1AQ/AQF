import type { Strumento } from './strumenti';

/**
 * Le figure costruite: da pochi punti presi a schermo alla polilinea salvata
 * (ripreso da drAwQ, componenti/figure.ts).
 *
 * Si campiona invece di salvare centro e raggio: un segno è una sequenza di
 * punti, e così arriva uguale dappertutto — iPad, specchio al proiettore, PDF
 * annotato — senza che nessuno debba sapere cos'è un arco.
 *
 * Le coordinate normalizzate non sono isotrope (su una slide 16:9 la x è più
 * lunga della y), quindi ogni costruzione si fa sul «piano» della pagina, con
 * le sue proporzioni vere, e torna normalizzata solo all'ultimo passo:
 * altrimenti un cerchio verrebbe un'ellisse.
 */

const CAMPIONI_CHIUSA = 60;
const CAMPIONI_ARCO = 48;
/** I lati del rettangolo si suddividono: il livello dei segni li disegna come linee spezzate. */
const CAMPIONI_LATO = 10;

type Punto = [number, number];

/** Le proporzioni della pagina: larghezza 1000, altezza in proporzione. */
export interface Piano {
  w: number;
  h: number;
}

const sulPiano = (p: Punto, f: Piano): Punto => [p[0] * f.w, p[1] * f.h];
const norm = (p: Punto, f: Piano): Punto => [Number((p[0] / f.w).toFixed(5)), Number((p[1] / f.h).toFixed(5))];

function segmenta(a: Punto, b: Punto, n: number): Punto[] {
  const out: Punto[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/** La circonferenza per tre punti (asse di due corde); null se allineati. */
function circonferenzaPerTre(a: Punto, b: Punto, c: Punto): { centro: Punto; raggio: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = a[0] * a[0] + a[1] * a[1];
  const b2 = b[0] * b[0] + b[1] * b[1];
  const c2 = c[0] * c[0] + c[1] * c[1];
  const cx = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const cy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { centro: [cx, cy], raggio: Math.hypot(a[0] - cx, a[1] - cy) };
}

/** La retta per due punti tagliata sul bordo della pagina (Liang–Barsky ridotto). */
function allaCornice(a: Punto, b: Punto, f: Piano): [Punto, Punto] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return [a, b];
  let tMin = -Infinity;
  let tMax = Infinity;
  const limita = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const r = q / p;
    if (p < 0) tMin = Math.max(tMin, r);
    else tMax = Math.min(tMax, r);
    return true;
  };
  if (!limita(-dx, a[0]) || !limita(dx, f.w - a[0]) || !limita(-dy, a[1]) || !limita(dy, f.h - a[1]) || tMin > tMax) return [a, b];
  return [
    [a[0] + tMin * dx, a[1] + tMin * dy],
    [a[0] + tMax * dx, a[1] + tMax * dy],
  ];
}

function arcoCampionato(centro: Punto, rx: number, ry: number, da: number, a: number, campioni: number): Punto[] {
  const out: Punto[] = [];
  for (let i = 0; i <= campioni; i++) {
    const t = da + ((a - da) * i) / campioni;
    out.push([centro[0] + rx * Math.cos(t), centro[1] + ry * Math.sin(t)]);
  }
  return out;
}

/**
 * Da quello che si è toccato alla polilinea da salvare. `null` quando la
 * figura è degenere (due tocchi nello stesso punto): meglio niente che un
 * segno storto da cancellare.
 */
export function campionaFigura(strumento: Strumento, punti: Punto[], f: Piano): Punto[] | null {
  const p = punti.map((q) => sulPiano(q, f));
  const chiudi = (pts: Punto[]): Punto[] => pts.map((q) => norm(q, f));
  if (p.length < 2) return null;
  const a = p[0]!;
  const b = p[p.length - 1]!;
  const corto = Math.hypot(b[0] - a[0], b[1] - a[1]) < 2;

  switch (strumento) {
    case 'riga':
    case 'freccia':
      return corto ? null : chiudi([a, b]);
    case 'retta':
      return corto ? null : chiudi(allaCornice(a, b, f));
    case 'rettangolo': {
      if (Math.abs(b[0] - a[0]) < 2 || Math.abs(b[1] - a[1]) < 2) return null;
      const v: Punto[] = [
        [a[0], a[1]],
        [b[0], a[1]],
        [b[0], b[1]],
        [a[0], b[1]],
      ];
      const out: Punto[] = [v[0]!];
      for (let i = 0; i < 4; i++) out.push(...segmenta(v[i]!, v[(i + 1) % 4]!, CAMPIONI_LATO));
      return chiudi(out);
    }
    case 'cerchio': {
      const r = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return r < 2 ? null : chiudi(arcoCampionato(a, r, r, 0, Math.PI * 2, CAMPIONI_CHIUSA));
    }
    case 'ellisse': {
      const rx = Math.abs(b[0] - a[0]) / 2;
      const ry = Math.abs(b[1] - a[1]) / 2;
      if (rx < 1 || ry < 1) return null;
      return chiudi(arcoCampionato([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], rx, ry, 0, Math.PI * 2, CAMPIONI_CHIUSA));
    }
    case 'arco': {
      if (p.length < 3) return chiudi([p[0]!, p[1]!]);
      const [i, j, k] = [p[0]!, p[1]!, p[2]!];
      const c = circonferenzaPerTre(i, k, j);
      if (!c) return chiudi([i, j]);
      const ang = (q: Punto): number => Math.atan2(q[1] - c.centro[1], q[0] - c.centro[0]);
      const a0 = ang(i);
      const a1 = ang(j);
      const am = ang(k);
      // Dei due archi fra inizio e fine, quello che passa per il terzo punto.
      const giro = (v: number): number => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const orario = !(giro(am - a0) <= giro(a1 - a0));
      let delta = a1 - a0;
      if (orario && delta > 0) delta -= 2 * Math.PI;
      if (!orario && delta < 0) delta += 2 * Math.PI;
      const n = Math.max(8, Math.round((CAMPIONI_ARCO * Math.abs(delta)) / (2 * Math.PI)));
      return chiudi(arcoCampionato(c.centro, c.raggio, c.raggio, a0, a0 + delta, n));
    }
    default:
      return chiudi(p);
  }
}

/**
 * Il valore da mostrare nella pastiglia: solo quello che ha senso senza una
 * scala nota, cioè gli angoli e le inclinazioni.
 */
export function letturaFigura(strumento: Strumento, punti: Punto[], f: Piano): { etichetta: string; valore: string } | null {
  const p = punti.map((q) => sulPiano(q, f));
  if (p.length < 2) return null;
  const a = p[0]!;
  const b = p[p.length - 1]!;
  const inclinazione = (): string => {
    let g = (Math.atan2(-(b[1] - a[1]), b[0] - a[0]) * 180) / Math.PI;
    if (g < 0) g += 180;
    return `${g.toFixed(1)}°`;
  };
  switch (strumento) {
    case 'riga':
    case 'retta':
    case 'freccia':
      return { etichetta: 'INCLINAZIONE', valore: inclinazione() };
    case 'angolo': {
      if (p.length < 3) return null;
      const [p1, v, p2] = [p[0]!, p[1]!, p[2]!];
      let g = Math.abs((Math.atan2(p1[1] - v[1], p1[0] - v[0]) - Math.atan2(p2[1] - v[1], p2[0] - v[0])) * (180 / Math.PI));
      if (g > 180) g = 360 - g;
      return { etichetta: 'ANGOLO', valore: `${g.toFixed(1)}°` };
    }
    default:
      return null;
  }
}
