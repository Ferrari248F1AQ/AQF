import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { del, get, linkCorto, patch, post, type Condivisione } from '../api';
import { avvisa, conferma } from '../dialoghi';
import { useDiretta } from '../presentazione/diretta';

/**
 * La condivisione di un documento con gli studenti: un link pubblico e corto
 * al PDF, con il suo QR. Di serie il PDF pulito, senza annotazioni.
 */

export async function copia(testo: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(testo);
    avvisa('Link copiato.');
  } catch {
    avvisa(testo);
  }
}

/** La condivisione attiva di un documento, creandola se non c'è. */
export async function condivisioneAttiva(documentoId: string, crea: boolean): Promise<Condivisione | null> {
  const tutte = await get<Condivisione[]>(`/api/condivisioni?documento=${documentoId}`);
  const attiva = tutte.find((c) => c.attiva) ?? null;
  if (attiva || !crea) return attiva;
  return post<Condivisione>('/api/condivisioni', { documento_id: documentoId, annotazioni: false });
}

function Qr({ svg, lato }: { svg: string; lato: number }) {
  return (
    <div
      aria-label="Codice QR del link"
      style={{ width: lato, height: lato, background: '#fff', padding: 8, borderRadius: 12, flex: 'none' }}
      // L'SVG lo genera il server dalla libreria del QR: niente contenuto di terzi.
      dangerouslySetInnerHTML={{ __html: svg.replace('<svg ', '<svg width="100%" height="100%" ') }}
    />
  );
}

/** Le azioni su una condivisione, uguali nel pannello e nella pagina «Condivisioni». */
export function AzioniCondivisione({ c, onCambio }: { c: Condivisione; onCambio: (n: Condivisione | null) => void }) {
  const [inAula, setInAula] = useState(false);
  const fai = async (f: () => Promise<Condivisione | null>, ok?: string) => {
    try {
      onCambio(await f());
      if (ok) avvisa(ok);
    } catch (err) {
      avvisa((err as Error).message);
    }
  };
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {c.attiva && (
        <>
          <button type="button" className="pulsante piccolo primario" onClick={() => setInAula(true)}>
            📽 Mostra in aula
          </button>
          {inAula && <ProiettaQr c={c} onChiudi={() => setInAula(false)} />}
          <button type="button" className="pulsante piccolo" onClick={() => void copia(c.url)}>
            📋 Copia link
          </button>
          <a className="pulsante piccolo" href={c.url} target="_blank" rel="noreferrer">
            ↗︎ Apri
          </a>
        </>
      )}
      <button type="button" className="pulsante piccolo" onClick={() => void fai(() => patch<Condivisione>(`/api/condivisioni/${c.id}`, { annotazioni: !c.annotazioni }))}>
        {c.annotazioni ? '📄 Togli le annotazioni' : '🖍️ Includi le annotazioni'}
      </button>
      <button
        type="button"
        className="pulsante piccolo"
        onClick={async () => {
          if (await conferma('Rigenerare il link?', 'Viene creato un link nuovo; quello attuale smette di funzionare per tutti.', { conferma: 'Rigenera' }))
            await fai(() => post<Condivisione>(`/api/condivisioni/${c.id}/rigenera`), 'Link rigenerato.');
        }}
      >
        🔄 Rigenera
      </button>
      {c.attiva ? (
        <button
          type="button"
          className="pulsante piccolo pericolo"
          onClick={async () => {
            if (await conferma('Revocare il link?', 'Chi lo apre vedrà «link non più attivo».', { conferma: 'Revoca', pericolo: true }))
              await fai(() => patch<Condivisione>(`/api/condivisioni/${c.id}`, { attiva: false }), 'Link revocato.');
          }}
        >
          ⛔ Revoca
        </button>
      ) : (
        <>
          <button type="button" className="pulsante piccolo" onClick={() => void fai(() => patch<Condivisione>(`/api/condivisioni/${c.id}`, { attiva: true }), 'Link riattivato.')}>
            ▶︎ Riattiva
          </button>
          <button
            type="button"
            className="pulsante piccolo pericolo"
            onClick={async () => {
              if (await conferma('Eliminare la condivisione?', 'Sparisce dall’elenco; il link resta non valido.', { conferma: 'Elimina', pericolo: true }))
                await fai(async () => (await del(`/api/condivisioni/${c.id}`), null));
            }}
          >
            🗑️ Elimina
          </button>
        </>
      )}
    </div>
  );
}

