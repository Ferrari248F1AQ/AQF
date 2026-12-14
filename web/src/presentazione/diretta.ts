import { useCallback, useEffect, useRef, useState } from 'react';
import type { Strumento } from './strumenti';
import type { PuntoSegno, Tratto } from './tratti';

/**
 * La diretta verso il proiettore (ripresa dalla lavagna di drAwQ).
 *
 * Una stanza per utente sul Raspberry: l'iPad trasmette, lo specchio
 * (/specchio, aperto sul PC dell'aula) riceve. Il collegamento è una
 * WebSocket: quello che cambia si accumula per un fotogramma e parte, senza
 * aspettare risposta. Il tratto in corso viaggia a pezzi (solo i punti nuovi)
 * e con l'istante in cui è stato tracciato; il laser come serie di posizioni,
 * ognuna con il suo istante. Lo specchio li ridisegna alla velocità della mano.
 */

/** Che cosa mostrare: documento, pagina (o foglio della lavagna), inquadratura. */
export interface StatoDiretta {
  tipo: 'stato';
  documento: string;
  pagina: number;
  lavagna: number | null;
  mostraSegni: boolean;
  /** La parte di pagina inquadrata, normalizzata: [x0, y0, x1, y1]. */
  riquadro: [number, number, number, number];
  /** Il QR del link alle slide, quando è mostrato in aula. */
  qr?: { url: string; svg: string } | null;
}

/** Il tratto in corso: `da` = quanti punti ha già lo specchio (0 = da capo, con strumento e colore). */
export interface TrattoDiretta {
  s?: Strumento;
  c?: string;
  w?: number;
  da: number;
  punti: PuntoSegno[];
  /** performance.now() di chi trasmette, quando l'ultimo punto è stato tracciato. */
  ts: number;
}

export interface PezzoDiretta {
  tipo: 'pezzo';
  tratto?: TrattoDiretta | null;
  /** Posizioni [x, y, istante]; `fine` quando il laser si spegne. */
  laser?: { punti: [number, number, number][]; fine?: boolean };
}

export type MessaggioDiretta =
  | StatoDiretta
  | { tipo: 'segni'; documento: string; pagina: number; tratti: Tratto[] }
  | PezzoDiretta
  | { tipo: 'presenze'; specchi: number; presentatori: number };

/** Il segno in costruzione, come lo vede chi trasmette. */
export interface CostruzioneDiretta {
  s: Strumento;
  c: string;
  w: number;
  p: PuntoSegno[];
}

/**
 * Il canale verso il Raspberry. Se cade (Wi‑Fi dell'aula, tunnel che si
 * riconnette) riprova da solo, sempre più piano fino a 10 secondi; appena
 * torna, il presentatore rimanda lo stato e lo specchio si riallinea.
 */
export function useDiretta(ruolo: 'presentatore' | 'specchio', suMessaggio: (m: MessaggioDiretta) => void) {
  const ws = useRef<WebSocket | null>(null);
  const gestore = useRef(suMessaggio);
  gestore.current = suMessaggio;
  const [collegato, setCollegato] = useState(false);
  const [specchi, setSpecchi] = useState(0);
  const [presentatori, setPresentatori] = useState(0);
  const specchiRif = useRef(0);

  useEffect(() => {
    let chiuso = false;
    let attesa = 500;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apri = () => {
      const protocollo = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const s = new WebSocket(`${protocollo}//${location.host}/api/diretta?ruolo=${ruolo}`);
      ws.current = s;
      s.onopen = () => {
        attesa = 500;
        setCollegato(true);
      };
      s.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data as string) as MessaggioDiretta;
          if (m.tipo === 'presenze') {
            specchiRif.current = m.specchi;
            setSpecchi(m.specchi);
            setPresentatori(m.presentatori);
          }
          gestore.current(m);
        } catch {
          /* messaggio non valido: si ignora */
        }
      };
      s.onclose = () => {
        setCollegato(false);
        trattoInviato.current = null;
        if (chiuso) return;
        timer = setTimeout(apri, attesa);
        attesa = Math.min(attesa * 2, 10_000);
      };
    };
    apri();
    return () => {
      chiuso = true;
      clearTimeout(timer);
      ws.current?.close();
    };
  }, [ruolo]);

  const invia = useCallback((m: MessaggioDiretta) => {
    const s = ws.current;
    if (s && s.readyState === WebSocket.OPEN) s.send(JSON.stringify(m));
  }, []);

  // --- Il pezzo di ogni fotogramma: tratto in corso e laser -------------------

  const inAttesa = useRef<Omit<PezzoDiretta, 'tipo'>>({});
  const fotogramma = useRef(0);
  const trattoInviato = useRef<{ lunghezza: number; ultimo: string; chiave: string } | null>(null);

  const programma = useCallback(() => {
    if (fotogramma.current) return;
    fotogramma.current = requestAnimationFrame(() => {
      fotogramma.current = 0;
      const corpo = inAttesa.current;
      inAttesa.current = {};
      if (Object.keys(corpo).length === 0 || specchiRif.current === 0) return;
      invia({ tipo: 'pezzo', ...corpo });
    });
  }, [invia]);

  /**
   * Il segno in costruzione (o null quando finisce). Si mandano solo i punti
   * nuovi: se il tratto non è cresciuto in coda — una figura che si ricalcola,
   * il punto sotto la penna di una spezzata — si manda intero.
   */
  const tratto = useCallback(
    (k: CostruzioneDiretta | null) => {
      if (!k || k.p.length === 0) {
        trattoInviato.current = null;
        inAttesa.current.tratto = null;
        programma();
        return;
      }
      const chiave = `${k.s}|${k.c}|${k.w}`;
      const prima = trattoInviato.current;
      const inCoda = inAttesa.current.tratto;
      const cresciuto =
        !!prima && prima.chiave === chiave && k.p.length > prima.lunghezza && k.p[prima.lunghezza - 1]!.join(',') === prima.ultimo && !(inCoda && inCoda.da === 0);
      let da = cresciuto ? prima!.lunghezza : 0;
      // Un pezzo ancora in attesa si fonde: si riparte dal suo inizio.
      if (cresciuto && inCoda && inCoda.da < da) da = inCoda.da;
      trattoInviato.current = { lunghezza: k.p.length, ultimo: k.p[k.p.length - 1]!.join(','), chiave };
      inAttesa.current.tratto = {
        ...(da === 0 ? { s: k.s, c: k.c, w: k.w } : {}),
        da,
        punti: k.p.slice(da),
        ts: performance.now(),
      };
      programma();
    },
    [programma],
  );

  /** Il laser (posizione normalizzata sulla pagina) o null quando si spegne. */
  const laser = useCallback(
    (p: [number, number] | null) => {
      const prima = inAttesa.current.laser?.punti ?? [];
      inAttesa.current.laser = p ? { punti: [...prima, [p[0], p[1], performance.now()]] } : { punti: prima, fine: true };
      programma();
    },
    [programma],
  );

  useEffect(() => () => cancelAnimationFrame(fotogramma.current), []);

  return { collegato, specchi, presentatori, invia, tratto, laser };
}
