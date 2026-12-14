import { randomInt, randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import { richiediUtente } from '../auth.js';
import { db, ora } from '../db.js';
import { pdfAnnotato } from '../esporta.js';
import { percorsoFile } from '../storage.js';

/**
 * Le condivisioni: un link pubblico e corto al PDF di un documento, da dare
 * agli studenti (anche col QR proiettato in aula).
 *
 * Chi apre il link non accede alla piattaforma: vede solo quel PDF, senza
 * annotazioni o — se lo si sceglie — con le annotazioni incise. Il link si
 * revoca e si rigenera (codice nuovo, il vecchio smette di funzionare); le
 * aperture si contano.
 */

interface Condivisione {
  id: string;
  proprietario_id: string;
  documento_id: string;
  codice: string;
  annotazioni: number;
  creata_il: string;
  revocata_il: string | null;
  aperture: number;
  ultima_apertura: string | null;
}

/** Niente lettere che si confondono a voce o su un proiettore (0/o, 1/l/i). */
const ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789';
function nuovoCodice(): string {
  for (;;) {
    let c = '';
    for (let i = 0; i < 6; i++) c += ALFABETO[randomInt(ALFABETO.length)];
    if (!db().prepare('SELECT 1 FROM condivisione WHERE codice = ?').get(c)) return c;
  }
}

/**
 * L'indirizzo pubblico: quello configurato (AQF_URL_PUBBLICO, l'hostname del
 * tunnel) o quello da cui arriva la richiesta, che dal tunnel è già quello giusto.
 */
function base(req: FastifyRequest): string {
  const conf = process.env.AQF_URL_PUBBLICO?.replace(/\/+$/, '');
  if (conf) return conf;
  const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host ?? 'localhost';
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? req.protocol;
  return `${proto.split(',')[0]}://${host.split(',')[0]}`;
}

async function vista(c: Condivisione & { documento_titolo?: string }, req: FastifyRequest) {
  const url = `${base(req)}/s/${c.codice}`;
  return {
    id: c.id,
    documento_id: c.documento_id,
    documento_titolo: c.documento_titolo ?? null,
    codice: c.codice,
    url,
    annotazioni: Boolean(c.annotazioni),
    attiva: !c.revocata_il,
    creata_il: c.creata_il,
    revocata_il: c.revocata_il,
    aperture: c.aperture,
    ultima_apertura: c.ultima_apertura,
    qr: await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }),
  };
}

const SELECT = `SELECT c.*, d.titolo AS documento_titolo FROM condivisione c JOIN documento d ON d.id = c.documento_id`;

function errore(reply: FastifyReply, codice: number, chiave: string, messaggio: string) {
  return reply.code(codice).send({ errore: chiave, messaggio });
}

/** Il PDF con le annotazioni costa: si tiene finché i segni non cambiano. */
const cache = new Map<string, { firma: string; dati: Buffer }>();

