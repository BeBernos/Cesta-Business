// Worker do app Cesta no Cloudflare.
// - Os arquivos do app (pasta app/) são servidos direto pelo Cloudflare (assets).
// - Este código só atende /api/*: a sincronização entre os celulares da família e a lista da dieta
//   (pedida ao Worker "plano-familia" pela ligação interna DIETA → classe Ponte; não há rota pública lá).
//   Ao trazer a lista da dieta, a Cesta devolve lá o preço por g/ml/un dos itens ligados (custo da dieta na Mesa).
// - Os dados ficam num Durable Object "Dados" (SQLite, plano grátis), um único para a família.
//
// - /api/mcp/<token>: conector do Claude (worker/conector.js) — lê as ideias e problemas da família (fb:) e responde,
//   e lê a lista de compras (só leitura).
//
// - Toda semana o servidor guarda uma cópia dos dados (as 8 últimas); o app restaura em Mais → Cópias.
//
// Senha da família: o primeiro celular que liga a sincronização cria a senha. O servidor guarda só
// um hash dela (o app já envia um hash, então a senha em si nunca sai do celular).

import { responder, PREFIXOS_LISTA } from './conector.js';

const json = (dados, status = 200) => new Response(JSON.stringify(dados), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const id = env.DADOS.idFromName('familia');
    return env.DADOS.get(id).fetch(req);
  },
};

async function sha256(txt) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const LIMITE = 3000;
const TENTATIVAS = 10, ESPERA = 15 * 60_000; // senhas erradas por endereço de internet
const SEMANA = 7 * 864e5, COPIAS = 8, PARTE = 500; // cópia semanal; em partes porque cada linha do SQLite aceita até 2 MB