/** Il riquadro di una condivisione: QR, link corto, stato e azioni. */
export function SchedaCondivisione({
  c,
  onCambio,
  conTitolo,
  grande,
}: {
  c: Condivisione;
  onCambio: (n: Condivisione | null) => void;
  conTitolo?: boolean;
  /** QR grande, leggibile anche da qualche passo: nella finestra di condivisione. */
  grande?: boolean;
}) {
  return (
    <div className="scheda riga" style={{ alignItems: 'center', gap: 16, opacity: c.attiva ? 1 : 0.65, flexDirection: grande ? 'column' : undefined }}>
      <Qr svg={c.qr} lato={grande ? 220 : 112} />
      <div className="principale" style={{ display: 'flex', flexDirection: 'column', gap: 6, ...(grande ? { flex: 'none', width: '100%', alignItems: 'center', textAlign: 'center' } : {}) }}>
        {conTitolo && <strong style={{ overflowWrap: 'anywhere' }}>{c.documento_titolo}</strong>}
        <div style={{ font: '700 18px ui-monospace, monospace', overflowWrap: 'anywhere', textDecoration: c.attiva ? undefined : 'line-through' }}>{linkCorto(c.url)}</div>
        <div className="nota">
          {c.attiva ? '🟢 Attivo' : '⛔ Revocato'} · {c.annotazioni ? 'con le annotazioni' : 'PDF pulito, senza annotazioni'} · aperto {c.aperture}{' '}
          {c.aperture === 1 ? 'volta' : 'volte'}
        </div>
        <AzioniCondivisione c={c} onCambio={onCambio} />
      </div>
    </div>
  );
}

