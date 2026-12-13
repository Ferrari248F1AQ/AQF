import { useEffect, useRef, useState } from 'react';

/**
 * Il laser della Apple Pencil in sorvolo (da drAwQ, componenti/Laser.tsx).
 *
 * La Pencil 2 e la Pro si sentono qualche millimetro prima che tocchino lo
 * schermo: Safari manda `pointermove` di tipo `pen` senza tasti premuti. Quel
 * sorvolo diventa un puntino rosso con una scia corta, per indicare una zona
 * senza segnarla. Appena la punta tocca il laser sparisce e si scrive come
 * sempre. Disegnato su un canvas a parte, fuori da React.
 *
 * Acceso di serie; si spegne dalla tavolozza e la scelta resta sul dispositivo.
 */
const CHIAVE = 'aqf.laser.sorvolo';
const EVENTO = 'aqf-laser';
const SCIA_MS = 380;
const SPARISCE_MS = 2500;

function leggiPreferenza(): boolean {
  try {
    return localStorage.getItem(CHIAVE) !== '0';
  } catch {
    return true;
  }
}

/** Acceso o spento, condiviso fra la tavolozza (che lo cambia) e la pagina (che lo disegna). */
export function useLaser(): [boolean, () => void] {
  const [attivo, setAttivo] = useState(leggiPreferenza);
  useEffect(() => {
    const aggiorna = (): void => setAttivo(leggiPreferenza());
    window.addEventListener(EVENTO, aggiorna);
    return () => window.removeEventListener(EVENTO, aggiorna);
  }, []);
  const alterna = (): void => {
    try {
      localStorage.setItem(CHIAVE, leggiPreferenza() ? '0' : '1');
    } catch {
      /* senza memoria locale resta acceso */
    }
    window.dispatchEvent(new Event(EVENTO));
  };
  return [attivo, alterna];
}

export function LaserSorvolo({
  bersaglio,
  onPunto,
}: {
  bersaglio: React.RefObject<HTMLElement | null>;
  /** Dove sta la punta (coordinate dello schermo), o null quando il laser si spegne: per lo specchio. */
  onPunto?: (x: number | null, y: number | null) => void;
}) {
  const onPuntoRif = useRef(onPunto);
  onPuntoRif.current = onPunto;
  const tela = useRef<HTMLCanvasElement>(null);
  const [attivo] = useLaser();

  useEffect(() => {
    const el = bersaglio.current;
    const canvas = tela.current;
    if (!el || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let punti: { x: number; y: number; t: number }[] = [];
    let ultimo = 0;
    let animazione = 0;

    const dimensiona = (): void => {
      const r = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    dimensiona();
    const osservatore = new ResizeObserver(dimensiona);
    osservatore.observe(canvas);

    const disegna = (): void => {
      animazione = 0;
      const ora = performance.now();
      const r = canvas.getBoundingClientRect();
      ctx.clearRect(0, 0, r.width, r.height);
      if (ora - ultimo > SPARISCE_MS) punti = [];
      const scia = punti.filter((p) => ora - p.t < SCIA_MS);
      const testa = punti[punti.length - 1];
      if (!testa) return;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < scia.length; i++) {
        const a = scia[i - 1]!;
        const b = scia[i]!;
        const vita = 1 - (ora - b.t) / SCIA_MS;
        ctx.strokeStyle = `rgba(255, 40, 40, ${0.55 * vita})`;
        ctx.lineWidth = 2 + 6 * vita;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.shadowColor = 'rgba(255, 30, 30, 0.9)';
      ctx.shadowBlur = 16;
      ctx.fillStyle = 'rgba(255, 45, 45, 0.95)';
      ctx.beginPath();
      ctx.arc(testa.x, testa.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255, 235, 235, 0.95)';
      ctx.beginPath();
      ctx.arc(testa.x, testa.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
      animazione = requestAnimationFrame(disegna);
    };
    const chiedi = (): void => {
      if (!animazione) animazione = requestAnimationFrame(disegna);
    };
    const spegni = (): void => {
      if (punti.length) onPuntoRif.current?.(null, null);
      punti = [];
      ultimo = 0;
      chiedi();
    };
    const muovi = (e: PointerEvent): void => {
      if (e.pointerType !== 'pen') return;
      if (e.buttons !== 0) return spegni();
      if (!attivo) return;
      const r = canvas.getBoundingClientRect();
      const t = performance.now();
      const nuovi = typeof e.getCoalescedEvents === 'function' && e.getCoalescedEvents().length > 0 ? e.getCoalescedEvents() : [e];
      for (const n of nuovi) punti.push({ x: n.clientX - r.left, y: n.clientY - r.top, t });
      if (punti.length > 64) punti = punti.slice(-64);
      onPuntoRif.current?.(e.clientX, e.clientY);
      ultimo = t;
      chiedi();
    };
    const fine = (e: PointerEvent): void => {
      if (e.pointerType === 'pen') spegni();
    };
    el.addEventListener('pointermove', muovi, { passive: true });
    el.addEventListener('pointerdown', fine, { passive: true });
    el.addEventListener('pointerleave', fine, { passive: true });
    el.addEventListener('pointercancel', fine, { passive: true });
    return () => {
      el.removeEventListener('pointermove', muovi);
      el.removeEventListener('pointerdown', fine);
      el.removeEventListener('pointerleave', fine);
      el.removeEventListener('pointercancel', fine);
      osservatore.disconnect();
      if (animazione) cancelAnimationFrame(animazione);
    };
  }, [bersaglio, attivo]);

  return <canvas ref={tela} aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 5 }} />;
}
