import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as EventoPuntatore } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, get, patch, type Condivisione, type Documento } from '../api';
import { condivisioneAttiva, copia, SchermoQr } from '../componenti/Condividi';
import { avvisa } from '../dialoghi';
import { useSessione } from '../sessione';
import { Cronometro, useInizioLezione } from './Cronometro';
import { useDiretta } from './diretta';
import { letturaFigura, campionaFigura, type Piano } from './figure';
import { LaserSorvolo } from './Laser';
import { FormaInCorso, SegniSalvati, type Costruzione } from './Segni';
import { PREFERITI_INIZIALI, SCHEDA_STRUMENTI, strumentoValido, type Strumento } from './strumenti';
import { PaginaPdf } from './PaginaPdf';
import { usePennaVicina } from './penna';
import { Registratore, registrazioneSupportata } from './registratore';
import { esciSchermoIntero, inSchermoIntero, useSchermoIntero } from './schermoIntero';
import { Tavolozza } from './Tavolozza';
import { aManoLibera, cancellaPezzo, LARGHEZZA, nuovoId, semplifica, tocca, type PuntoSegno, type Tratto } from './tratti';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type Punto = [number, number, number];
type Vista = { scala: number; x: number; y: number };

const PREFERENZE = 'aqf.penna';
function preferenze(): { strumento: Strumento; colore: string; spessore: number; preferiti: Strumento[] } {
  const base = { strumento: 'penna' as Strumento, colore: '#e53935', spessore: 3, preferiti: PREFERITI_INIZIALI };
  try {
    const v = JSON.parse(localStorage.getItem(PREFERENZE) ?? 'null');
    if (!v) return base;
    return {
      strumento: strumentoValido(v.strumento) ? v.strumento : base.strumento,
      colore: typeof v.colore === 'string' ? v.colore : base.colore,
      spessore: typeof v.spessore === 'number' ? v.spessore : base.spessore,
      preferiti: Array.isArray(v.preferiti) ? v.preferiti.filter(strumentoValido) : base.preferiti,
    };
  } catch {
    return base;
  }
}

/** La gomma fine toglie pochi pixel attorno alla punta (a schermo, a qualunque ingrandimento). */
const GOMMA_FINE_PX = 7;
/** Quanto vicino all'ultimo vertice bisogna toccare per chiudere una spezzata (px a schermo). */
const CHIUSURA_PX = 16;

const NESSUN_SEGNO: Tratto[] = [];

/** Dopo che la punta si alza, per quanto un tocco è ancora considerato il palmo. */
const PALMO_MS = 700;
/**
 * Per quanto, dopo l'ultimo contatto o sorvolo della Pencil, si considera che
 * la si tenga in mano. In quel tempo le dita non ingrandiscono, non spostano e
 * non sfogliano con un tocco: è quasi sempre la mano che scrive appoggiata.
 * Resta solo lo scorrimento deciso per cambiare pagina.
 */
const PENNA_IN_MANO_MS = 3000;
/**
 * Un contatto più largo di così è un palmo, non un dito. Vale solo con la Pencil in
 * mano: l'iPad riporta per un dito normale anche 40–60 px, e una soglia bassa (era 38)
 * scartava le dita del pizzico come se fossero il palmo.
 */
const CONTATTO_PALMO_PX = 110;

/** Diagnostica dei tocchi, accesa dalle Impostazioni su questo dispositivo. */
function diagnosticaAttiva(): boolean {
  try {
    return localStorage.getItem('aqf.diagnostica') === '1';
  } catch {
    return false;
  }
}
/** Di quanto devono allargarsi (o stringersi) due dita prima di ingrandire. */
const SOGLIA_PIZZICO = 0.1;
/** Con la Pencil in mano il pizzico deve essere più deciso: la mano appoggiata non allarga le dita. */
const SOGLIA_PIZZICO_PENNA = 0.18;
/** Tenere la punta ferma sul vetro così a lungo apre la barra degli strumenti. */
const PRESSIONE_LUNGA_MS = 550;
const PRESSIONE_LUNGA_PX = 6;
/** Sotto questo ingrandimento, a dita alzate si torna a pagina intera. */
const SCATTO_SCALA = 1.25;
/** Il foglio della lavagna: A orizzontale (√2 : 1). */
const FOGLIO_LAVAGNA = { w: 1414, h: 1000 };

/** Quanto resta visibile il laser dopo che la punta è passata. */
const LASER_MS = 900;

/**
 * La presentazione: il documento a tutto schermo, con le annotazioni sopra.
 *
 * Chi la usa ha in mano la Pencil e davanti una classe: lo schermo deve
 * mostrare la pagina e nient'altro. La barra degli strumenti compare solo
 * avvicinando la punta al bordo sinistro; i comandi (uscita, pagine,
 * registrazione) compaiono con un tocco di dito al centro e se ne vanno da
 * soli. Il cronometro è un numero tenue nell'angolo, che si fa notare solo
 * quando si avvicina la pausa.
 *
 * Ruoli dei puntatori, come in drAwQ:
 * - **penna** e **mouse** disegnano con lo strumento scelto;
 * - **dito**: sfoglia (scorrimento orizzontale o tocco ai bordi), ingrandisce
 *   con due dita, apre i comandi con un tocco al centro. Disegna solo se lo si
 *   chiede, e mai mentre la penna è in uso: il palmo appoggiato non lascia segni.
 */
