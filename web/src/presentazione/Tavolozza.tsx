import { useState, type ReactElement } from 'react';
import { useLaser } from './Laser';
import {
  COLORI,
  ETICHETTA_FAMIGLIA,
  FAMIGLIE_STRUMENTO,
  MAX_PREFERITI,
  SCHEDA_STRUMENTI,
  SPESSORI,
  STRUMENTI,
  type Strumento,
} from './strumenti';

type Icona = (p: { misura?: number }) => ReactElement;

function Base({ misura = 24, children }: { misura?: number; children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width={misura} height={misura} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

/** Le icone degli strumenti (le stesse di drAwQ, più freccia e laser). */
export const ICONE: Record<Strumento, Icona> = {
  penna: (p) => (
    <Base {...p}>
      <path d="M4 20l4-1 11-11-3-3L5 16l-1 4z" />
      <path d="M14 7l3 3" />
    </Base>
  ),
  evidenziatore: (p) => (
    <Base {...p}>
      <path d="M9 14l-3 3v3h3l3-3" />
      <path d="M9 14l7-9 4 4-9 7z" />
      <path d="M4 21h16" opacity=".5" />
    </Base>
  ),
  nota: (p) => (
    <Base {...p}>
      <path d="M5 4h14v10l-4 6H5z" />
      <path d="M8 9h8M8 13h5" />
    </Base>
  ),
  gomma: (p) => (
    <Base {...p}>
      <path d="M8 20h12" />
      <path d="M4 15l7-7 7 7-5 5H9z" />
    </Base>
  ),
  gommaFine: (p) => (
    <Base {...p}>
      <path d="M14 4l6 6-9 9H7l-3-3z" />
      <path d="M9 9l6 6" />
      <path d="M15 20h5" />
    </Base>
  ),
  laser: (p) => (
    <Base {...p}>
      <circle cx="12" cy="12" r="3" fill="currentColor" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2 2M16.4 16.4l2 2M5.6 18.4l2-2M16.4 7.6l2-2" />
    </Base>
  ),
  riga: (p) => (
    <Base {...p}>
      <path d="M5 19L19 5" />
      <circle cx="5" cy="19" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="19" cy="5" r="1.5" fill="currentColor" stroke="none" />
    </Base>
  ),
  freccia: (p) => (
    <Base {...p}>
      <path d="M5 19L19 5M11 5h8v8" />
    </Base>
  ),
  polilinea: (p) => (
    <Base {...p}>
      <path d="M4 17l5-8 4 5 7-8" />
      <circle cx="4" cy="17" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="9" cy="9" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="13" cy="14" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="20" cy="6" r="1.5" fill="currentColor" stroke="none" />
    </Base>
  ),
  retta: (p) => (
    <Base {...p}>
      <path d="M2 18L22 6" />
      <circle cx="8" cy="14.4" r="1.6" />
      <circle cx="16" cy="9.6" r="1.6" />
    </Base>
  ),
  rettangolo: (p) => (
    <Base {...p}>
      <rect x="3.5" y="6" width="17" height="12" rx="0.5" />
    </Base>
  ),
  cerchio: (p) => (
    <Base {...p}>
      <circle cx="12" cy="13" r="7" />
      <circle cx="12" cy="13" r="1.2" fill="currentColor" stroke="none" />
      <path d="M12 13 L18.2 9.5" strokeDasharray="2 2" strokeWidth="1.3" />
    </Base>
  ),
  arco: (p) => (
    <Base {...p}>
      <path d="M4 17a10 10 0 0 1 16 0" />
      <path d="M4 17h16" strokeDasharray="3 3" strokeWidth="1.2" />
      <circle cx="4" cy="17" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="20" cy="17" r="1.5" fill="currentColor" stroke="none" />
    </Base>
  ),
  ellisse: (p) => (
    <Base {...p}>
      <ellipse cx="12" cy="12" rx="9" ry="5.5" />
    </Base>
  ),
  angolo: (p) => (
    <Base {...p}>
      <path d="M5 19 H20 M5 19 L17 7" />
      <path d="M13 19 A8 8 0 0 0 10.6 13.4" strokeWidth="1.4" />
    </Base>
  ),
};

const IconaConsole: Icona = (p) => (
  <Base {...p}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1" />
  </Base>
);
const IconaSpillo: Icona = (p) => (
  <Base {...p}>
    <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6z" />
    <path d="M12 14v7" />
  </Base>
);

const lato = 42;

function Bottone({
  attivo,
  onClick,
  titolo,
  children,
  disabilitato,
}: {
  attivo?: boolean;
  onClick: () => void;
  titolo: string;
  children: ReactElement | string;
  disabilitato?: boolean;
}) {
  return (
    <button
      type="button"
      title={titolo}
      aria-label={titolo}
      aria-pressed={attivo}
      disabled={disabilitato}
      onClick={onClick}
      style={{
        width: lato,
        height: lato,
        flex: 'none',
        borderRadius: 10,
        border: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: disabilitato ? 'not-allowed' : 'pointer',
        background: attivo ? '#e3ab2f' : 'rgba(255,255,255,.1)',
        color: attivo ? '#1c1c1a' : '#fff',
        opacity: disabilitato ? 0.35 : 1,
        fontSize: 18,
        fontWeight: 700,
        padding: 0,
      }}
    >
      {children}
    </button>
  );
}

function Separatore() {
  return <span style={{ width: 34, height: 1, background: 'rgba(255,255,255,.2)', margin: '3px 0', flex: 'none' }} />;
}

/**
 * La colonna degli strumenti, sul bordo sinistro (come in drAwQ).
 *
 * In barra i preferiti, sempre nello stesso posto; la console li ha tutti,
 * raggruppati per famiglia e con scritto cosa fanno, e lo spillo porta in
 * barra quelli che si usano di più. Lo strumento in uso è sempre in barra.
 */
export function Tavolozza({
  strumento,
  colore,
  spessore,
  preferiti,
  onPreferiti,
  onStrumento,
  onColore,
  onSpessore,
  onAnnulla,
  onRipeti,
  onPulisci,
  puoAnnullare,
  puoRipetere,
  haSegni,
  ditoDisegna,
  onDito,
  lavagna,
  onLavagna,
  onEsci,
  pennaCapace,
}: {
  strumento: Strumento;
  colore: string;
  spessore: number;
  preferiti: Strumento[];
  onPreferiti: (s: Strumento[]) => void;
  onStrumento: (s: Strumento) => void;
  onColore: (c: string) => void;
  onSpessore: (w: number) => void;
  onAnnulla: () => void;
  onRipeti: () => void;
  onPulisci: () => void;
  puoAnnullare: boolean;
  puoRipetere: boolean;
  haSegni: boolean;
  ditoDisegna: boolean;
  onDito: (v: boolean) => void;
  lavagna: boolean;
  onLavagna: () => void;
  onEsci: () => void;
  /** Una Pencil che sorvola c'è davvero: si mostra l'interruttore del suo laser. */
  pennaCapace: boolean;
}) {
  const [aperta, setAperta] = useState(false);
  const [laserSorvolo, alternaLaser] = useLaser();
  const inBarra = preferiti.includes(strumento) ? preferiti : [...preferiti, strumento];

  return (
    <div style={{ position: 'relative', display: 'flex', maxHeight: '100%' }}>
      <div
        role="toolbar"
        aria-label="Strumenti di annotazione"
        style={{
          width: 66,
          maxHeight: '100%',
          background: 'rgba(28,28,26,.94)',
          borderRadius: '0 16px 16px 0',
          padding: '10px 0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4,
          overflowY: 'auto',
          boxShadow: '0 8px 30px rgba(0,0,0,.35)',
        }}
      >
        <button
          type="button"
          onClick={onEsci}
          title="Esci dalla presentazione"
          aria-label="Esci dalla presentazione"
          style={{ width: lato, height: 30, flex: 'none', borderRadius: 8, border: 'none', background: 'rgba(229,57,53,.9)', color: '#fff', cursor: 'pointer', font: '800 11px var(--font)', padding: 0 }}
        >
          ✕ ESCI
        </button>
        <button
          type="button"
          onClick={onLavagna}
          title={lavagna ? 'Torna alla slide' : 'Apri la lavagna bianca'}
          aria-label={lavagna ? 'Torna alla slide' : 'Apri la lavagna bianca'}
          aria-pressed={lavagna}
          style={{
            width: lato,
            minHeight: lato,
            flex: 'none',
            borderRadius: 10,
            border: lavagna ? 'none' : '2px solid rgba(255,255,255,.55)',
            background: lavagna ? '#e3ab2f' : '#fff',
            color: '#1c1c1a',
            cursor: 'pointer',
            font: '800 10px/1.1 var(--font)',
            padding: 2,
          }}
        >
          {lavagna ? '↩︎ SLIDE' : 'LAVA­GNA'}
        </button>
        <Separatore />
        {inBarra.map((s) => {
          const I = ICONE[s];
          const d = SCHEDA_STRUMENTI[s];
          return (
            <Bottone key={s} attivo={strumento === s} onClick={() => onStrumento(s)} titolo={`${d.nome} — ${d.aiuto}`}>
              <I misura={24} />
            </Bottone>
          );
        })}
        <Bottone attivo={aperta} onClick={() => setAperta((v) => !v)} titolo="Tutti gli strumenti">
          <IconaConsole misura={22} />
        </Bottone>
        <Separatore />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 24px)', gap: 6, flex: 'none' }}>
          {COLORI.map((c) => (
            <button
              key={c.hex}
              type="button"
              title={c.nome}
              aria-label={`Colore ${c.nome}`}
              aria-pressed={colore === c.hex}
              onClick={() => onColore(c.hex)}
              style={{
                width: 24,
                height: 24,
                padding: 0,
                borderRadius: 99,
                background: c.hex,
                cursor: 'pointer',
                border: colore === c.hex ? '3px solid #e3ab2f' : '2px solid rgba(255,255,255,.35)',
              }}
            />
          ))}
        </div>
        <Separatore />
        {SPESSORI.map((s) => (
          <button
            key={s.w}
            type="button"
            aria-label={`Spessore ${s.nome}`}
            title={`Spessore ${s.nome}`}
            aria-pressed={spessore === s.w}
            onClick={() => onSpessore(s.w)}
            style={{
              width: 40,
              height: 20,
              flex: 'none',
              borderRadius: 99,
              border: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              padding: 0,
              background: spessore === s.w ? 'rgba(255,255,255,.22)' : 'transparent',
            }}
          >
            <span style={{ width: 24, height: s.w * 1.2, minHeight: 2, borderRadius: 99, background: '#fff', display: 'block' }} />
          </button>
        ))}
        <Separatore />
        <Bottone onClick={onAnnulla} titolo="Annulla" disabilitato={!puoAnnullare}>
          ↶
        </Bottone>
        <Bottone onClick={onRipeti} titolo="Ripeti" disabilitato={!puoRipetere}>
          ↷
        </Bottone>
        <Bottone onClick={onPulisci} titolo="Cancella i segni di questa pagina" disabilitato={!haSegni}>
          🧹
        </Bottone>
        <Separatore />
        {pennaCapace && (
          <button
            type="button"
            onClick={alternaLaser}
            title={laserSorvolo ? 'Laser della Pencil acceso: la punta che sorvola indica senza segnare. Tocca per spegnerlo' : 'Laser della Pencil spento: tocca per accenderlo'}
            aria-label="Laser della Pencil in sorvolo"
            aria-pressed={laserSorvolo}
            style={{
              width: lato,
              height: lato,
              flex: 'none',
              borderRadius: 10,
              border: laserSorvolo ? '2px solid rgb(255, 70, 70)' : 'none',
              background: laserSorvolo ? 'rgba(255, 60, 60, .2)' : 'rgba(255,255,255,.1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              padding: 0,
            }}
          >
            <span
              style={{
                width: 12,
                height: 12,
                borderRadius: 99,
                background: laserSorvolo ? 'rgb(255, 50, 50)' : 'transparent',
                border: laserSorvolo ? 'none' : '1.5px solid #fff',
                boxShadow: laserSorvolo ? '0 0 8px rgb(255, 50, 50)' : 'none',
              }}
            />
          </button>
        )}
        <Bottone attivo={ditoDisegna} onClick={() => onDito(!ditoDisegna)} titolo={ditoDisegna ? 'Il dito disegna (tocca per sfogliare col dito)' : 'Il dito sfoglia (tocca per disegnare col dito)'}>
          ☝︎
        </Bottone>
      </div>

      {aperta && (
        <Console
          strumento={strumento}
          preferiti={preferiti}
          onScegli={(s) => {
            onStrumento(s);
            setAperta(false);
          }}
          onSpilla={(s) => onPreferiti(preferiti.includes(s) ? preferiti.filter((p) => p !== s) : [...preferiti, s].slice(0, MAX_PREFERITI))}
          onChiudi={() => setAperta(false)}
        />
      )}
    </div>
  );
}

/** La console: tutti gli strumenti, con scritto cosa fanno, e lo spillo per tenerli in barra. */
function Console({
  strumento,
  preferiti,
  onScegli,
  onSpilla,
  onChiudi,
}: {
  strumento: Strumento;
  preferiti: Strumento[];
  onScegli: (s: Strumento) => void;
  onSpilla: (s: Strumento) => void;
  onChiudi: () => void;
}) {
  return (
    <>
      <div data-resta-aperta onClick={onChiudi} style={{ position: 'fixed', inset: 0, zIndex: 20, background: 'rgba(28,28,26,.25)' }} />
      <div
        role="dialog"
        aria-label="Tutti gli strumenti"
        data-resta-aperta
        style={{
          position: 'absolute',
          zIndex: 21,
          left: 'calc(100% + 10px)',
          top: 0,
          maxHeight: '100%',
          width: 340,
          maxWidth: 'calc(100vw - 110px)',
          overflowY: 'auto',
          background: 'rgba(28,28,26,.97)',
          borderRadius: 14,
          boxShadow: '0 8px 30px rgba(0,0,0,.4)',
          padding: '14px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          color: '#fff',
        }}
      >
        {FAMIGLIE_STRUMENTO.map((f) => {
          const voci = STRUMENTI.filter((s) => SCHEDA_STRUMENTI[s].famiglia === f);
          const e = ETICHETTA_FAMIGLIA[f];
          return (
            <div key={f} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ padding: '0 6px 4px' }}>
                <div style={{ font: '700 11px var(--font)', letterSpacing: '.09em', color: '#f0c25c' }}>{e.titolo.toUpperCase()}</div>
                <div style={{ font: '400 12px/1.4 var(--font)', color: 'rgba(255,255,255,.45)' }}>{e.nota}</div>
              </div>
              {voci.map((s) => {
                const d = SCHEDA_STRUMENTI[s];
                const I = ICONE[s];
                const scelto = strumento === s;
                const spillato = preferiti.includes(s);
                return (
                  <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 4, borderRadius: 10, background: scelto ? 'rgba(227,171,47,.18)' : 'transparent' }}>
                    <button
                      type="button"
                      onClick={() => onScegli(s)}
                      style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 11, padding: '9px 8px', background: 'none', border: 'none', borderRadius: 10, cursor: 'pointer', textAlign: 'left', color: '#fff' }}
                    >
                      <span
                        style={{
                          width: 34,
                          height: 34,
                          flex: 'none',
                          borderRadius: 8,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: scelto ? '#e3ab2f' : 'rgba(255,255,255,.1)',
                          color: scelto ? '#1c1c1a' : '#fff',
                        }}
                      >
                        <I misura={22} />
                      </span>
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: 'block', font: '700 14px var(--font)' }}>{d.nome}</span>
                        <span style={{ display: 'block', font: '400 12px/1.4 var(--font)', color: 'rgba(255,255,255,.55)' }}>{d.aiuto}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      title={spillato ? 'Togli dalla barra' : 'Tieni in barra'}
                      aria-label={spillato ? `Togli ${d.nome} dalla barra` : `Tieni ${d.nome} in barra`}
                      aria-pressed={spillato}
                      onClick={() => onSpilla(s)}
                      style={{
                        width: 34,
                        height: 34,
                        flex: 'none',
                        borderRadius: 8,
                        border: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        background: spillato ? 'rgba(227,171,47,.2)' : 'transparent',
                        color: spillato ? '#f0c25c' : 'rgba(255,255,255,.35)',
                      }}
                    >
                      <IconaSpillo misura={18} />
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}
        <div style={{ font: '400 12px/1.5 var(--font)', color: 'rgba(255,255,255,.45)', padding: '2px 8px' }}>
          Lo spillo tiene uno strumento nella barra: al massimo {MAX_PREFERITI}, così la colonna resta leggibile.
        </div>
      </div>
    </>
  );
}
