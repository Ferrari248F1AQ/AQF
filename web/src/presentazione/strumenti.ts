/**
 * Gli strumenti di disegno, ripresi da drAwQ e adattati alle lezioni.
 *
 * Restano quelli che servono a spiegare un disegno: mano libera, gomme, linee
 * e curve costruite (il compasso, l'arco per tre punti, l'ellisse
 * dell'assonometria, la retta che arriva ai bordi), il goniometro. Il
 * righello in millimetri no: su una slide la scala non è nota.
 *
 * In barra stanno pochi strumenti, sempre nello stesso posto; la console li
 * ha tutti, raggruppati e con scritto cosa fanno, e lo spillo porta in barra
 * quelli che si usano di più.
 */
export const STRUMENTI = [
  'penna',
  'evidenziatore',
  'nota',
  'gomma',
  'gommaFine',
  'laser',
  'riga',
  'freccia',
  'polilinea',
  'retta',
  'rettangolo',
  'cerchio',
  'arco',
  'ellisse',
  'angolo',
] as const;
export type Strumento = (typeof STRUMENTI)[number];

export const FAMIGLIE_STRUMENTO = ['annota', 'linee', 'curve', 'misura'] as const;
export type FamigliaStrumento = (typeof FAMIGLIE_STRUMENTO)[number];

/**
 * Come si impugna uno strumento.
 *  - `immediato`: un tocco e il segno c'è (nota);
 *  - `tratto`: si trascina e il segno segue la punta (penna, gomme, laser);
 *  - `trascina`: due estremi, il primo fermo e il secondo sotto la punta;
 *  - `tocchi`: un vertice per tocco (arco, spezzata, goniometro).
 */
export type GestoStrumento = 'immediato' | 'tratto' | 'trascina' | 'tocchi';

export interface DescrizioneStrumento {
  nome: string;
  aiuto: string;
  famiglia: FamigliaStrumento;
  gesto: GestoStrumento;
  /** Per `tocchi`: quanti ne servono; 0 = a piacere, si chiude a mano. */
  tocchi?: number;
  /** Non lascia segno: si legge e sparisce. */
  effimero?: boolean;
}

export const SCHEDA_STRUMENTI: Record<Strumento, DescrizioneStrumento> = {
  penna: { nome: 'Penna', aiuto: 'Tratto a mano libera, sensibile alla pressione', famiglia: 'annota', gesto: 'tratto' },
  evidenziatore: { nome: 'Evidenziatore', aiuto: 'Tratto largo e trasparente: sotto si continua a leggere', famiglia: 'annota', gesto: 'tratto' },
  nota: { nome: 'Nota', aiuto: 'Un testo scritto da tastiera, ancorato a un punto della pagina', famiglia: 'annota', gesto: 'immediato' },
  gomma: { nome: 'Gomma', aiuto: 'Cancella per intero i segni che sfiora', famiglia: 'annota', gesto: 'tratto' },
  gommaFine: { nome: 'Gomma fine', aiuto: 'Cancella solo il pezzo di tratto sotto la punta: il resto del segno rimane', famiglia: 'annota', gesto: 'tratto' },
  laser: { nome: 'Laser', aiuto: 'Indica senza segnare: la scia sparisce da sola (anche col dito o col mouse)', famiglia: 'annota', gesto: 'tratto', effimero: true },
  riga: { nome: 'Segmento', aiuto: 'Due estremi, una retta fra loro', famiglia: 'linee', gesto: 'trascina' },
  freccia: { nome: 'Freccia', aiuto: 'Un segmento con la punta: da dove a dove', famiglia: 'linee', gesto: 'trascina' },
  polilinea: { nome: 'Spezzata', aiuto: 'Un vertice per tocco; si chiude toccando l’ultimo o con «chiudi»', famiglia: 'linee', gesto: 'tocchi', tocchi: 0 },
  retta: { nome: 'Allineamento', aiuto: 'Retta illimitata per due punti: arriva ai bordi della pagina', famiglia: 'linee', gesto: 'trascina' },
  rettangolo: { nome: 'Rettangolo', aiuto: 'Due vertici opposti', famiglia: 'linee', gesto: 'trascina' },
  cerchio: { nome: 'Cerchio', aiuto: 'Compasso: centro e raggio', famiglia: 'curve', gesto: 'trascina' },
  arco: { nome: 'Arco', aiuto: 'Tre tocchi: inizio, fine, e un punto per cui passa', famiglia: 'curve', gesto: 'tocchi', tocchi: 3 },
  ellisse: { nome: 'Ellisse', aiuto: 'Due vertici del rettangolo che la contiene: la circonferenza in assonometria', famiglia: 'curve', gesto: 'trascina' },
  angolo: { nome: 'Goniometro', aiuto: 'Tre tocchi: primo lato, vertice, secondo lato. Non lascia segno', famiglia: 'misura', gesto: 'tocchi', tocchi: 3, effimero: true },
};

export const ETICHETTA_FAMIGLIA: Record<FamigliaStrumento, { titolo: string; nota: string }> = {
  annota: { titolo: 'Annotare', nota: 'Mano libera, testo, gomme, laser' },
  linee: { titolo: 'Linee', nota: 'Costruzioni rettilinee' },
  curve: { titolo: 'Curve', nota: 'Compasso, archi, assonometria' },
  misura: { titolo: 'Misurare', nota: 'Si legge il valore, sulla pagina non resta niente' },
};

/** In barra appena si apre una presentazione; gli altri si portano in barra con lo spillo. */
export const PREFERITI_INIZIALI: Strumento[] = ['penna', 'evidenziatore', 'riga', 'freccia', 'cerchio', 'gomma', 'gommaFine', 'laser'];
/** Oltre questo numero la colonna non ci sta più su un iPad in orizzontale. */
export const MAX_PREFERITI = 10;

export const COLORI = [
  { hex: '#e53935', nome: 'Rosso' },
  { hex: '#1e63d6', nome: 'Blu' },
  { hex: '#1b1b1b', nome: 'Nero' },
  { hex: '#2e9d4f', nome: 'Verde' },
  { hex: '#9c27b0', nome: 'Viola' },
  { hex: '#f2b705', nome: 'Giallo' },
];

export const SPESSORI = [
  { w: 1.6, nome: 'sottile' },
  { w: 3, nome: 'medio' },
  { w: 6, nome: 'marcato' },
];

export function strumentoValido(s: unknown): s is Strumento {
  return typeof s === 'string' && (STRUMENTI as readonly string[]).includes(s);
}