function paginaErrore(titolo: string, testo: string): string {
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${titolo}</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:16px/1.5 -apple-system,system-ui,sans-serif;background:#f6f3ec;color:#1c1c1a;padding:24px;box-sizing:border-box}div{max-width:420px;text-align:center}h1{font-size:22px}</style></head>
<body><div><h1>${titolo}</h1><p>${testo}</p></div></body></html>`;
}

export async function rotteCondivisioni(app: FastifyInstance): Promise<void> {
  // --- Pubblico: chi ha il link vede il PDF ---------------------------------

  app.get<{ Params: { codice: string }; Querystring: { scarica?: string } }>('/s/:codice', async (req, reply) => {
    const c = db()
      .prepare(`SELECT c.*, d.titolo AS documento_titolo, d.volume_id, d.stato FROM condivisione c JOIN documento d ON d.id = c.documento_id WHERE c.codice = ?`)
      .get(req.params.codice.toLowerCase()) as (Condivisione & { documento_titolo: string; volume_id: string; stato: string }) | undefined;
    reply.header('cache-control', 'no-store');
    reply.header('x-robots-tag', 'noindex');
    if (!c || c.revocata_il) {
      return reply.code(404).type('text/html; charset=utf-8').send(paginaErrore('Link non valido', 'Questo link non è più attivo. Chiedi al docente quello aggiornato.'));
    }
    if (c.stato !== 'pronto') {
      return reply.code(503).type('text/html; charset=utf-8').send(paginaErrore('Non ancora pronto', 'Il documento si sta preparando: riprova fra un minuto.'));
    }
    const file = percorsoFile(c.volume_id, 'documenti', `${c.documento_id}.pdf`);
    try {
      await stat(file);
    } catch {
      return reply.code(404).type('text/html; charset=utf-8').send(paginaErrore('Documento non disponibile', 'Il file non si trova: avvisa il docente.'));
    }
    if (req.method === 'GET' && !req.headers.range) {
      db().prepare('UPDATE condivisione SET aperture = aperture + 1, ultima_apertura = ? WHERE id = ?').run(ora(), c.id);
    }
    const nome = `${c.documento_titolo.replace(/[\\/:*?"<>|]+/g, '-')}.pdf`;
    reply.header('content-disposition', `${req.query.scarica ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nome)}`);
    if (!c.annotazioni) {
      reply.type('application/pdf');
      return reply.sendFile(basename(file), dirname(file));
    }
    const righe = db().prepare('SELECT pagina, tratti, aggiornata_il FROM annotazione WHERE documento_id = ?').all(c.documento_id) as {
      pagina: number;
      tratti: string;
      aggiornata_il: string;
    }[];
    const firma = `${righe.length}|${righe.reduce((m, r) => (r.aggiornata_il > m ? r.aggiornata_il : m), '')}`;
    let voce = cache.get(c.id);
    if (!voce || voce.firma !== firma) {
      const dati = Buffer.from(
        await pdfAnnotato(file, new Map(righe.map((r) => [r.pagina, JSON.parse(r.tratti) as unknown])), c.documento_titolo),
      );
      voce = { firma, dati };
      cache.set(c.id, voce);
      if (cache.size > 30) cache.delete(cache.keys().next().value!);
    }
    return reply.type('application/pdf').send(voce.dati);
  });

  // --- Per il docente ---------------------------------------------------------

  await app.register(async (privato) => {
    privato.addHook('preHandler', richiediUtente);

    privato.get<{ Querystring: { documento?: string } }>('/api/condivisioni', async (req) => {
      const filtro = req.query.documento ? 'AND c.documento_id = ?' : '';
      const righe = db()
        .prepare(`${SELECT} WHERE c.proprietario_id = ? ${filtro} ORDER BY c.revocata_il IS NOT NULL, c.creata_il DESC`)
        .all(...(req.query.documento ? [req.utente!.id, req.query.documento] : [req.utente!.id])) as (Condivisione & { documento_titolo: string })[];
      return Promise.all(righe.map((r) => vista(r, req)));
    });

    privato.post<{ Body: { documento_id?: string; annotazioni?: boolean } }>('/api/condivisioni', async (req, reply) => {
      const doc = db().prepare('SELECT id FROM documento WHERE id = ? AND proprietario_id = ?').get(req.body?.documento_id ?? '', req.utente!.id);
      if (!doc) return errore(reply, 404, 'inesistente', 'Documento non trovato.');
      const id = randomUUID();
      db()
        .prepare('INSERT INTO condivisione (id, proprietario_id, documento_id, codice, annotazioni, creata_il) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, req.utente!.id, req.body!.documento_id, nuovoCodice(), req.body?.annotazioni ? 1 : 0, ora());
      return vista(db().prepare(`${SELECT} WHERE c.id = ?`).get(id) as Condivisione, req);
    });

    const di = (id: string, utente: string) =>
      db().prepare(`${SELECT} WHERE c.id = ? AND c.proprietario_id = ?`).get(id, utente) as (Condivisione & { documento_titolo: string }) | undefined;

    privato.patch<{ Params: { id: string }; Body: { annotazioni?: boolean; attiva?: boolean } }>('/api/condivisioni/:id', async (req, reply) => {
      const c = di(req.params.id, req.utente!.id);
      if (!c) return errore(reply, 404, 'inesistente', 'Condivisione non trovata.');
      if (typeof req.body?.annotazioni === 'boolean') db().prepare('UPDATE condivisione SET annotazioni = ? WHERE id = ?').run(req.body.annotazioni ? 1 : 0, c.id);
      if (req.body?.attiva === false && !c.revocata_il) db().prepare('UPDATE condivisione SET revocata_il = ? WHERE id = ?').run(ora(), c.id);
      if (req.body?.attiva === true) db().prepare('UPDATE condivisione SET revocata_il = NULL WHERE id = ?').run(c.id);
      cache.delete(c.id);
      return vista(di(c.id, req.utente!.id)!, req);
    });

    /** Rigenera: codice nuovo con le stesse scelte; il vecchio link smette di funzionare. */
    privato.post<{ Params: { id: string } }>('/api/condivisioni/:id/rigenera', async (req, reply) => {
      const c = di(req.params.id, req.utente!.id);
      if (!c) return errore(reply, 404, 'inesistente', 'Condivisione non trovata.');
      const id = randomUUID();
      db().transaction(() => {
        if (!c.revocata_il) db().prepare('UPDATE condivisione SET revocata_il = ? WHERE id = ?').run(ora(), c.id);
        db()
          .prepare('INSERT INTO condivisione (id, proprietario_id, documento_id, codice, annotazioni, creata_il) VALUES (?, ?, ?, ?, ?, ?)')
          .run(id, c.proprietario_id, c.documento_id, nuovoCodice(), c.annotazioni, ora());
      })();
      cache.delete(c.id);
      return vista(di(id, req.utente!.id)!, req);
    });

    privato.delete<{ Params: { id: string } }>('/api/condivisioni/:id', async (req, reply) => {
      const c = di(req.params.id, req.utente!.id);
      if (!c) return errore(reply, 404, 'inesistente', 'Condivisione non trovata.');
      db().prepare('DELETE FROM condivisione WHERE id = ?').run(c.id);
      cache.delete(c.id);
      return { ok: true };
    });
  });
}
