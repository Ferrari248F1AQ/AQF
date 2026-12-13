import { memo, type ReactElement } from 'react';
import { campionaFigura, type Piano } from './figure';
import { SCHEDA_STRUMENTI, type Strumento } from './strumenti';
import { aManoLibera, contorno, figuraVecchia, LARGHEZZA, puntaFreccia, spezzata, type PuntoSegno, type Tratto } from './tratti';

/**
 * I segni nell'SVG della pagina (viewBox 0..1000 × 0..altezza).
 *
 * Memorizzati: il contorno della mano libera costa, e ridisegnare tutti i segni
 * a ogni movimento della punta (fino a 240 al secondo con la Pencil) faceva
 * restare indietro il tratto nuovo.
 */
export const TrattoSvg = memo(function TrattoSvg({ t, altezza, finito = true }: { t: Tratto; altezza: number; finito?: boolean }) {
  if (t.p.length === 0) return null;
  if (aManoLibera(t.s)) {
    const evid = t.s === 'evidenziatore';
    return <path d={contorno(t, altezza, finito)} fill={t.c} opacity={evid ? 0.35 : 1} style={evid ? { mixBlendMode: 'multiply' } : undefined} />;
  }
  if (t.s === 'nota') return <NotaSvg t={t} altezza={altezza} />;
  const linea = { stroke: t.c, strokeWidth: t.w, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const;
  if (figuraVecchia(t)) {
    const [a, b] = [t.p[0]!, t.p[1]!];
    const [x1, y1, x2, y2] = [a[0] * LARGHEZZA, a[1] * altezza, b[0] * LARGHEZZA, b[1] * altezza];
    return t.s === 'rettangolo' ? (
      <rect x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={Math.abs(x2 - x1)} height={Math.abs(y2 - y1)} {...linea} />
    ) : (
      <ellipse cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} rx={Math.abs(x2 - x1) / 2} ry={Math.abs(y2 - y1) / 2} {...linea} />
    );
  }
  return (
    <g {...linea}>
      <polyline points={spezzata(t.p, altezza)} />
      {t.s === 'freccia' && t.p.length >= 2 && <polyline points={puntaFreccia(t, altezza)} />}
    </g>
  );
});

/** Una nota: il testo su un cartellino, ancorato al punto toccato. */
function NotaSvg({ t, altezza }: { t: Tratto; altezza: number }) {
  const [x, y] = [t.p[0]![0] * LARGHEZZA, t.p[0]![1] * altezza];
  const corpo = 14 + t.w * 3;
  const righe = (t.t ?? '').split('\n').slice(0, 8);
  return (
    <g>
      <circle cx={x} cy={y} r={corpo * 0.22} fill={t.c} />
      <text
        x={x + corpo * 0.5}
        y={y - corpo * 0.35}
        fill={t.c}
        fontSize={corpo}
        fontWeight={700}
        fontFamily="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
        stroke="#ffffff"
        strokeWidth={corpo * 0.28}
        strokeLinejoin="round"
        paintOrder="stroke"
      >
        {righe.map((r, i) => (
          <tspan key={i} x={x + corpo * 0.5} dy={i === 0 ? 0 : corpo * 1.2}>
            {r}
          </tspan>
        ))}
      </text>
    </g>
  );
}

/** I segni già salvati: si ridisegnano solo quando l'elenco cambia. */
export const SegniSalvati = memo(function SegniSalvati({ segni, altezza }: { segni: Tratto[]; altezza: number }) {
  return (
    <>
      {segni.map((t) => (
        <TrattoSvg key={t.id} t={t} altezza={altezza} />
      ))}
    </>
  );
});

/** Un segno mentre lo si costruisce: lo strumento e i punti toccati finora. */
export interface Costruzione {
  s: Strumento;
  c: string;
  w: number;
  p: PuntoSegno[];
}

/**
 * La figura mentre la si sta costruendo (da drAwQ, FormaInCorso).
 *
 * L'anteprima disegna la stessa spezzata che verrà salvata — la ricava da
 * `campionaFigura` — così quello che si vede prima di alzare la punta è
 * esattamente quello che resta. Sopra, sottili e tratteggiati, i riferimenti di
 * costruzione: il raggio del compasso, la diagonale dell'ellisse, i lati
 * dell'arco e del goniometro. Non si salvano.
 */
export function FormaInCorso({ k, altezza, finito = false }: { k: Costruzione; altezza: number; finito?: boolean }) {
  if (k.p.length === 0) return null;
  if (aManoLibera(k.s)) return <TrattoSvg t={{ id: '', s: k.s as Tratto['s'], c: k.c, w: k.w, p: k.p }} altezza={altezza} finito={finito} />;
  const piano: Piano = { w: LARGHEZZA, h: altezza };
  const px = (p: PuntoSegno): [number, number] => [p[0] * LARGHEZZA, p[1] * altezza];
  const fine = px(k.p[k.p.length - 1]!);
  const guida = (a: [number, number], b: [number, number], chiave: string): ReactElement => (
    <line key={chiave} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={k.c} strokeWidth={k.w / 2} strokeDasharray="6 4" opacity={0.75} />
  );
  const riferimenti: ReactElement[] = [];
  if (k.s === 'cerchio' && k.p.length >= 2) riferimenti.push(guida(px(k.p[0]!), fine, 'raggio'));
  if ((k.s === 'ellisse' || k.s === 'rettangolo') && k.p.length >= 2) riferimenti.push(guida(px(k.p[0]!), fine, 'diagonale'));
  if (k.s === 'angolo' || k.s === 'arco') for (let i = 1; i < k.p.length; i++) riferimenti.push(guida(px(k.p[i - 1]!), px(k.p[i]!), `lato-${i}`));
  const vertici =
    SCHEDA_STRUMENTI[k.s].gesto === 'tocchi'
      ? k.p.map((p, i) => {
          const q = px(p);
          return <circle key={`v-${i}`} cx={q[0]} cy={q[1]} r={k.w * 1.6} fill={k.c} />;
        })
      : null;
  const due = k.p.map((p) => [p[0], p[1]] as [number, number]);
  const figura = k.s === 'angolo' || k.s === 'polilinea' ? due : (campionaFigura(k.s, due, piano) ?? due);
  const t: Tratto = { id: '', s: (k.s === 'angolo' ? 'polilinea' : k.s) as Tratto['s'], c: k.c, w: k.w, p: figura };
  return (
    <g>
      {riferimenti}
      {figura.length > 1 && <TrattoSvg t={t} altezza={altezza} />}
      {vertici}
    </g>
  );
}
