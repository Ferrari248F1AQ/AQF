import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../api';
import { SchermoQr } from '../componenti/Condividi';
import { useDiretta, type MessaggioDiretta, type StatoDiretta, type TrattoDiretta } from './diretta';
import { PaginaPdf } from './PaginaPdf';
import { esciSchermoIntero, useSchermoIntero } from './schermoIntero';
import { FormaInCorso, SegniSalvati } from './Segni';
import type { Strumento } from './strumenti';
import { LARGHEZZA, type PuntoSegno, type Tratto } from './tratti';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Lo specchio: la pagina da aprire sul PC collegato al proiettore (ripresa
 * dalla lavagna di drAwQ). Mostra quello che si vede sull'iPad, e
 * nient'altro: la pagina, i segni — anche quello che si sta tracciando —, la
 * parte inquadrata, il laser. Si apre una volta e segue l'iPad anche quando
 * cambia documento.
 */

/** Quanto si aspetta, al minimo, prima di ridisegnare quello che arriva. */
const MARGINE_MS = 60;
/** Oltre questo ritardo lo specchio smette di sembrare in diretta: meglio qualche scatto. */
const MARGINE_MAX_MS = 400;
const SCIA_MS = 380;
/** Senza movimenti, il laser si spegne da solo. */
const LASER_MS = 2500;
const FOGLIO_LAVAGNA = 1414 / 1000;

type TrattoInRiproduzione = { s: Strumento; c: string; w: number; punti: PuntoSegno[]; tempi: number[]; generazione: number };