/** La finestra «Condividi con gli studenti» di un documento, dalla libreria. */
export function FinestraCondivisione({ documentoId, titolo, onChiudi }: { documentoId: string; titolo: string; onChiudi: () => void }) {
  const [elenco, setElenco] = useState<Condivisione[] | null>(null);
  const ricarica = useCallback(async () => setElenco(await get<Condivisione[]>(`/api/condivisioni?documento=${documentoId}`)), [documentoId]);
  useEffect(() => {
    void ricarica().catch((e: Error) => avvisa(e.message));
  }, [ricarica]);
  const attiva = elenco?.find((c) => c.attiva);
  return (
    <div className="velo" onPointerDown={(e) => e.target === e.currentTarget && onChiudi()}>
      <div className="finestra scheda" role="dialog" aria-modal="true" style={{ maxWidth: 640 }}>
        <h2 style={{ margin: 0 }}>Condividi con gli studenti</h2>
        <p className="nota" style={{ margin: 0 }}>
          «{titolo}» come PDF, con un link pubblico: chi lo apre vede solo questo documento, senza accedere alla piattaforma.
        </p>
        {elenco === null ? (
          <p className="nota">Carico…</p>
        ) : attiva ? (
          <SchedaCondivisione c={attiva} grande onCambio={() => void ricarica()} />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
            <button
              type="button"
              className="pulsante primario"
              onClick={async () => {
                await post('/api/condivisioni', { documento_id: documentoId, annotazioni: false });
                await ricarica();
              }}
            >
              🔗 Crea il link
            </button>
            <span className="nota">Il PDF parte senza annotazioni; se vuoi le aggiungi dopo.</span>
          </div>
        )}
        {elenco && elenco.some((c) => !c.attiva) && (
          <p className="nota" style={{ margin: 0 }}>
            {elenco.filter((c) => !c.attiva).length} link revocati: li trovi nella pagina Condivisioni.
          </p>
        )}
        <div className="azioni">
          <button type="button" className="pulsante" onClick={onChiudi}>
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Il QR e il link corto a tutto schermo, da proiettare: si legge dall'ultima
 * fila. Lo stesso riquadro compare sullo specchio del proiettore.
 */
export function SchermoQr({ url, svg, sottotitolo, onChiudi, comandi }: { url: string; svg: string; sottotitolo?: string; onChiudi?: () => void; comandi?: React.ReactNode }) {
  return (
    <div
      data-resta-aperta
      onClick={(e) => e.target === e.currentTarget && onChiudi?.()}
      style={{ position: 'absolute', inset: 0, zIndex: 40, background: 'rgba(20,20,18,.92)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
    >
      <div style={{ background: '#fff', color: '#1c1c1a', borderRadius: 24, padding: 'clamp(16px, 3vw, 36px)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, maxWidth: '100%', maxHeight: '100%', boxShadow: '0 20px 80px rgba(0,0,0,.5)' }}>
        <div style={{ font: '700 clamp(16px, 2.2vw, 26px) var(--font)', textAlign: 'center' }}>Le slide di oggi, in PDF</div>
        <div style={{ width: 'min(60vh, 70vw)', height: 'min(60vh, 70vw)' }} dangerouslySetInnerHTML={{ __html: svg.replace('<svg ', '<svg width="100%" height="100%" ') }} />
        <div style={{ font: '800 clamp(20px, 3.4vw, 44px) ui-monospace, monospace', letterSpacing: '.02em', textAlign: 'center', overflowWrap: 'anywhere' }}>{linkCorto(url)}</div>
        {sottotitolo && <div style={{ font: '400 clamp(13px, 1.4vw, 17px) var(--font)', color: '#5d584e' }}>{sottotitolo}</div>}
        {comandi}
      </div>
    </div>
  );
}

/**
 * Link e QR a tutto schermo, dalla libreria o dalla pagina Condivisioni: si
 * vedono sull'iPad (e quindi col mirroring) e, se è aperto, sullo specchio del
 * proiettore, che mostra anche la prima pagina del documento.
 */
function ProiettaQr({ c, onChiudi }: { c: Condivisione; onChiudi: () => void }) {
  const diretta = useDiretta('presentatore', () => undefined);
  const stato = (qr: { url: string; svg: string } | null) =>
    diretta.invia({ tipo: 'stato', documento: c.documento_id, pagina: 1, lavagna: null, mostraSegni: false, riquadro: [0, 0, 1, 1], qr });
  useEffect(() => {
    if (diretta.collegato) stato({ url: c.url, svg: c.qr });
  }, [diretta.collegato, c.url, c.qr, c.documento_id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Il QR si toglie dallo specchio prima di chiudere: dopo, il collegamento non c'è più.
  const chiudi = () => {
    stato(null);
    window.setTimeout(onChiudi, 60);
  };
  useEffect(() => {
    const tasto = (e: KeyboardEvent) => e.key === 'Escape' && chiudi();
    window.addEventListener('keydown', tasto);
    return () => window.removeEventListener('keydown', tasto);
  });
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 100 }}>
      <SchermoQr
        url={c.url}
        svg={c.qr}
        sottotitolo={`${c.annotazioni ? 'PDF con le annotazioni' : 'PDF senza annotazioni'}${diretta.specchi > 0 ? ' · anche sul proiettore' : ''}`}
        onChiudi={chiudi}
        comandi={
          <button type="button" className="pulsante piccolo primario" onClick={chiudi}>
            Chiudi
          </button>
        }
      />
    </div>,
    document.body,
  );
}