export class Dados {
  constructor(ctx, env) {
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS recs (k TEXT PRIMARY KEY, u INTEGER NOT NULL, s INTEGER NOT NULL, v TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS recs_s ON recs(s);
      CREATE TABLE IF NOT EXISTS meta (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tentativas (ip TEXT PRIMARY KEY, n INTEGER NOT NULL, desde INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS copias (quando INTEGER NOT NULL, parte INTEGER NOT NULL, n INTEGER NOT NULL, recs TEXT NOT NULL, PRIMARY KEY (quando, parte));`);
  }

  meta(chave) { return this.sql.exec('SELECT valor FROM meta WHERE chave = ?', chave).toArray()[0]?.valor ?? null; }
  setMeta(chave, valor) { this.sql.exec('INSERT OR REPLACE INTO meta (chave, valor) VALUES (?, ?)', chave, String(valor)); }

  // Senha certa → null; senão a resposta de erro. Depois de 10 erradas, o endereço espera 15 minutos (até com a senha certa).
  async negado(req) {
    const ip = req.headers.get('cf-connecting-ip') || '';
    const agora = Date.now();
    this.sql.exec('DELETE FROM tentativas WHERE desde < ?', agora - ESPERA);
    const n = this.sql.exec('SELECT n FROM tentativas WHERE ip = ?', ip).toArray()[0]?.n ?? 0;
    if (n >= TENTATIVAS) return json({ erro: 'Muitas senhas erradas. Espere 15 minutos e tente de novo.' }, 429);
    if (await this.autorizado(req)) { if (n) this.sql.exec('DELETE FROM tentativas WHERE ip = ?', ip); return null; }
    this.sql.exec('INSERT INTO tentativas (ip, n, desde) VALUES (?, 1, ?) ON CONFLICT (ip) DO UPDATE SET n = n + 1, desde = excluded.desde', ip, agora);
    return json({ erro: 'Senha da família incorreta.' }, 401);
  }

  // Uma cópia por semana, tirada antes de aplicar as mudanças que chegaram; ficam as 8 últimas
  copiaSemanal() {
    const ultima = this.sql.exec('SELECT MAX(quando) AS q FROM copias').toArray()[0]?.q;
    if (ultima && Date.now() - ultima < SEMANA) return;
    const linhas = this.sql.exec("SELECT k, v FROM recs WHERE v <> 'null'").toArray();
    const quando = Date.now();
    for (let i = 0; i < linhas.length; i += PARTE) {
      const parte = linhas.slice(i, i + PARTE);
      this.sql.exec('INSERT INTO copias (quando, parte, n, recs) VALUES (?, ?, ?, ?)', quando, i / PARTE, parte.length, JSON.stringify(parte.map((l) => ({ k: l.k, v: JSON.parse(l.v) }))));
    }
    this.sql.exec('DELETE FROM copias WHERE quando NOT IN (SELECT DISTINCT quando FROM copias ORDER BY quando DESC LIMIT ?)', COPIAS);
  }

  async autorizado(req) {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const hash = this.meta('senha');
    return !!(token && hash && (await sha256(token)) === hash);
  }

  // grava um registro como se viesse de um celular (os aparelhos recebem na próxima sincronização)
  gravar(k, v) {
    const atual = this.sql.exec('SELECT u FROM recs WHERE k = ?', k).toArray()[0];
    const seq = Number(this.meta('seq') || 0) + 1;
    this.sql.exec('INSERT OR REPLACE INTO recs (k, u, s, v) VALUES (?, ?, ?, ?)', k, Math.max(Date.now(), (atual?.u ?? 0) + 1), seq, JSON.stringify(v));
    this.setMeta('seq', seq);
  }

  async fetch(req) {
    const caminho = new URL(req.url).pathname.replace(/^\/api\//, '');
    try {
      if (caminho === 'mcp/token') {
        // GET: o conector está ligado? POST {}: gera o endereço (o anterior para de funcionar). POST {desligar}: desliga.
        const negado = await this.negado(req);
        if (negado) return negado;
        if (req.method === 'GET') return json({ ligado: !!this.meta('mcp') });
        const { desligar } = await req.json().catch(() => ({}));
        if (desligar) { this.sql.exec("DELETE FROM meta WHERE chave = 'mcp'"); return json({ ligado: false }); }
        const token = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
        this.setMeta('mcp', await sha256(token));
        return json({ ligado: true, url: `${new URL(req.url).origin}/api/mcp/${token}` });
      }
      const mcp = /^mcp\/([0-9a-f]{48})$/.exec(caminho);
      if (mcp) {
        const hash = this.meta('mcp');
        if (!hash || (await sha256(mcp[1])) !== hash) return new Response('Não encontrado', { status: 404 });
        return responder(req, {
          feedbacks: () => this.sql.exec("SELECT k, v FROM recs WHERE k LIKE 'fb:%'").toArray()
            .map((l) => ({ id: l.k.slice(3), v: JSON.parse(l.v) })).filter((f) => f.v),
          gravar: (k, v) => this.gravar(k, v),
          recs: () => this.sql.exec(`SELECT k, u, v FROM recs WHERE substr(k, 1, instr(k, ':') - 1) IN (${PREFIXOS_LISTA.map(() => '?').join(',')})`, ...PREFIXOS_LISTA)
            .toArray().map((l) => ({ k: l.k, u: l.u, v: JSON.parse(l.v) })),
        });
      }
      if (caminho === 'estado') {
        const n = this.sql.exec('SELECT COUNT(*) AS n FROM recs').one().n;
        return json({ configurado: !!this.meta('senha'), registros: n });
      }
      if (caminho === 'entrar' && req.method === 'POST') {
        const { criar } = await req.json();
        const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        if (!/^[0-9a-f]{64}$/.test(token)) return json({ erro: 'Senha inválida.' }, 400);
        if (!this.meta('senha')) {
          if (!criar) return json({ erro: 'Ainda não há senha da família. Crie uma no primeiro celular.' }, 409);
          this.setMeta('senha', await sha256(token));
          return json({ ok: true, criada: true });
        }
        const negado = await this.negado(req);
        if (negado) return negado;
        return json({ ok: true });
      }
      if (caminho === 'sync' && req.method === 'POST') {
        const negado = await this.negado(req);
        if (negado) return negado;
        const { desde = 0, recs = [] } = await req.json();
        this.copiaSemanal();
        let seq = Number(this.meta('seq') || 0);
        for (const r of recs) {
          if (typeof r?.k !== 'string' || !Number.isFinite(r.u)) continue;
          const v = JSON.stringify(r.v ?? null);
          const atual = this.sql.exec('SELECT u, v FROM recs WHERE k = ?', r.k).toArray()[0];
          if (atual && !(r.u > atual.u || (r.u === atual.u && v > atual.v))) continue;
          seq++;
          this.sql.exec('INSERT OR REPLACE INTO recs (k, u, s, v) VALUES (?, ?, ?, ?)', r.k, r.u, seq, v);
        }
        this.setMeta('seq', seq);
        const linhas = this.sql.exec('SELECT k, u, s, v FROM recs WHERE s > ? ORDER BY s LIMIT ?', Number(desde) || 0, LIMITE).toArray();
        const mais = linhas.length === LIMITE;
        return json({
          seq: mais ? linhas[linhas.length - 1].s : seq,
          mais,
          recs: linhas.map((l) => ({ k: l.k, u: l.u, v: JSON.parse(l.v) })),
        });
      }
      if (caminho === 'copias') {
        const negado = await this.negado(req);
        if (negado) return negado;
        const quando = Number(new URL(req.url).searchParams.get('quando'));
        if (!quando) return json({ copias: this.sql.exec('SELECT quando, SUM(n) AS registros FROM copias GROUP BY quando ORDER BY quando DESC').toArray() });
        return json({ quando, recs: this.sql.exec('SELECT recs FROM copias WHERE quando = ? ORDER BY parte', quando).toArray().flatMap((l) => JSON.parse(l.recs)) });
      }
      if (caminho === 'dieta') {
        const negado = await this.negado(req);
        if (negado) return negado;
        if (!this.env?.DIETA) return json({ erro: 'A ligação com o app da dieta não está configurada.' }, 503);
        const u = new URL(req.url).searchParams;
        try { return json(await this.env.DIETA.compras(u.get('de'), u.get('ate'))); }
        catch { return json({ erro: 'O app da dieta não respondeu.' }, 502); }
      }
      if (caminho === 'dieta-precos' && req.method === 'POST') {
        // preços por g/ml/un dos itens da dieta → app da dieta (custo da semana). Só nome, unidade e preço.
        const negado = await this.negado(req);
        if (negado) return negado;
        if (!this.env?.DIETA) return json({ erro: 'A ligação com o app da dieta não está configurada.' }, 503);
        const { itens } = await req.json();
        try { return json(await this.env.DIETA.precos(Array.isArray(itens) ? itens.slice(0, 500) : [])); }
        catch { return json({ erro: 'O app da dieta não respondeu.' }, 502); }
      }
      return json({ erro: 'Rota desconhecida.' }, 404);
    } catch (e) {
      return json({ erro: String(e?.message || e) }, 500);
    }
  }
}