export default function Specchio() {
  const vai = useNavigate();
  const schermo = useSchermoIntero({ ancheIos: true });
  const [stato, setStato] = useState<StatoDiretta | null>(null);
  const [segni, setSegni] = useState<Record<string, Tratto[]>>({});
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [proporzionePagina, setProporzionePagina] = useState(1.414);
  const area = useRef<HTMLDivElement>(null);
  const [misura, setMisura] = useState({ w: 0, h: 0 });

  // --- Documento e pagina ----------------------------------------------------

  const documento = stato?.documento ?? null;
  useEffect(() => {
    if (!documento) return;
    let annullato = false;
    let caricato: PDFDocumentProxy | null = null;
    setPdf(null);
    void (async () => {
      try {
        const [p, a] = await Promise.all([
          pdfjs.getDocument({ url: `/api/documenti/${documento}/pdf`, withCredentials: true, isEvalSupported: false }).promise,
          get<Record<string, Tratto[]>>(`/api/documenti/${documento}/annotazioni`),
        ]);
        caricato = p;
        if (annullato) return void p.destroy();
        // I segni arrivati in diretta mentre si caricava valgono più di quelli salvati.
        setSegni((prima) => {
          const salvati = Object.fromEntries(Object.entries(a).map(([k, v]) => [`${documento}|${k}`, v]));
          return { ...salvati, ...Object.fromEntries(Object.entries(prima).filter(([k]) => k.startsWith(`${documento}|`))) };
        });
        setPdf(p);
      } catch {
        /* il documento non si apre: si resta sulla schermata d'attesa */
      }
    })();
    return () => {
      annullato = true;
      void caricato?.destroy();
    };
  }, [documento]);

  const pagina = stato?.pagina ?? 1;
  const lavagna = stato?.lavagna ?? null;
  useEffect(() => {
    if (!pdf || lavagna) return;
    let annullato = false;
    void pdf.getPage(Math.min(Math.max(1, pagina), pdf.numPages)).then((p) => {
      if (annullato) return;
      const v = p.getViewport({ scale: 1 });
      setProporzionePagina(v.width / v.height);
    });
    return () => {
      annullato = true;
    };
  }, [pdf, pagina, lavagna]);

  const proporzione = lavagna ? FOGLIO_LAVAGNA : proporzionePagina;
  const W0 = LARGHEZZA;
  const H0 = W0 / proporzione;
  const chiave = documento ? `${documento}|${lavagna ? -lavagna : pagina}` : '';

  // --- Il tempo di chi trasmette, tradotto nel nostro (dalla lavagna di drAwQ) ----

  const scarti = useRef<{ quando: number; scarto: number }[]>([]);
  const scartoUsato = useRef<number | null>(null);
  const margineUsato = useRef(MARGINE_MS);
  /**
   * Lo scarto fra arrivo e istante dichiarato è il ritardo di rete più la
   * differenza fra i due orologi: il più piccolo degli ultimi secondi è quello
   * senza code. Il margine si adatta alla rete (95° percentile degli scarti):
   * piccolo con una rete regolare, più grande quanto serve con una irregolare,
   * perché lo specchio non resti mai senza punti da disegnare.
   */
  const aLocale = (ts: number | undefined): number => {
    const ora = performance.now();
    if (typeof ts !== 'number') return ora;
    const sc = scarti.current;
    sc.push({ quando: ora, scarto: ora - ts });
    while (sc.length > 0 && ora - sc[0]!.quando > 4000) sc.shift();
    const ordinati = sc.map((x) => x.scarto).sort((a, b) => a - b);
    const minimo = ordinati[0]!;
    const lento = ordinati[Math.min(ordinati.length - 1, Math.floor(ordinati.length * 0.95))]!;
    const serve = Math.min(MARGINE_MAX_MS, Math.max(MARGINE_MS, lento - minimo + 25));
    const u = scartoUsato.current;
    scartoUsato.current = u === null || minimo > u ? minimo : u - Math.min(u - minimo, 1.5);
    const m = margineUsato.current;
    margineUsato.current = serve > m ? serve : m - Math.min(m - serve, 0.5);
    return ts + scartoUsato.current + margineUsato.current;
  };

  const tratto = useRef<TrattoInRiproduzione | null>(null);
  const generazione = useRef(0);
  const [visibili, setVisibili] = useState(0);
  const laser = useRef<{ x: number; y: number; t: number }[]>([]);
  const laserFine = useRef(0);
  const laserEl = useRef<SVGGElement>(null);

  const ricevi = (m: MessaggioDiretta): void => {
    const ora = performance.now();
    if (m.tipo === 'stato') {
      setStato(m);
      return;
    }
    if (m.tipo === 'segni') {
      // I segni nuovi si applicano quando il tratto ha finito di scorrere:
      // applicati subito, il segno comparirebbe intero prima del tratto.
      const fineTratto = tratto.current ? Math.max(ora, ...tratto.current.tempi.slice(-1)) : ora;
      const applica = () => setSegni((s) => ({ ...s, [`${m.documento}|${m.pagina}`]: m.tratti }));
      if (fineTratto > ora + 5) window.setTimeout(applica, fineTratto - ora);
      else applica();
      return;
    }
    if (m.tipo !== 'pezzo') return;

    const pt = m.tratto as TrattoDiretta | null | undefined;
    if (pt) {
      const quando = aLocale(pt.ts);
      const t = tratto.current;
      if (pt.da > 0 && t && t.punti.length === pt.da) {
        // I punti si distribuiscono fra il pezzo precedente e questo, come sono
        // stati tracciati; dopo una pausa non si trascinano lungo la pausa.
        const prima = t.tempi[t.tempi.length - 1] ?? quando - 16;
        const inizio = Math.min(quando, Math.max(prima, quando - 100));
        pt.punti.forEach((p, i) => {
          t.punti.push(p);
          t.tempi.push(inizio + ((quando - inizio) * (i + 1)) / pt.punti.length);
        });
      } else if (pt.da === 0) {
        generazione.current++;
        tratto.current = {
          s: pt.s ?? 'penna',
          c: pt.c ?? '#e53935',
          w: pt.w ?? 3,
          punti: [...pt.punti],
          // Una figura ricalcolata (cerchio, spezzata) compare intera al suo momento.
          tempi: pt.punti.map(() => quando),
          generazione: generazione.current,
        };
      }
    } else if (pt === null && tratto.current) {
      // La fine del tratto: quando ha finito di scorrere.
      const gen = tratto.current.generazione;
      const fine = Math.max(ora, ...tratto.current.tempi.slice(-1));
      window.setTimeout(() => {
        if (tratto.current?.generazione === gen) {
          tratto.current = null;
          setVisibili(0);
        }
      }, Math.max(0, fine - ora) + 120);
    }

    const pl = m.laser;
    if (pl) {
      for (const [x, y, ts] of pl.punti) {
        const t = aLocale(ts);
        const ultimo = laser.current[laser.current.length - 1];
        if (!ultimo || t >= ultimo.t) laser.current.push({ x, y, t });
      }
      if (pl.fine) {
        const ultimo = laser.current[laser.current.length - 1];
        laserFine.current = Math.max(ultimo?.t ?? ora, ora);
      } else if (pl.punti.length) laserFine.current = 0;
      if (laser.current.length > 400) laser.current = laser.current.slice(-200);
    }
  };

  const diretta = useDiretta('specchio', ricevi);

  // Fotogramma per fotogramma: quanti punti del tratto mostrare, e dove sta il laser.
  const proporzioneRif = useRef(proporzione);
  proporzioneRif.current = proporzione;
  const scalaRif = useRef(1);
  useEffect(() => {
    let id = 0;
    let mostrati = -1;
    const passo = (): void => {
      id = requestAnimationFrame(passo);
      const ora = performance.now();
      const t = tratto.current;
      if (t) {
        let n = t.punti.length;
        while (n > 0 && t.tempi[n - 1]! > ora) n--;
        if (n !== mostrati) {
          mostrati = n;
          setVisibili(n);
        }
      } else mostrati = 0;
      disegnaLaser(ora);
    };
    id = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const disegnaLaser = (ora: number): void => {
    const g = laserEl.current;
    if (!g) return;
    const punti = laser.current;
    const spento = (laserFine.current && ora >= laserFine.current) || punti.length === 0 || ora - punti[punti.length - 1]!.t > LASER_MS;
    if (spento || punti[0]!.t > ora) {
      if (g.style.display !== 'none') g.style.display = 'none';
      return;
    }
    // La testa: interpolata fra i due punti a cavallo di adesso.
    let i = punti.length - 1;
    while (i > 0 && punti[i]!.t > ora) i--;
    const a = punti[i]!;
    const b = punti[i + 1];
    const f = b && b.t > a.t ? Math.min(1, (ora - a.t) / (b.t - a.t)) : 0;
    const x = b ? a.x + (b.x - a.x) * f : a.x;
    const y = b ? a.y + (b.y - a.y) * f : a.y;
    const W = LARGHEZZA;
    const H = W / (proporzioneRif.current || 1.414);
    const s = scalaRif.current || 1;
    const scia: string[] = [];
    for (let k = 0; k <= i; k++) if (ora - punti[k]!.t < SCIA_MS) scia.push(`${punti[k]!.x * W},${punti[k]!.y * H}`);
    scia.push(`${x * W},${y * H}`);
    g.style.display = '';
    const [alone, testa, centro, coda] = Array.from(g.children) as SVGElement[];
    coda!.setAttribute('points', scia.join(' '));
    coda!.setAttribute('stroke-width', String(6 / s));
    for (const [el, r] of [
      [alone, 18],
      [testa, 8],
      [centro, 3],
    ] as const) {
      el!.setAttribute('cx', String(x * W));
      el!.setAttribute('cy', String(y * H));
      el!.setAttribute('r', String(r / s));
    }
  };

  // --- Inquadratura ------------------------------------------------------------

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const m = (): void => {
      const r = el.getBoundingClientRect();
      setMisura({ w: r.width, h: r.height });
    };
    m();
    const o = new ResizeObserver(m);
    o.observe(el);
    return () => o.disconnect();
  }, []);

  /**
   * La stessa inquadratura dell'iPad, adattata a questo schermo: con
   * proporzioni diverse (un iPad è 4:3, un proiettore 16:9) si vede un po' di
   * più ai lati, mai di meno.
   */
  const [x0, y0, x1, y1] = stato?.riquadro ?? [0, 0, 1, 1];
  const rw = Math.max(0.01, x1 - x0) * W0;
  const rh = Math.max(0.01, y1 - y0) * H0;
  const scala = misura.w > 0 ? Math.min(misura.w / rw, misura.h / rh) * 0.98 : 1;
  const cx = ((x0 + x1) / 2) * W0;
  const cy = ((y0 + y1) / 2) * H0;
  scalaRif.current = scala;

  /**
   * Lo zoom insegue la posizione ricevuta con un passo morbido, scritto
   * direttamente sull'elemento: gli aggiornamenti arrivano a gruppi, e
   * applicati così com'erano il foglio avanzava a gradini.
   */
  const foglioEl = useRef<HTMLDivElement>(null);
  const bersaglio = useRef({ s: 1, cx: 0, cy: 0, w: 0, h: 0 });
  const attuale = useRef<{ s: number; cx: number; cy: number } | null>(null);
  const ultimaChiave = useRef<string | null>(null);
  bersaglio.current = { s: scala, cx, cy, w: misura.w, h: misura.h };
  if (chiave !== ultimaChiave.current) {
    // Pagina nuova: si parte già al posto giusto, senza volare da quella di prima.
    ultimaChiave.current = chiave;
    attuale.current = null;
  }
  useEffect(() => {
    let id = 0;
    let fermoDa = 0;
    const passo = (): void => {
      id = requestAnimationFrame(passo);
      const el = foglioEl.current;
      if (!el) return;
      const b = bersaglio.current;
      const a = attuale.current ?? { s: b.s, cx: b.cx, cy: b.cy };
      const k = 0.45;
      const s = Math.exp(Math.log(a.s) + (Math.log(b.s) - Math.log(a.s)) * k);
      const cxN = a.cx + (b.cx - a.cx) * k;
      const cyN = a.cy + (b.cy - a.cy) * k;
      const vicino = Math.abs(s / b.s - 1) < 0.002 && Math.abs(cxN - b.cx) < 0.3 && Math.abs(cyN - b.cy) < 0.3;
      const n = vicino ? { s: b.s, cx: b.cx, cy: b.cy } : { s, cx: cxN, cy: cyN };
      attuale.current = n;
      const t = `translate(${b.w / 2}px, ${b.h / 2}px) scale(${n.s}) translate(${-n.cx}px, ${-n.cy}px)`;
      if (el.style.transform !== t) el.style.transform = t;
      const ora = performance.now();
      if (!vicino) {
        fermoDa = ora;
        if (el.style.willChange !== 'transform') el.style.willChange = 'transform';
      } else if (el.style.willChange && ora - fermoDa > 250) el.style.willChange = '';
    };
    id = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(id);
  }, []);

  // Nitida allo zoom del proiettore, ricalcolata solo quando lo zoom si ferma.
  const [nitidezza, setNitidezza] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => setNitidezza(Math.min(6, Math.max(1, Math.round(scala * 2) / 2))), 300);
    return () => clearTimeout(t);
  }, [scala]);

  const segniPagina = segni[chiave];
  const livelloSegni = useMemo(
    () => (stato?.mostraSegni || lavagna) && segniPagina ? <SegniSalvati segni={segniPagina} altezza={H0} /> : null,
    [segniPagina, H0, stato?.mostraSegni, lavagna],
  );

  // --- Comandi: col mouse compaiono, da soli spariscono -------------------------

  const [comandi, setComandi] = useState(true);
  useEffect(() => {
    let t = setTimeout(() => setComandi(false), 4000);
    const muovi = () => {
      setComandi(true);
      clearTimeout(t);
      t = setTimeout(() => setComandi(false), 3000);
    };
    const tasto = (e: KeyboardEvent) => {
      if (e.key === 'f' || e.key === 'F') schermo.alterna();
    };
    window.addEventListener('pointermove', muovi);
    window.addEventListener('pointerdown', muovi);
    window.addEventListener('keydown', tasto);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointermove', muovi);
      window.removeEventListener('pointerdown', muovi);
      window.removeEventListener('keydown', tasto);
    };
  }, [schermo.alterna]); // eslint-disable-line react-hooks/exhaustive-deps

  const pronto = !!stato && !!pdf;
  const statoCollegamento = !diretta.collegato ? '🔴 Non collegato, riprovo…' : diretta.presentatori > 0 ? '🟢 Segue l’iPad' : '🟡 In attesa dell’iPad';

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#141513', color: '#fff', overflow: 'hidden', cursor: comandi ? 'default' : 'none' }}>
      <div ref={area} style={{ position: 'absolute', inset: 0 }}>
        {pronto && (
          <div
            ref={foglioEl}
            style={{ position: 'absolute', left: 0, top: 0, width: W0, height: H0, transformOrigin: '0 0', background: '#fff', boxShadow: '0 18px 60px rgba(0,0,0,.55)' }}
          >
            {lavagna ? (
              <div style={{ position: 'absolute', inset: 0, background: '#fff' }} aria-label={`Lavagna, foglio ${lavagna}`} />
            ) : (
              <div style={{ position: 'absolute', inset: 0 }}>
                <PaginaPdf pdf={pdf} numero={Math.min(Math.max(1, pagina), pdf.numPages)} larghezza={W0} altezza={H0} nitidezza={nitidezza} />
              </div>
            )}
            <svg viewBox={`0 0 ${W0} ${H0}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
              {livelloSegni}
              {tratto.current && visibili > 0 && (
                <FormaInCorso k={{ s: tratto.current.s, c: tratto.current.c, w: tratto.current.w, p: tratto.current.punti.slice(0, visibili) }} altezza={H0} />
              )}
              {/* Il laser lo disegna il fotogramma, direttamente: niente React a 60 volte al secondo. */}
              <g ref={laserEl} style={{ display: 'none' }}>
                <circle fill="rgba(255,40,40,.35)" />
                <circle fill="rgba(255,45,45,.95)" />
                <circle fill="rgba(255,235,235,.95)" />
                <polyline fill="none" stroke="rgba(255,40,40,.45)" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            </svg>
          </div>
        )}

        {!pronto && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 22, padding: 40, textAlign: 'center' }}>
            <div style={{ font: '700 30px/1.3 var(--font)', maxWidth: 760 }}>
              {!diretta.collegato ? 'Collegamento in corso…' : stato ? 'Carico la presentazione…' : 'Specchio pronto'}
            </div>
            {!stato && (
              <div style={{ font: '400 18px/1.6 var(--font)', color: 'rgba(255,255,255,.6)', maxWidth: 640 }}>
                Apri una presentazione sull’iPad, con lo stesso account: qui compare la pagina, con i segni, lo zoom e il laser mentre li fai.
              </div>
            )}
            {!schermo.attivo && schermo.supportato && (
              <button
                type="button"
                onClick={schermo.alterna}
                style={{ font: '700 15px var(--font)', letterSpacing: '.06em', background: '#e3ab2f', color: '#1c1c1a', border: 'none', borderRadius: 10, padding: '14px 24px', cursor: 'pointer' }}
              >
                SCHERMO INTERO
              </button>
            )}
            <div style={{ font: '400 14px var(--font)', color: 'rgba(255,255,255,.4)' }}>F schermo intero</div>
          </div>
        )}

        {stato?.qr && <SchermoQr url={stato.qr.url} svg={stato.qr.svg} />}

        {/* Il collegamento caduto si deve vedere: un'immagine ferma sembra una lezione in pausa. */}
        {!diretta.collegato && pronto && (
          <div style={{ position: 'absolute', top: 14, right: 14, font: '700 13px var(--font)', background: 'rgba(192,73,47,.9)', padding: '6px 12px', borderRadius: 999 }}>
            COLLEGAMENTO INTERROTTO · RIPROVO…
          </div>
        )}

        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            padding: '12px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            background: 'linear-gradient(rgba(0,0,0,.75), rgba(0,0,0,0))',
            opacity: comandi ? 1 : 0,
            transition: 'opacity .3s ease',
            pointerEvents: comandi ? 'auto' : 'none',
          }}
        >
          <button
            type="button"
            onClick={() => (esciSchermoIntero(), vai('/'))}
            style={{ height: 44, padding: '0 14px', borderRadius: 12, border: 'none', background: 'rgba(255,255,255,.14)', color: '#fff', font: '700 15px var(--font)', cursor: 'pointer' }}
          >
            ✕ Chiudi
          </button>
          <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            <strong>📽 Specchio</strong> · {statoCollegamento}
          </div>
          {schermo.supportato && (
            <button
              type="button"
              onClick={schermo.alterna}
              style={{ height: 44, padding: '0 14px', borderRadius: 12, border: 'none', background: 'rgba(255,255,255,.14)', color: '#fff', font: '700 15px var(--font)', cursor: 'pointer' }}
            >
              {schermo.attivo ? '⤡ Finestra' : '⤢ Schermo intero'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