export default function Presentazione() {
  const { id = '' } = useParams();
  const vai = useNavigate();
  const { utente, aggiornaImpostazioni } = useSessione();
  const imp = utente!.impostazioni;

  const [doc, setDoc] = useState<Documento | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [pagina, setPagina] = useState(1);
  /**
   * La lavagna: fogli bianchi del documento, numerati 1, 2, 3… e salvati come
   * pagine negative (-1, -2…) accanto alle annotazioni delle slide. Quando è
   * aperta, `chiave` indica il foglio della lavagna invece della slide.
   */
  const [lavagna, setLavagna] = useState<number | null>(null);
  const chiave = lavagna ? -lavagna : pagina;
  const [dimPagina, setDimPagina] = useState<{ w: number; h: number } | null>(null);
  const [schermo, setSchermo] = useState({ w: window.innerWidth, h: window.innerHeight });

  const [annotazioni, setAnnotazioni] = useState<Record<number, Tratto[]>>({});
  const storia = useRef<Record<number, { indietro: Tratto[][]; avanti: Tratto[][] }>>({});
  const [, setVersioneStoria] = useState(0);
  const [mostraSegni, setMostraSegni] = useState(true);

  const iniziali = useMemo(preferenze, []);
  const [strumento, setStrumento] = useState<Strumento>(iniziali.strumento);
  const [colore, setColore] = useState(iniziali.colore);
  const [spessore, setSpessore] = useState(iniziali.spessore);
  const [preferiti, setPreferiti] = useState<Strumento[]>(iniziali.preferiti);
  useEffect(() => {
    try {
      localStorage.setItem(PREFERENZE, JSON.stringify({ strumento, colore, spessore, preferiti }));
    } catch {
      /* niente */
    }
  }, [strumento, colore, spessore, preferiti]);

  const [vista, setVista] = useState<Vista>({ scala: 1, x: 0, y: 0 });
  const [nitidezza, setNitidezza] = useState(1);
  /**
   * Il segno in costruzione: per gli strumenti a tratto i punti sotto la
   * punta, per quelli a tocchi i vertici già fissati, per quelli a due
   * estremi il primo. `cursore` è il punto ancora sotto la punta (da drAwQ):
   * l'anteprima mostra entrambi, il salvataggio solo i fissati.
   */
  const [inCorso, setInCorso] = useState<Costruzione | null>(null);
  const [cursore, setCursore] = useState<PuntoSegno | null>(null);
  const [lettura, setLettura] = useState<{ etichetta: string; valore: string; k: Costruzione | null } | null>(null);
  const [notaAperta, setNotaAperta] = useState<PuntoSegno | null>(null);
  const [laser, setLaser] = useState<{ x: number; y: number; t: number }[]>([]);
  const [comandi, setComandi] = useState(false);
  /** Il link alle slide mostrato a tutto schermo in aula (e sullo specchio). */
  const [qrInAula, setQrInAula] = useState<Condivisione | null>(null);

  // --- Diretta verso il proiettore (/specchio) ---------------------------------

  const diretta = useDiretta('presentatore', () => undefined);

  const barra = useRef<HTMLDivElement>(null);
  const foglio = useRef<HTMLDivElement>(null);
  const penna = usePennaVicina(barra);
  const schermoIntero = useSchermoIntero();
  const [inizioLezione, azzeraLezione] = useInizioLezione();

  // --- Caricamento -----------------------------------------------------------

  useEffect(() => {
    if (!id) return;
    let annullato = false;
    let caricato: PDFDocumentProxy | null = null;
    setPdf(null);
    setDimPagina(null);
    void (async () => {
      try {
        const d = await get<Documento>(`/api/documenti/${id}`);
        if (annullato) return;
        setDoc(d);
        const [p, a] = await Promise.all([
          pdfjs.getDocument({ url: `/api/documenti/${id}/pdf`, withCredentials: true, isEvalSupported: false }).promise,
          get<Record<string, Tratto[]>>(`/api/documenti/${id}/annotazioni`),
        ]);
        caricato = p;
        if (annullato) return void p.destroy();
        setAnnotazioni(Object.fromEntries(Object.entries(a).map(([k, v]) => [Number(k), v])));
        setPdf(p);
        setPagina(Math.min(Math.max(1, d.ultima_pagina), p.numPages));
        void patch(`/api/documenti/${id}`, { aperto: true, ...(d.pagine !== p.numPages ? { pagine: p.numPages } : {}) });
      } catch (err) {
        if (!annullato) setErrore((err as Error).message);
      }
    })();
    return () => {
      annullato = true;
      void caricato?.destroy();
    };
  }, [id]);

  useEffect(() => {
    if (!pdf) return;
    let annullato = false;
    void pdf.getPage(pagina).then((p) => {
      if (annullato) return;
      const v = p.getViewport({ scale: 1 });
      setDimPagina({ w: v.width, h: v.height });
    });
    return () => {
      annullato = true;
    };
  }, [pdf, pagina]);

  useLayoutEffect(() => {
    const aggiorna = () => setSchermo({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', aggiorna);
    window.visualViewport?.addEventListener('resize', aggiorna);
    return () => {
      window.removeEventListener('resize', aggiorna);
      window.visualViewport?.removeEventListener('resize', aggiorna);
    };
  }, []);

  // La pagina riempie lo schermo senza deformarsi.
  // La lavagna ha le proporzioni di un foglio A orizzontale, uguali sull'iPad e
  // sul proiettore: i segni restano dove li si è fatti anche su schermi diversi.
  const dimVista = lavagna ? FOGLIO_LAVAGNA : dimPagina;
  const box = useMemo(() => {
    if (!dimVista) return null;
    const k = Math.min(schermo.w / dimVista.w, schermo.h / dimVista.h);
    return { w: Math.floor(dimVista.w * k), h: Math.floor(dimVista.h * k) };
  }, [dimVista, schermo]);
  const altezzaVB = dimVista ? (LARGHEZZA * dimVista.h) / dimVista.w : LARGHEZZA;
  const piano: Piano = { w: LARGHEZZA, h: altezzaVB };

  // Ingranditi, la pagina si ridisegna più nitida quando il gesto si ferma.
  useEffect(() => {
    const t = setTimeout(() => setNitidezza(Math.min(4, Math.max(1, Math.round(vista.scala * 2) / 2))), 250);
    return () => clearTimeout(t);
  }, [vista.scala]);

  // Il presentatore manda lo stato a ogni cambio, e i segni della pagina
  // quando cambiano o quando si collega un nuovo specchio.
  useEffect(() => {
    if (!pdf || !box || !diretta.collegato) return;
    // La parte di pagina inquadrata (come la lavagna di drAwQ): lo specchio la
    // adatta al suo schermo, con proporzioni diverse si vede un po' di più ai lati.
    const id_ = requestAnimationFrame(() => {
      const w = box.w * vista.scala;
      const h = box.h * vista.scala;
      const sx = schermo.w / 2 + vista.x - w / 2;
      const sy = schermo.h / 2 + vista.y - h / 2;
      const t = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
      diretta.invia({
        tipo: 'stato',
        documento: id,
        pagina,
        lavagna,
        mostraSegni,
        riquadro: [t(-sx / w), t(-sy / h), t((schermo.w - sx) / w), t((schermo.h - sy) / h)],
        qr: qrInAula ? { url: qrInAula.url, svg: qrInAula.qr } : null,
      });
    });
    return () => cancelAnimationFrame(id_);
  }, [pdf, box, diretta.collegato, id, pagina, lavagna, mostraSegni, vista, schermo, qrInAula]); // eslint-disable-line react-hooks/exhaustive-deps
  const segniPagina = annotazioni[chiave];
  useEffect(() => {
    if (!pdf || !diretta.collegato || diretta.specchi === 0) return;
    diretta.invia({ tipo: 'segni', documento: id, pagina: chiave, tratti: segniPagina ?? [] });
  }, [pdf, diretta.collegato, diretta.specchi, id, chiave, segniPagina]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lo schermo non si spegne durante la lezione.
  useEffect(() => {
    let blocco: { release: () => Promise<void> } | null = null;
    const chiedi = async () => {
      try {
        blocco = await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null;
      } catch {
        /* non concesso: pazienza */
      }
    };
    void chiedi();
    const visibile = () => document.visibilityState === 'visible' && void chiedi();
    document.addEventListener('visibilitychange', visibile);
    return () => {
      document.removeEventListener('visibilitychange', visibile);
      void blocco?.release();
    };
  }, []);

  // --- Salvataggio delle annotazioni ----------------------------------------

  const daSalvare = useRef(new Set<number>());
  const ultimeAnnotazioni = useRef(annotazioni);
  ultimeAnnotazioni.current = annotazioni;
  const timerSalva = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const salva = useCallback(
    (keepalive = false) => {
      clearTimeout(timerSalva.current);
      const pagine = [...daSalvare.current];
      daSalvare.current.clear();
      for (const p of pagine) {
        void api('PUT', `/api/documenti/${id}/annotazioni/${p}`, { tratti: ultimeAnnotazioni.current[p] ?? [] }, { keepalive }).catch(() => {
          daSalvare.current.add(p);
          avvisa('Annotazioni non salvate: riprovo fra poco.');
          timerSalva.current = setTimeout(() => salva(), 5000);
        });
      }
    },
    [id],
  );

  useEffect(() => {
    const via = () => salva(true);
    window.addEventListener('pagehide', via);
    return () => {
      window.removeEventListener('pagehide', via);
      salva(true);
    };
  }, [salva]);

  const cambiaSegni = useCallback(
    (p: number, nuovi: Tratto[], storico = true) => {
      setAnnotazioni((prima) => {
        if (storico) {
          const s = (storia.current[p] ??= { indietro: [], avanti: [] });
          s.indietro.push(prima[p] ?? []);
          if (s.indietro.length > 100) s.indietro.shift();
          s.avanti = [];
        }
        return { ...prima, [p]: nuovi };
      });
      setVersioneStoria((v) => v + 1);
      daSalvare.current.add(p);
      clearTimeout(timerSalva.current);
      timerSalva.current = setTimeout(() => salva(), 800);
    },
    [salva],
  );

  const annulla = () => {
    const s = storia.current[chiave];
    const prima = s?.indietro.pop();
    if (!s || !prima) return;
    s.avanti.push(annotazioni[chiave] ?? []);
    cambiaSegni(chiave, prima, false);
  };
  const ripeti = () => {
    const s = storia.current[chiave];
    const dopo = s?.avanti.pop();
    if (!s || !dopo) return;
    s.indietro.push(annotazioni[chiave] ?? []);
    cambiaSegni(chiave, dopo, false);
  };

  // --- Pagine ----------------------------------------------------------------

  const registratore = useRef<Registratore | null>(null);
  const [registrando, setRegistrando] = useState(false);

  const vaiA = useCallback(
    (n: number) => {
      if (!pdf) return;
      const p = Math.min(Math.max(1, n), pdf.numPages);
      setPagina(p);
      setVista({ scala: 1, x: 0, y: 0 });
      setInCorso(null);
      registratore.current?.segnaPagina(p);
    },
    [pdf],
  );

  /** Quanti fogli ha la lavagna: almeno uno, più quelli già scritti. */
  const fogliLavagna = Math.max(
    1,
    lavagna ?? 1,
    ...Object.keys(annotazioni)
      .map(Number)
      .filter((k) => k < 0 && (annotazioni[k]?.length ?? 0) > 0)
      .map((k) => -k),
  );
  const ultimaLavagna = useRef(1);

  const vaiALavagna = useCallback((n: number | null) => {
    setLavagna(n);
    if (n) ultimaLavagna.current = n;
    setVista({ scala: 1, x: 0, y: 0 });
    setInCorso(null);
    registratore.current?.segnaPagina(n ? -n : pagina);
  }, [pagina]);

  const alternaLavagna = useCallback(() => {
    vaiALavagna(lavagna ? null : ultimaLavagna.current);
  }, [lavagna, vaiALavagna]);

  /** Avanti/indietro: fra le slide, o fra i fogli della lavagna se è aperta. */
  const naviga = useCallback(
    (passo: 1 | -1) => {
      if (!lavagna) return vaiA(pagina + passo);
      const n = lavagna + passo;
      if (n < 1) return;
      // Dopo l'ultimo foglio se ne apre uno nuovo, ma solo se quello attuale è stato usato.
      if (n > fogliLavagna && (annotazioni[-lavagna]?.length ?? 0) === 0) return;
      vaiALavagna(n);
    },
    [lavagna, pagina, vaiA, fogliLavagna, annotazioni, vaiALavagna],
  );

  useEffect(() => {
    if (!pdf) return;
    const t = setTimeout(() => void patch(`/api/documenti/${id}`, { ultima_pagina: pagina }).catch(() => undefined), 1500);
    return () => clearTimeout(t);
  }, [pagina, pdf, id]);

  useEffect(() => {
    const tasto = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input,textarea')) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) {
        e.preventDefault();
        naviga(1);
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) {
        e.preventDefault();
        naviga(-1);
      } else if (e.key === 'l' || e.key === 'L') alternaLavagna();
      // Esc: se il browser è a schermo intero lo chiude lui; altrimenti si esce dalla presentazione.
      else if (e.key === 'Escape') {
        // Prima si abbandona la figura a metà; poi, fuori dallo schermo intero, si esce.
        if (inCorso || lettura) {
          setInCorso(null);
          setCursore(null);
          setLettura(null);
        } else if (!inSchermoIntero()) void esci();
      }
      else if (e.key === 'Home' && !lavagna) vaiA(1);
      else if (e.key === 'End' && pdf && !lavagna) vaiA(pdf.numPages);
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) ripeti();
        else annulla();
      }
    };
    window.addEventListener('keydown', tasto);
    return () => window.removeEventListener('keydown', tasto);
  });

  // --- Registrazione ---------------------------------------------------------

  const avviaRegistrazione = useCallback(async () => {
    const r = (registratore.current ??= new Registratore());
    r.onCambio = setRegistrando;
    r.onErrore = (m) => avvisa(`🎙️ ${m}`);
    try {
      await r.avvia(id, pagina);
    } catch (err) {
      const e = err as Error & { name?: string };
      avvisa(e.name === 'NotAllowedError' ? 'Microfono non concesso: abilitalo nelle impostazioni del browser.' : e.message);
    }
  }, [id, pagina]);

  const fermaRegistrazione = useCallback(async () => {
    try {
      const piena = await registratore.current?.ferma();
      avvisa(piena ? 'Registrazione salvata.' : 'Nessun audio ricevuto: la registrazione vuota non è stata salvata.');
    } catch (err) {
      avvisa(`Registrazione: ${(err as Error).message}`);
    }
  }, []);

  const avviataAuto = useRef(false);
  useEffect(() => {
    if (!pdf || avviataAuto.current || !imp.registrazione.automatica || !registrazioneSupportata()) return;
    avviataAuto.current = true;
    void avviaRegistrazione();
  }, [pdf, imp.registrazione.automatica, avviaRegistrazione]);

  useEffect(() => () => void registratore.current?.ferma().catch(() => undefined), []);

  // Mentre registra, il pulsante mostra tempo e audio già al sicuro sul
  // Raspberry: si vede subito se qualcosa non va, non a fine lezione.
  const [, setBattito] = useState(0);
  useEffect(() => {
    if (!registrando) return;
    const t = setInterval(() => setBattito((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [registrando]);
  const infoRegistrazione = (() => {
    const r = registratore.current;
    if (!r || !registrando) return '';
    const sec = Math.floor(r.secondi);
    const kb = Math.round(r.byteInviati / 1024);
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} · ${kb < 1024 ? `${kb} KB` : `${(kb / 1024).toFixed(1)} MB`}`;
  })();

  const esci = async () => {
    salva(true);
    if (registratore.current?.attivo) await fermaRegistrazione();
    esciSchermoIntero();
    vai(doc?.cartella_id ? `/cartella/${doc.cartella_id}` : '/');
  };

  // --- Comandi che spariscono da soli ---------------------------------------

  const timerComandi = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mostraComandi = useCallback(() => {
    setComandi(true);
    clearTimeout(timerComandi.current);
    timerComandi.current = setTimeout(() => setComandi(false), 5000);
  }, []);
  const tieniComandi = () => comandi && mostraComandi();

  // Col mouse (PC, portatile): avvicinarsi al bordo in alto o in basso mostra i comandi.
  useEffect(() => {
    const muovi = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.buttons === 0 && (e.clientY < 70 || e.clientY > window.innerHeight - 70)) mostraComandi();
    };
    window.addEventListener('pointermove', muovi);
    return () => window.removeEventListener('pointermove', muovi);
  }, [mostraComandi]);

  /**
   * Le prime volte, un suggerimento su come uscire: i comandi sono nascosti
   * di proposito, ma chi non sa che ci sono non trova la porta.
   */
  const [suggerimento, setSuggerimento] = useState(false);
  useEffect(() => {
    if (!pdf) return;
    let volte = 0;
    try {
      volte = Number(localStorage.getItem('aqf.suggerimento-v2') ?? 0);
      if (volte >= 3) return;
      localStorage.setItem('aqf.suggerimento-v2', String(volte + 1));
    } catch {
      /* senza memoria lo si mostra comunque */
    }
    setSuggerimento(true);
    const t = setTimeout(() => setSuggerimento(false), 7000);
    return () => clearTimeout(t);
  }, [pdf]);

  // --- Puntatori -------------------------------------------------------------

  /**
   * Ultimo *contatto* della penna con il vetro (non il sorvolo).
   *
   * Prima contava anche la punta che sorvola: con la Pencil in mano vicino allo
   * schermo ogni scorrimento del dito veniva preso per il palmo e ignorato, e
   * le slide sembravano non voler andare avanti.
   */
  const ultimaPenna = useRef(0);
  const pennaInTratto = useRef(false);
  const attivo = useRef<number | null>(null);
  /** Il segno in corso, sempre aggiornato: fra due eventi React non ha ancora ridisegnato. */
  const tratto = useRef<Costruzione | null>(null);
  const tocchi = useRef(new Map<number, { x: number; y: number }>());
  const pizzico = useRef<{ distanza: number; centro: { x: number; y: number }; vista: Vista; avviato?: boolean; prudente?: boolean } | null>(null);
  const trascina = useRef<{ id: number; x0: number; y0: number; t0: number; vista: Vista; mosso: boolean; prudente?: boolean } | null>(null);
  /** Ultimo sorvolo della Pencil sulla superficie (punta vicina, senza contatto). */
  const ultimoSorvolo = useRef(0);
  /** Com'era la vista quando le dita hanno iniziato l'ultimo gesto. */
  const gestoDita = useRef<{ t: number; vista: Vista } | null>(null);
  const ultimoTap = useRef(0);

  const coordinate = (e: { clientX: number; clientY: number; pressure?: number; pointerType?: string }): Punto => {
    const r = foglio.current!.getBoundingClientRect();
    const pressione = e.pointerType === 'pen' && e.pressure ? e.pressure : 0.5;
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, pressione];
  };

  /** Il raggio della gomma in unità del viewBox, costante a schermo a qualunque ingrandimento. */
  const raggioSchermo = (px: number): number => {
    const r = foglio.current!.getBoundingClientRect();
    return (px / r.width) * LARGHEZZA;
  };

  const cancellaVicino = (p: PuntoSegno) => {
    const segni = ultimeAnnotazioni.current[chiave] ?? [];
    const raggio = raggioSchermo(14);
    const restano = segni.filter((t) => !tocca(t, p[0] * LARGHEZZA, p[1] * altezzaVB, raggio, altezzaVB));
    if (restano.length !== segni.length) {
      ultimeAnnotazioni.current = { ...ultimeAnnotazioni.current, [chiave]: restano };
      cambiaSegni(chiave, restano);
    }
  };

  /**
   * La gomma fine lungo il gesto (da drAwQ). Gli eventi arrivano a salti: fra
   * l'ultima posizione e questa si passa a piccoli passi, o resterebbero dei
   * ponti nel tratto. I segni si leggono dal riferimento: fra due eventi
   * ravvicinati React non ha ancora ridisegnato.
   */
  const ultimaGomma = useRef<PuntoSegno | null>(null);
  const cancellaFine = (p: PuntoSegno) => {
    const raggio = raggioSchermo(GOMMA_FINE_PX);
    const da = ultimaGomma.current ?? p;
    ultimaGomma.current = p;
    const [x0, y0, x1, y1] = [da[0] * LARGHEZZA, da[1] * altezzaVB, p[0] * LARGHEZZA, p[1] * altezzaVB];
    const passi = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (raggio / 2)));
    let segni = ultimeAnnotazioni.current[chiave] ?? [];
    let cambiati = false;
    for (let k = 1; k <= passi; k++) {
      const qx = x0 + ((x1 - x0) * k) / passi;
      const qy = y0 + ((y1 - y0) * k) / passi;
      const dopo: Tratto[] = [];
      for (const t of segni) {
        const r = cancellaPezzo(t, qx, qy, raggio, altezzaVB);
        if (r === null) dopo.push(t);
        else {
          cambiati = true;
          dopo.push(...r);
        }
      }
      segni = dopo;
    }
    if (!cambiati) return;
    ultimeAnnotazioni.current = { ...ultimeAnnotazioni.current, [chiave]: segni };
    cambiaSegni(chiave, segni);
  };

  /** Un segno nuovo sulla pagina (o sul foglio della lavagna) corrente. */
  const aggiungi = (t: Omit<Tratto, 'id'>) => {
    if (!mostraSegni) setMostraSegni(true);
    const nuovi = [...(ultimeAnnotazioni.current[chiave] ?? []), { ...t, id: nuovoId() }];
    ultimeAnnotazioni.current = { ...ultimeAnnotazioni.current, [chiave]: nuovi };
    cambiaSegni(chiave, nuovi);
  };

  /**
   * La figura è decisa: si legge il valore (angoli, inclinazioni) e, se lo
   * strumento lascia il segno, si salva la spezzata campionata.
   */
  const concludi = (vertici: PuntoSegno[]) => {
    const due = vertici.map((q) => [q[0], q[1]] as [number, number]);
    const l = letturaFigura(strumento, due, piano);
    const effimero = SCHEDA_STRUMENTI[strumento].effimero === true;
    setLettura(l ? { ...l, k: effimero ? { s: strumento, c: '#3d3d3a', w: 2, p: vertici } : null } : null);
    if (!effimero) {
      const campionati = strumento === 'polilinea' ? due : campionaFigura(strumento, due, piano);
      if (campionati && campionati.length > 1) aggiungi({ s: strumento as Tratto['s'], c: colore, w: spessore, p: campionati });
    }
    setInCorso(null);
    setCursore(null);
  };

  /**
   * Un tratto di penna interrotto da Safari, in attesa di sapere se riprende
   * (da drAwQ). Sui tratti lunghi Safari a volte annulla il puntatore e subito
   * dopo ne apre uno nuovo senza che la punta si sia alzata: il tratto
   * interrotto aspetta 150 ms, e se la penna riappoggia entro 12 px si ricuce.
   */
  const sospeso = useRef<{ punti: [number, number, number][]; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const ultimoSchermo = useRef<{ x: number; y: number } | null>(null);
  const salvaTratto = (punti: [number, number, number][], k: Costruzione) => {
    if (punti.length > 1) aggiungi({ s: k.s as Tratto['s'], c: k.c, w: k.w, p: semplifica(punti, 0.0003 / vista.scala) });
  };
  const chiudiSospeso = () => {
    const sp = sospeso.current;
    if (!sp) return;
    clearTimeout(sp.timer);
    sospeso.current = null;
    if (tratto.current) salvaTratto(sp.punti, tratto.current);
    tratto.current = null;
    setInCorso(null);
  };

  /**
   * Tre tocchi rapidi della punta nello stesso punto: ingrandisce lì, e da
   * ingranditi torna alla pagina intera (da drAwQ). I tocchi precedenti sono
   * già passati dallo strumento, quindi al terzo si rimette tutto com'era.
   */
  const toccoPenna = useRef<{ t: number; x: number; y: number; mosso: boolean; segni: Tratto[] } | null>(null);
  const tocchiPrecedenti = useRef<{ t: number; x: number; y: number; segni: Tratto[] }[]>([]);
  const triploTocco = (e: EventoPuntatore<HTMLDivElement>): boolean => {
    const tocco = toccoPenna.current;
    toccoPenna.current = null;
    if (!tocco || tocco.mosso || e.pointerType !== 'pen' || Date.now() - tocco.t > 300) {
      tocchiPrecedenti.current = [];
      return false;
    }
    const serie = tocchiPrecedenti.current;
    const ultimo = serie[serie.length - 1];
    const questo = { t: Date.now(), x: e.clientX, y: e.clientY, segni: tocco.segni };
    if (!ultimo || Date.now() - ultimo.t > 400 || Math.hypot(e.clientX - ultimo.x, e.clientY - ultimo.y) > 40) {
      tocchiPrecedenti.current = [questo];
      return false;
    }
    serie.push(questo);
    if (serie.length < 3) return false;
    const primo = serie[0]!;
    tocchiPrecedenti.current = [];
    attivo.current = null;
    tratto.current = null;
    if ((ultimeAnnotazioni.current[chiave] ?? NESSUN_SEGNO) !== primo.segni) {
      ultimeAnnotazioni.current = { ...ultimeAnnotazioni.current, [chiave]: primo.segni };
      cambiaSegni(chiave, primo.segni);
    }
    setInCorso(null);
    setCursore(null);
    setLettura(null);
    if (vista.scala > 1.05) setVista({ scala: 1, x: 0, y: 0 });
    else {
      // Ingrandisce 2,5× tenendo fermo il punto sotto la punta.
      const scala = 2.5;
      const cx = e.clientX - schermo.w / 2;
      const cy = e.clientY - schermo.h / 2;
      setVista((v) => ({ scala, x: cx - (cx - v.x) * (scala / v.scala), y: cy - (cy - v.y) * (scala / v.scala) }));
    }
    return true;
  };

  const iniziaDisegno = (e: EventoPuntatore<HTMLDivElement>) => {
    if (!foglio.current) return;
    e.preventDefault();
    if (e.pointerType === 'pen') {
      toccoPenna.current = { t: Date.now(), x: e.clientX, y: e.clientY, mosso: false, segni: ultimeAnnotazioni.current[chiave] ?? NESSUN_SEGNO };
    }
    attivo.current = e.pointerId;
    pennaInTratto.current = e.pointerType === 'pen';
    clearTimeout(pressione.current?.timer);
    pressione.current = null;
    if (e.pointerType === 'pen') {
      const id = e.pointerId;
      pressione.current = {
        x: e.clientX,
        y: e.clientY,
        timer: setTimeout(() => {
          if (attivo.current !== id) return;
          // La punta è rimasta ferma: non è un segno, è la richiesta degli strumenti.
          tratto.current = null;
          attivo.current = null;
          pennaInTratto.current = false;
          setInCorso(null);
          setCursore(null);
          pressione.current = null;
          penna.mostra();
        }, PRESSIONE_LUNGA_MS),
      };
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* il tratto funziona anche senza cattura */
    }
    const p = coordinate(e);
    const gesto = SCHEDA_STRUMENTI[strumento].gesto;
    if (strumento === 'gomma') return cancellaVicino(p);
    if (strumento === 'gommaFine') {
      ultimaGomma.current = null;
      return cancellaFine(p);
    }
    if (strumento === 'laser') {
      diretta.laser([p[0], p[1]]);
      return setLaser((l) => [...l, { x: p[0], y: p[1], t: performance.now() }]);
    }
    if (strumento === 'nota') {
      attivo.current = null;
      setLettura(null);
      setNotaAperta([p[0], p[1]]);
      return;
    }
    if (gesto === 'tocchi') {
      // Un vertice per tocco; la spezzata si chiude tornando sull'ultimo vertice.
      const fissati = inCorso?.s === strumento ? inCorso.p : [];
      const ultimo = fissati[fissati.length - 1];
      if (strumento === 'polilinea' && fissati.length >= 2 && ultimo) {
        const r = foglio.current.getBoundingClientRect();
        if (Math.hypot((ultimo[0] - p[0]) * r.width, (ultimo[1] - p[1]) * r.height) < CHIUSURA_PX) return concludi(fissati);
      }
      const vertici = [...fissati, [p[0], p[1]] as PuntoSegno];
      setLettura(null);
      setCursore([p[0], p[1]]);
      const servono = SCHEDA_STRUMENTI[strumento].tocchi ?? 0;
      if (servono && vertici.length >= servono) return concludi(vertici);
      setInCorso({ s: strumento, c: colore, w: spessore, p: vertici });
      return;
    }
    setLettura(null);
    if (gesto === 'trascina') {
      tratto.current = { s: strumento, c: colore, w: spessore, p: [[p[0], p[1]]] };
      setInCorso(tratto.current);
      setCursore([p[0], p[1]]);
      return;
    }
    // A mano libera. Un tratto interrotto da Safari, se la penna riappoggia lì, si ricuce.
    const ripreso = sospeso.current;
    if (ripreso && e.pointerType === 'pen' && Math.hypot(e.clientX - ripreso.x, e.clientY - ripreso.y) < 12 && tratto.current) {
      clearTimeout(ripreso.timer);
      sospeso.current = null;
      tratto.current = { ...tratto.current, p: [...ripreso.punti, p] };
      ultimoSchermo.current = { x: e.clientX, y: e.clientY };
      setInCorso(tratto.current);
      return;
    }
    chiudiSospeso();
    tratto.current = { s: strumento, c: colore, w: spessore, p: [p] };
    ultimoSchermo.current = { x: e.clientX, y: e.clientY };
    setInCorso(tratto.current);
  };

  const giu = (e: EventoPuntatore<HTMLDivElement>) => {
    if (e.pointerType === 'pen') {
      ultimaPenna.current = Date.now();
      // Il palmo è arrivato un attimo prima della punta e ha spostato il foglio: si rimette dov'era.
      const g = gestoDita.current;
      // Solo se quelle dita sono ancora appoggiate: un pizzico voluto, finito, resta.
      if (g && tocchi.current.size > 0 && Date.now() - g.t < 1500 && g.vista !== vista) setVista(g.vista);
      gestoDita.current = null;
      pizzico.current = null;
      trascina.current = null;
      tocchi.current.clear();
      return iniziaDisegno(e);
    }
    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return;
      return iniziaDisegno(e);
    }
    const misura = `${Math.round(e.width || 0)}×${Math.round(e.height || 0)}`;
    // Dito. Mentre la penna scrive, o l'ha appena alzata, è il palmo: non conta.
    if (pennaInTratto.current || Date.now() - ultimaPenna.current < PALMO_MS) {
      return diag(`dito ${misura} ignorato: penna appena usata`);
    }
    const inMano = Date.now() - Math.max(ultimaPenna.current, ultimoSorvolo.current) < PENNA_IN_MANO_MS;
    // Con la Pencil in mano, un contatto molto largo è il palmo.
    if (inMano && Math.max(e.width || 0, e.height || 0) > CONTATTO_PALMO_PX) return diag(`dito ${misura} ignorato: palmo`);
    tocchi.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    diag(`dito ${misura} accettato (${tocchi.current.size} sul vetro${inMano ? ', Pencil in mano' : ''})`);
    if (!gestoDita.current || Date.now() - gestoDita.current.t > 1000) gestoDita.current = { t: Date.now(), vista };
    if (tocchi.current.size === 2) {
      // Il secondo dito trasforma tutto in un pizzico: il tratto del primo si annulla.
      if (attivo.current !== null) {
        attivo.current = null;
        tratto.current = null;
        setInCorso(null);
        setCursore(null);
      }
      trascina.current = null;
      const [a, b] = [...tocchi.current.values()];
      pizzico.current = {
        prudente: inMano,
        distanza: Math.hypot(a!.x - b!.x, a!.y - b!.y),
        centro: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 },
        vista,
      };
      return;
    }
    if (tocchi.current.size > 2) return;
    const pennaPosata = Date.now() - ultimaPenna.current > 10_000;
    if (imp.ditoDisegna && pennaPosata) return iniziaDisegno(e);
    trascina.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: Date.now(), vista, mosso: false, prudente: inMano };
  };

  const fotogramma = useRef(0);
  const [diagnostica] = useState(diagnosticaAttiva);
  const [righeDiag, setRigheDiag] = useState<string[]>([]);
  const diag = (m: string) => {
    if (diagnostica) setRigheDiag((r) => [...r.slice(-5), `${new Date().toLocaleTimeString('it-IT')} ${m}`]);
  };
  const pressione = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);

  /**
   * Su iPad «touch-action: none» non basta: Safari a metà tratto può ancora
   * decidere che la punta sta scorrendo la pagina o selezionando, e annulla il
   * tratto (pointercancel). Il segno si fermava o non partiva. Bloccare gli
   * eventi touch nativi sulla superficie glielo impedisce; gli eventi pointer,
   * che sono quelli che usiamo, continuano ad arrivare.
   */
  const superficie = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = superficie.current;
    if (!el) return;
    const blocca = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };
    const opzioni = { passive: false } as const;
    for (const tipo of ['touchstart', 'touchmove', 'touchend', 'selectstart', 'gesturestart', 'gesturechange', 'dblclick']) {
      el.addEventListener(tipo, blocca, opzioni);
    }
    return () => {
      for (const tipo of ['touchstart', 'touchmove', 'touchend', 'selectstart', 'gesturestart', 'gesturechange', 'dblclick']) {
        el.removeEventListener(tipo, blocca);
      }
    };
  }, [pdf]);

  const muovi = (e: EventoPuntatore<HTMLDivElement>) => {
    if (e.pointerType === 'pen') {
      if (e.buttons !== 0) ultimaPenna.current = Date.now();
      else ultimoSorvolo.current = Date.now();
      const tp = toccoPenna.current;
      if (tp && Math.hypot(e.clientX - tp.x, e.clientY - tp.y) > 8) tp.mosso = true;
    }
    // Strumenti a tocchi: fra un vertice e l'altro l'anteprima segue la punta (anche in sorvolo) o il mouse.
    if (e.pointerType !== 'touch' && SCHEDA_STRUMENTI[strumento].gesto === 'tocchi' && inCorso?.s === strumento && foglio.current) {
      const q = coordinate(e);
      setCursore([q[0], q[1]]);
      return;
    }
    if (e.pointerType === 'touch' && tocchi.current.has(e.pointerId)) {
      tocchi.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const z = pizzico.current;
      if (z && tocchi.current.size === 2) {
        const [a, b] = [...tocchi.current.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        const c = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
        // Due dita appoggiate senza allargarle (il pollice, il palmo) non ingrandiscono.
        if (!z.avviato && Math.abs(d / z.distanza - 1) < (z.prudente ? SOGLIA_PIZZICO_PENNA : SOGLIA_PIZZICO)) return;
        if (!z.avviato) diag('pizzico avviato');
        z.avviato = true;
        const scala = Math.min(6, Math.max(1, (z.vista.scala * d) / z.distanza));
        const k = scala / z.vista.scala;
        // Il punto sotto le dita resta sotto le dita.
        const ox = z.centro.x - schermo.w / 2;
        const oy = z.centro.y - schermo.h / 2;
        setVista(
          scala <= 1.01
            ? { scala: 1, x: 0, y: 0 }
            : { scala, x: ox - (ox - z.vista.x) * k + (c.x - z.centro.x), y: oy - (oy - z.vista.y) * k + (c.y - z.centro.y) },
        );
        return;
      }
      const t = trascina.current;
      if (t && t.id === e.pointerId) {
        const dx = e.clientX - t.x0;
        const dy = e.clientY - t.y0;
        if (Math.hypot(dx, dy) > 10) t.mosso = true;
        if (t.vista.scala > 1 && !t.prudente) setVista({ ...t.vista, x: t.vista.x + dx, y: t.vista.y + dy });
        return;
      }
    }
    if (attivo.current !== e.pointerId) return;
    e.preventDefault();
    const lp = pressione.current;
    if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > PRESSIONE_LUNGA_PX) {
      clearTimeout(lp.timer);
      pressione.current = null;
    }
    const nativi = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : [];
    const nuovi = (nativi.length > 0 ? nativi : [e]).map((n) => coordinate(n as PointerEvent));
    if (strumento === 'gomma') return nuovi.forEach(cancellaVicino);
    if (strumento === 'gommaFine') return nuovi.forEach(cancellaFine);
    if (strumento === 'laser') {
      const t = performance.now();
      const ultimo = nuovi[nuovi.length - 1]!;
      diretta.laser([ultimo[0], ultimo[1]]);
      return setLaser((l) => [...l, ...nuovi.map((p) => ({ x: p[0], y: p[1], t }))]);
    }
    const tr = tratto.current;
    if (!tr) return;
    if (SCHEDA_STRUMENTI[tr.s].gesto === 'trascina') {
      // Le figure a due estremi: il primo fermo, il secondo sotto la punta.
      const q = nuovi[nuovi.length - 1]!;
      setCursore([q[0], q[1]]);
      return;
    }
    tratto.current = { ...tr, p: [...tr.p, ...nuovi] };
    ultimoSchermo.current = { x: e.clientX, y: e.clientY };
    // Un disegno per fotogramma, non uno per evento: la Pencil ne manda fino a 240 al secondo.
    if (!fotogramma.current) {
      fotogramma.current = requestAnimationFrame(() => {
        fotogramma.current = 0;
        if (tratto.current) setInCorso(tratto.current);
      });
    }
  };

  const su = (e: EventoPuntatore<HTMLDivElement>) => {
    if (e.type === 'pointerup' && e.pointerType === 'pen' && triploTocco(e)) return;
    if (e.pointerType === 'touch') {
      const t = trascina.current;
      tocchi.current.delete(e.pointerId);
      if (tocchi.current.size < 2 && pizzico.current) {
        pizzico.current = null;
        // Un ingrandimento appena accennato torna a pagina intera: invisibile,
        // bloccava lo scorrimento delle slide.
        setVista((v) => (v.scala < SCATTO_SCALA ? { scala: 1, x: 0, y: 0 } : v));
      }
      if (t && t.id === e.pointerId) {
        trascina.current = null;
        if (e.type !== 'pointerup') return;
        const dx = e.clientX - t.x0;
        const dy = e.clientY - t.y0;
        const dt = Date.now() - t.t0;
        if (t.prudente) {
          // Pencil in mano: uno scorrimento sfoglia, tocchi e appoggi lenti no (il palmo non scorre veloce).
          const ok = Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 900;
          diag(`scorrimento dx=${Math.round(dx)} dy=${Math.round(dy)} ${dt}ms, Pencil in mano → ${ok ? 'pagina' : 'ignorato'}`);
          if (ok) naviga(dx < 0 ? 1 : -1);
          return;
        }
        if (t.mosso) diag(`scorrimento dx=${Math.round(dx)} dy=${Math.round(dy)} ${dt}ms`);
        if (t.vista.scala <= 1.01 && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2 && dt < 1000) {
          naviga(dx < 0 ? 1 : -1);
          return;
        }
        if (!t.mosso && dt < 350) {
          const adesso = Date.now();
          if (adesso - ultimoTap.current < 320 && vista.scala > 1.01) {
            setVista({ scala: 1, x: 0, y: 0 });
            ultimoTap.current = 0;
            return;
          }
          ultimoTap.current = adesso;
          // Tocco ai bordi: pagina precedente / successiva (anche ingranditi); al centro: i comandi.
          if (e.clientX < schermo.w * 0.2) naviga(-1);
          else if (e.clientX > schermo.w * 0.8) naviga(1);
          else if (comandi) setComandi(false);
          else mostraComandi();
        }
      }
      if (attivo.current !== e.pointerId) return;
    }
    clearTimeout(pressione.current?.timer);
    pressione.current = null;
    if (attivo.current !== e.pointerId) return;
    attivo.current = null;
    pennaInTratto.current = false;
    if (e.pointerType === 'pen') ultimaPenna.current = Date.now();
    const tr = tratto.current;
    // Gli strumenti a tocchi non finiscono quando si alza la punta, ma quando i vertici bastano.
    if (!tr) return;
    const gesto = SCHEDA_STRUMENTI[tr.s].gesto;
    if (gesto === 'trascina') {
      tratto.current = null;
      const fine = e.type === 'pointerup' ? coordinate(e) : cursore;
      if (fine) concludi([tr.p[0]!, [fine[0], fine[1]]]);
      setInCorso(null);
      setCursore(null);
      return;
    }
    const punti = tr.p as [number, number, number][];
    // Interrotto da Safari (non sollevato): si aspetta un attimo, può riprendere.
    if (e.type !== 'pointerup' && e.pointerType === 'pen' && punti.length > 0) {
      const dove = ultimoSchermo.current ?? { x: e.clientX, y: e.clientY };
      sospeso.current = { punti, x: dove.x, y: dove.y, timer: setTimeout(chiudiSospeso, 150) };
      return;
    }
    tratto.current = null;
    setInCorso(null);
    if (e.type === 'pointerup') punti.push(coordinate(e));
    salvaTratto(punti, tr);
  };

  const rotella = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      const scala = Math.min(6, Math.max(1, vista.scala * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
      setVista(scala < 1.05 ? { scala: 1, x: 0, y: 0 } : { ...vista, scala });
    }
  };

  // Il laser sfuma da solo.
  useEffect(() => {
    if (laser.length === 0) return;
    let raf = 0;
    const passo = () => {
      const limite = performance.now() - LASER_MS;
      setLaser((l) => (l.length && l[0]!.t < limite ? l.filter((p) => p.t >= limite) : l));
      raf = requestAnimationFrame(passo);
    };
    raf = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(raf);
  }, [laser.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- Disegno ---------------------------------------------------------------

  const segni = annotazioni[chiave] ?? NESSUN_SEGNO;
  const s = storia.current[chiave];

  /** I vertici fissati più quello sotto la punta: è quello che si vede (e che va allo specchio). */
  const anteprima: Costruzione | null = inCorso
    ? SCHEDA_STRUMENTI[inCorso.s].gesto === 'tratto' || !cursore
      ? inCorso
      : { ...inCorso, p: [...(SCHEDA_STRUMENTI[inCorso.s].gesto === 'trascina' ? inCorso.p.slice(0, 1) : inCorso.p), cursore] }
    : null;
  const vivo = anteprima && anteprima.p.length > 1 ? letturaFigura(anteprima.s, anteprima.p.map((q) => [q[0], q[1]] as [number, number]), piano) : null;
  const pastiglia = vivo ?? lettura;

  // Il segno ancora sotto la penna, allo specchio: la classe lo vede nascere.
  const firmaAnteprima = anteprima ? `${anteprima.s}|${anteprima.p.length}|${anteprima.p[anteprima.p.length - 1]!.join(',')}` : '';
  useEffect(() => {
    diretta.tratto(anteprima && !SCHEDA_STRUMENTI[anteprima.s].effimero ? anteprima : null);
  }, [firmaAnteprima]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Il laser della Pencil in sorvolo, dalla posizione sullo schermo a quella sulla pagina. */
  const laserSorvolo = (x: number | null, y: number | null) => {
    const r = foglio.current?.getBoundingClientRect();
    if (x === null || y === null || !r || r.width < 2) return diretta.laser(null);
    const u = (x - r.left) / r.width;
    const v = (y - r.top) / r.height;
    if (u < 0 || u > 1 || v < 0 || v > 1) return diretta.laser(null);
    diretta.laser([u, v]);
  };

  if (errore) {
    return (
      <div style={{ position: 'fixed', inset: 0, background: '#111', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, textAlign: 'center' }}>
        <p>{errore}</p>
        <button type="button" className="pulsante" onClick={() => vai('/')}>
          Torna alla libreria
        </button>
      </div>
    );
  }

  const totale = pdf?.numPages ?? 0;
  const barraVisibile = penna.vicina;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: '#111',
        overflow: 'hidden',
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
        overscrollBehavior: 'none',
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* La superficie che riceve penna, mouse e dita. */}
      <div
        ref={superficie}
        style={{ position: 'absolute', inset: 0, cursor: strumento === 'laser' ? 'none' : strumento === 'gomma' || strumento === 'gommaFine' ? 'cell' : 'crosshair' }}
        onPointerDown={giu}
        onPointerMove={muovi}
        onPointerUp={su}
        onPointerCancel={su}
        onWheel={rotella}
      >
        {pdf && box && (
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: box.w,
              height: box.h,
              transform: `translate(-50%, -50%) translate(${vista.x}px, ${vista.y}px) scale(${vista.scala})`,
              transformOrigin: 'center center',
              boxShadow: '0 0 40px rgba(0,0,0,.5)',
            }}
          >
            <div ref={foglio} style={{ position: 'absolute', inset: 0 }}>
              {lavagna ? (
                <div style={{ width: box.w, height: box.h, background: '#fff' }} aria-label={`Lavagna, foglio ${lavagna}`} />
              ) : (
                <PaginaPdf pdf={pdf} numero={pagina} larghezza={box.w} altezza={box.h} nitidezza={nitidezza} />
              )}
              <svg
                viewBox={`0 0 ${LARGHEZZA} ${altezzaVB}`}
                preserveAspectRatio="none"
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}
              >
                {(mostraSegni || lavagna) && <SegniSalvati segni={segni} altezza={altezzaVB} />}
                {lettura?.k && !anteprima && <g opacity={0.5}><FormaInCorso k={lettura.k} altezza={altezzaVB} /></g>}
                {anteprima && <FormaInCorso k={anteprima} altezza={altezzaVB} />}
                {laser.length > 0 && (
                  <g>
                    <polyline
                      points={laser.map((p) => `${p.x * LARGHEZZA},${p.y * altezzaVB}`).join(' ')}
                      fill="none"
                      stroke="#ff1744"
                      strokeOpacity={0.55}
                      strokeWidth={6}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ filter: 'drop-shadow(0 0 6px #ff1744)' }}
                    />
                    <circle
                      cx={laser[laser.length - 1]!.x * LARGHEZZA}
                      cy={laser[laser.length - 1]!.y * altezzaVB}
                      r={7}
                      fill="#ff1744"
                      style={{ filter: 'drop-shadow(0 0 8px #ff1744)' }}
                    />
                  </g>
                )}
              </svg>
            </div>
          </div>
        )}
        {!pdf && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#aaa', padding: 24, textAlign: 'center' }}>
            {`Carico ${doc?.titolo ?? 'il documento'}…`}
          </div>
        )}
      </div>

      {/* La Pencil che sorvola indica con un laser, senza segnare (e lo specchio lo mostra). */}
      <LaserSorvolo bersaglio={superficie} onPunto={laserSorvolo} />

      {/* Spezzata aperta: il paracadute per chiuderla, solo mentre serve. */}
      {strumento === 'polilinea' && inCorso?.s === 'polilinea' && inCorso.p.length >= 2 && (
        <button
          type="button"
          data-resta-aperta
          onClick={() => concludi(inCorso.p)}
          style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: 72, zIndex: 8, font: '700 12px var(--font)', letterSpacing: '.06em', padding: '10px 18px', borderRadius: 999, border: 'none', background: '#e3ab2f', color: '#1c1c1a', cursor: 'pointer', boxShadow: '0 8px 30px rgba(0,0,0,.4)' }}
        >
          CHIUDI LA SPEZZATA
        </button>
      )}

      {/* Il valore letto (angoli, inclinazioni): come la riga di stato di un CAD, sulla pagina non resta. */}
      {pastiglia && (
        <div
          role="status"
          style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', top: 'max(12px, env(safe-area-inset-top))', zIndex: 8, display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', borderRadius: 999, background: 'rgba(28,28,26,.82)', color: '#fff' }}
        >
          <span style={{ font: '400 11px var(--font)', letterSpacing: '.08em', opacity: 0.7 }}>{pastiglia.etichetta}</span>
          <span style={{ font: '700 17px ui-monospace, monospace' }}>{pastiglia.valore}</span>
          {!vivo && (
            <button type="button" data-resta-aperta onClick={() => setLettura(null)} aria-label="Chiudi la lettura" style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.65)', font: '400 18px/1 var(--font)', cursor: 'pointer', padding: 0 }}>
              ×
            </button>
          )}
        </div>
      )}

      {qrInAula && (
        <SchermoQr
          url={qrInAula.url}
          svg={qrInAula.qr}
          sottotitolo={qrInAula.annotazioni ? 'PDF con le annotazioni' : 'PDF senza annotazioni'}
          onChiudi={() => setQrInAula(null)}
          comandi={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button type="button" className="pulsante piccolo" onClick={() => void copia(qrInAula.url)}>
                📋 Copia
              </button>
              <button
                type="button"
                className="pulsante piccolo"
                onClick={() =>
                  void patch<Condivisione>(`/api/condivisioni/${qrInAula.id}`, { annotazioni: !qrInAula.annotazioni })
                    .then(setQrInAula)
                    .catch((err: Error) => avvisa(err.message))
                }
              >
                {qrInAula.annotazioni ? 'Togli le annotazioni' : 'Includi le annotazioni'}
              </button>
              <button type="button" className="pulsante piccolo primario" onClick={() => setQrInAula(null)}>
                Chiudi
              </button>
            </div>
          }
        />
      )}

      {notaAperta && (
        <ComponiNota
          colore={colore}
          onAnnulla={() => setNotaAperta(null)}
          onConferma={(testo) => {
            aggiungi({ s: 'nota', c: colore, w: spessore, p: [notaAperta], t: testo });
            setNotaAperta(null);
          }}
        />
      )}

      {/* Barra degli strumenti: compare avvicinando la penna (o il mouse) al bordo sinistro. */}
      <div
        ref={barra}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          zIndex: 6,
          display: 'flex',
          alignItems: 'center',
          paddingTop: 'env(safe-area-inset-top)',
          transform: barraVisibile ? 'none' : 'translateX(-100%)',
          opacity: barraVisibile ? 1 : 0,
          transition: 'transform .18s ease, opacity .18s ease',
          pointerEvents: barraVisibile ? 'auto' : 'none',
        }}
      >
        <Tavolozza
          strumento={strumento}
          colore={colore}
          spessore={spessore}
          preferiti={preferiti}
          onPreferiti={setPreferiti}
          pennaCapace={penna.capace}
          onStrumento={(nuovo) => {
            setStrumento(nuovo);
            // Cambiare strumento abbandona la figura a metà e chiude la lettura.
            setInCorso(null);
            setCursore(null);
            setLettura(null);
          }}
          onColore={(c) => {
            setColore(c);
            if (strumento === 'gomma' || strumento === 'gommaFine' || strumento === 'laser' || strumento === 'angolo') setStrumento('penna');
          }}
          onSpessore={setSpessore}
          onAnnulla={annulla}
          onRipeti={ripeti}
          onPulisci={() => segni.length > 0 && cambiaSegni(chiave, [])}
          lavagna={lavagna !== null}
          onLavagna={alternaLavagna}
          onEsci={() => void esci()}
          puoAnnullare={(s?.indietro.length ?? 0) > 0}
          puoRipetere={(s?.avanti.length ?? 0) > 0}
          haSegni={segni.length > 0}
          ditoDisegna={imp.ditoDisegna}
          onDito={(v) => void aggiornaImpostazioni({ ditoDisegna: v })}
        />
      </div>

      {/* La linguetta apre la barra a chi non ha una Pencil che sorvola. */}
      {/* La barra si apre col sorvolo della Pencil sul bordo sinistro (iPad che lo supportano)
          o tenendo la punta ferma sul vetro per mezzo secondo, su qualunque iPad. */}

      {/* L'uscita sempre a portata: due tocchi, perché un palmo appoggiato nell'angolo non chiuda la lezione. */}
      {!comandi && !barraVisibile && <UscitaRapida onEsci={() => void esci()} />}

      {/* Comandi: compaiono toccando il centro con un dito, spariscono da soli. */}
      <div
        data-resta-aperta
        onPointerDown={tieniComandi}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          zIndex: 7,
          padding: 'max(10px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) 10px max(12px, env(safe-area-inset-left))',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          background: 'linear-gradient(rgba(0,0,0,.75), rgba(0,0,0,0))',
          color: '#fff',
          transform: comandi ? 'none' : 'translateY(-100%)',
          opacity: comandi ? 1 : 0,
          transition: 'transform .2s ease, opacity .2s ease',
          pointerEvents: comandi ? 'auto' : 'none',
        }}
      >
        <BottoneComando onClick={() => void esci()} titolo="Esci dalla presentazione" largo>
          ✕ Esci
        </BottoneComando>
        <div style={{ flex: 1, minWidth: 0, fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {lavagna ? `Lavagna · ${doc?.titolo ?? ''}` : doc?.titolo}
        </div>
        {diretta.specchi > 0 && (
          <span title="Proiettori che seguono questa presentazione" style={{ fontSize: 14, fontWeight: 700, opacity: 0.9, whiteSpace: 'nowrap' }}>
            📽 {diretta.specchi}
          </span>
        )}
        {registrazioneSupportata() && (
          <BottoneComando
            onClick={() => void (registrando ? fermaRegistrazione() : avviaRegistrazione())}
            titolo={registrando ? 'Ferma la registrazione' : 'Registra la voce'}
            attivo={registrando}
            largo
          >
            {registrando ? `■ Stop · ${infoRegistrazione}` : '🎙️ Registra'}
          </BottoneComando>
        )}
        <BottoneComando
          onClick={() =>
            void condivisioneAttiva(id, true)
              .then((c) => setQrInAula(c))
              .catch((err: Error) => avvisa(err.message))
          }
          titolo="Mostra il link e il QR delle slide in PDF"
          largo
        >
          🔗 Condividi
        </BottoneComando>
        <BottoneComando onClick={alternaLavagna} titolo={lavagna ? 'Torna alla slide (L)' : 'Apri la lavagna (L)'} attivo={lavagna !== null} coloreAttivo="#e3ab2f" largo>
          {lavagna ? '↩︎ Slide' : '⬜ Lavagna'}
        </BottoneComando>
        <BottoneComando onClick={() => setMostraSegni((v) => !v)} titolo={mostraSegni ? 'Nascondi le annotazioni' : 'Mostra le annotazioni'} attivo={!mostraSegni}>
          {mostraSegni ? '👁' : '🚫'}
        </BottoneComando>
        {!imp.cronometro.attivo && (
          <BottoneComando onClick={() => void aggiornaImpostazioni({ cronometro: { attivo: true } })} titolo="Mostra il cronometro">
            ⏱
          </BottoneComando>
        )}
        {schermoIntero.supportato && (
          <BottoneComando onClick={schermoIntero.alterna} titolo={schermoIntero.attivo ? 'Esci dallo schermo intero' : 'Schermo intero'}>
            {schermoIntero.attivo ? '⤡' : '⤢'}
          </BottoneComando>
        )}
      </div>

      <div
        data-resta-aperta
        onPointerDown={tieniComandi}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 7,
          padding: '10px max(80px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left))',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          background: 'linear-gradient(rgba(0,0,0,0), rgba(0,0,0,.75))',
          color: '#fff',
          transform: comandi ? 'none' : 'translateY(100%)',
          opacity: comandi ? 1 : 0,
          transition: 'transform .2s ease, opacity .2s ease',
          pointerEvents: comandi ? 'auto' : 'none',
        }}
      >
        <BottoneComando onClick={() => naviga(-1)} titolo="Indietro" disabilitato={lavagna ? lavagna <= 1 : pagina <= 1}>
          ‹
        </BottoneComando>
        {lavagna ? (
          <span style={{ flex: 1, textAlign: 'center', fontWeight: 650 }}>
            Lavagna · foglio {lavagna} di {fogliLavagna}
            {lavagna === fogliLavagna && (annotazioni[-lavagna]?.length ?? 0) > 0 ? ' — avanti per un foglio nuovo' : ''}
          </span>
        ) : (
          <>
            <input
              type="range"
              min={1}
              max={Math.max(1, totale)}
              value={pagina}
              onChange={(e) => vaiA(Number(e.target.value))}
              aria-label="Vai alla pagina"
              style={{ flex: 1, accentColor: '#e3ab2f', minWidth: 0 }}
            />
            <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 650, whiteSpace: 'nowrap' }}>
              {pagina} / {totale}
            </span>
          </>
        )}
        <BottoneComando
          onClick={() => naviga(1)}
          titolo="Avanti"
          disabilitato={lavagna ? lavagna >= fogliLavagna && (annotazioni[-lavagna]?.length ?? 0) === 0 : pagina >= totale}
        >
          ›
        </BottoneComando>
      </div>

      {suggerimento && !comandi && (
        <div
          style={{
            pointerEvents: 'none',
            position: 'absolute',
            left: '50%',
            bottom: 'max(24px, env(safe-area-inset-bottom))',
            transform: 'translateX(-50%)',
            zIndex: 9,
            maxWidth: 'calc(100vw - 32px)',
            padding: '12px 18px',
            borderRadius: 14,
            background: 'rgba(28,28,26,.92)',
            color: '#fff',
            font: '500 15px/1.45 var(--font)',
            textAlign: 'center',
            boxShadow: '0 8px 30px rgba(0,0,0,.4)',
          }}
        >
          <strong>Slide:</strong> frecce ‹ › in basso a sinistra (con la Pencil o col dito), o scorri col dito. <strong>Per uscire:</strong> due tocchi sulla ✕ in alto a sinistra.
          <br />
          <strong>Strumenti di disegno:</strong> tieni la punta della Pencil ferma sul vetro per mezzo secondo.
        </div>
      )}
      {diagnostica && (
        <div
          style={{
            position: 'absolute',
            right: 8,
            top: 56,
            zIndex: 9,
            pointerEvents: 'none',
            background: 'rgba(0,0,0,.75)',
            color: '#9f9',
            font: '12px/1.4 ui-monospace, monospace',
            padding: '6px 8px',
            borderRadius: 8,
            maxWidth: 420,
          }}
        >
          <div>diagnostica · scala {vista.scala.toFixed(2)}</div>
          {righeDiag.map((r, i) => (
            <div key={i}>{r}</div>
          ))}
        </div>
      )}
      {/* Frecce sempre a portata, per la Pencil e per il dito: stanno fuori dal foglio,
          quindi le regole contro il palmo non le riguardano. In basso a sinistra,
          lontano dal palmo di chi scrive con la destra. */}
      {!comandi && !barraVisibile && (
        <div data-resta-aperta style={{ position: 'absolute', left: 'max(10px, env(safe-area-inset-left))', bottom: 'max(10px, env(safe-area-inset-bottom))', zIndex: 8, display: 'flex', gap: 8 }}>
          {([-1, 1] as const).map((passo) => (
            <button
              key={passo}
              type="button"
              onClick={() => naviga(passo)}
              aria-label={passo < 0 ? 'Slide precedente' : 'Slide successiva'}
              title={passo < 0 ? 'Indietro' : 'Avanti'}
              style={{
                width: 52,
                height: 52,
                borderRadius: 14,
                border: 'none',
                background: 'rgba(28,28,26,.42)',
                color: '#fff',
                font: '700 26px/1 var(--font)',
                cursor: 'pointer',
                padding: 0,
                touchAction: 'manipulation',
              }}
            >
              {passo < 0 ? '‹' : '›'}
            </button>
          ))}
        </div>
      )}
      {vista.scala > 1.01 && (
        <button
          type="button"
          data-resta-aperta
          onClick={() => setVista({ scala: 1, x: 0, y: 0 })}
          title="Torna a pagina intera"
          style={{
            position: 'absolute',
            left: '50%',
            transform: 'translateX(-50%)',
            bottom: 'max(12px, env(safe-area-inset-bottom))',
            zIndex: 8,
            border: 'none',
            borderRadius: 999,
            padding: '8px 14px',
            background: 'rgba(28,28,26,.85)',
            color: '#fff',
            font: '700 14px var(--font)',
            cursor: 'pointer',
          }}
        >
          {Math.round(vista.scala * 100)}% · pagina intera
        </button>
      )}
      {imp.cronometro.attivo && (
        <Cronometro
          inizio={inizioLezione}
          minuti={imp.cronometro.minuti}
          sempreVisibile={imp.cronometro.sempreVisibile}
          onAzzera={azzeraLezione}
          onMinuti={(m) => void aggiornaImpostazioni({ cronometro: { minuti: m } })}
          onSempreVisibile={(v) => void aggiornaImpostazioni({ cronometro: { sempreVisibile: v } })}
          onNascondi={() => void aggiornaImpostazioni({ cronometro: { attivo: false } })}
        />
      )}

      {/* Di proposito nessuna spia di registrazione, a meno che non la si chieda nelle impostazioni. */}
      {registrando && imp.registrazione.indicatore && (
        <span
          aria-label="Registrazione in corso"
          style={{
            position: 'absolute',
            top: 'max(10px, env(safe-area-inset-top))',
            right: 'max(10px, env(safe-area-inset-right))',
            width: 8,
            height: 8,
            borderRadius: 99,
            background: '#e53935',
            opacity: 0.6,
            zIndex: 5,
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );
}

/** La nota: un testo da tastiera, ancorato al punto toccato (da drAwQ). */
function ComponiNota({ colore, onConferma, onAnnulla }: { colore: string; onConferma: (testo: string) => void; onAnnulla: () => void }) {
  const [testo, setTesto] = useState('');
  return (
    <div
      data-resta-aperta
      style={{ position: 'absolute', inset: 0, zIndex: 30, background: 'rgba(28,28,26,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
      onPointerDown={(e) => e.target === e.currentTarget && onAnnulla()}
    >
      <div className="scheda" style={{ padding: 16, width: 360, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <strong style={{ color: colore }}>Nota sulla pagina</strong>
        <textarea
          autoFocus
          rows={3}
          maxLength={300}
          value={testo}
          placeholder="Che cosa scrivere in questo punto…"
          onChange={(e) => setTesto(e.currentTarget.value)}
          style={{ border: '1.5px solid var(--bordo)', borderRadius: 10, padding: 10, font: '400 16px/1.5 var(--font)', resize: 'vertical', background: 'var(--superficie)', color: 'var(--testo)' }}
        />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="pulsante piccolo" onClick={onAnnulla}>
            Annulla
          </button>
          <button type="button" className="pulsante piccolo primario" disabled={testo.trim().length === 0} onClick={() => onConferma(testo.trim())}>
            Aggiungi
          </button>
        </div>
      </div>
    </div>
  );
}

function UscitaRapida({ onEsci }: { onEsci: () => void }) {
  const [chiede, setChiede] = useState(false);
  useEffect(() => {
    if (!chiede) return;
    const t = setTimeout(() => setChiede(false), 3000);
    return () => clearTimeout(t);
  }, [chiede]);
  return (
    <button
      type="button"
      data-resta-aperta
      onClick={() => (chiede ? onEsci() : setChiede(true))}
      aria-label={chiede ? 'Tocca di nuovo per uscire' : 'Esci dalla presentazione'}
      title="Esci dalla presentazione"
      style={{
        position: 'absolute',
        top: 'max(8px, env(safe-area-inset-top))',
        left: 'max(8px, env(safe-area-inset-left))',
        zIndex: 8,
        height: 40,
        minWidth: 40,
        padding: chiede ? '0 14px' : 0,
        borderRadius: 999,
        border: 'none',
        background: chiede ? '#e53935' : 'rgba(28,28,26,.45)',
        color: '#fff',
        font: '700 15px var(--font)',
        cursor: 'pointer',
        transition: 'background .15s ease',
      }}
    >
      {chiede ? '✕ Tocca ancora per uscire' : '✕'}
    </button>
  );
}

function BottoneComando({
  onClick,
  titolo,
  children,
  attivo,
  coloreAttivo = '#e53935',
  largo,
  disabilitato,
}: {
  onClick: () => void;
  titolo: string;
  children: React.ReactNode;
  attivo?: boolean;
  coloreAttivo?: string;
  largo?: boolean;
  disabilitato?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={titolo}
      aria-label={titolo}
      disabled={disabilitato}
      style={{
        minWidth: 44,
        height: 44,
        padding: largo ? '0 14px' : 0,
        borderRadius: 12,
        border: 'none',
        background: attivo ? coloreAttivo : 'rgba(255,255,255,.14)',
        color: attivo && coloreAttivo !== '#e53935' ? '#1c1c1a' : '#fff',
        fontSize: largo ? 15 : 20,
        fontWeight: 700,
        cursor: disabilitato ? 'default' : 'pointer',
        opacity: disabilitato ? 0.35 : 1,
        whiteSpace: 'nowrap',
        flex: 'none',
      }}
    >
      {children}
    </button>
  );
}
