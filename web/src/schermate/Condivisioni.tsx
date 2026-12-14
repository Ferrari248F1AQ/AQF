import { useCallback, useEffect, useState } from 'react';
import { get, type Condivisione } from '../api';
import { SchedaCondivisione } from '../componenti/Condividi';
import { avvisa } from '../dialoghi';

/** Tutti i link pubblici ai PDF: stato, aperture, revoca e rigenerazione. */
export function Condivisioni() {
  const [elenco, setElenco] = useState<Condivisione[] | null>(null);
  const ricarica = useCallback(async () => {
    try {
      setElenco(await get<Condivisione[]>('/api/condivisioni'));
    } catch (err) {
      avvisa((err as Error).message);
    }
  }, []);
  useEffect(() => {
    void ricarica();
  }, [ricarica]);
  const attive = elenco?.filter((c) => c.attiva) ?? [];
  const revocate = elenco?.filter((c) => !c.attiva) ?? [];
  return (
    <div>
      <h1>Condivisioni</h1>
      <p className="nota">
        I link pubblici ai PDF delle lezioni. Chi ha il link vede solo quel documento. Si creano dal menu ⋯ di un documento o
        dal pulsante 🔗 durante la presentazione.
      </p>
      {elenco?.length === 0 && (
        <div className="vuoto scheda">
          <div style={{ fontSize: 40 }}>🔗</div>
          <p>Nessun link condiviso.</p>
        </div>
      )}
      {attive.length > 0 && <h2 style={{ marginTop: 18 }}>Attivi</h2>}
      <div className="elenco">
        {attive.map((c) => (
          <SchedaCondivisione key={c.id} c={c} conTitolo onCambio={() => void ricarica()} />
        ))}
      </div>
      {revocate.length > 0 && <h2 style={{ marginTop: 24 }}>Revocati</h2>}
      <div className="elenco">
        {revocate.map((c) => (
          <SchedaCondivisione key={c.id} c={c} conTitolo onCambio={() => void ricarica()} />
        ))}
      </div>
    </div>
  );
}
