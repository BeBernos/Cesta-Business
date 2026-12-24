// Servidor (worker/index.js) com SQLite de verdade: limite de senhas erradas e cópia semanal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Dados } from '../worker/index.js';

const SENHA = 'a'.repeat(64), ERRADA = 'b'.repeat(64);
function servidor() {
  const db = new DatabaseSync(':memory:');
  const sql = { exec(q, ...args) {
    if (!args.length && q.includes(';')) { db.exec(q); return { toArray: () => [] }; }
    const linhas = db.prepare(q).all(...args).map((x) => ({ ...x }));
    return { toArray: () => linhas, one: () => linhas[0] };
  } };
  const d = new Dados({ storage: { sql } }, {});
  const chamar = async (caminho, corpo, { token = SENHA, ip = '1.1.1.1' } = {}) => {
    const r = await d.fetch(new Request(`https://x/api/${caminho}`, { method: corpo ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'cf-connecting-ip': ip }, body: corpo && JSON.stringify(corpo) }));
    return { status: r.status, corpo: await r.json() };
  };
  return { chamar, db };
}

test('senha errada muitas vezes: esse endereço espera; os outros continuam', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const { chamar } = servidor();
  await chamar('entrar', { criar: true });
  for (let i = 0; i < 10; i++) assert.equal((await chamar(i % 2 ? 'entrar' : 'sync', {}, { token: ERRADA })).status, 401);
  assert.equal((await chamar('entrar', {}, { token: ERRADA })).status, 429);
  assert.equal((await chamar('sync', {})).status, 429, 'nem com a senha certa: senão daria para continuar tentando');
  assert.equal((await chamar('sync', {}, { ip: '2.2.2.2' })).status, 200);
  t.mock.timers.tick(16 * 60_000);
  assert.equal((await chamar('sync', {})).status, 200, 'depois de 15 minutos volta');
});

test('acertar a senha zera as tentativas', async () => {
  const { chamar } = servidor();
  await chamar('entrar', { criar: true });
  for (let v = 0; v < 3; v++) {
    for (let i = 0; i < 9; i++) assert.equal((await chamar('entrar', {}, { token: ERRADA })).status, 401);
    assert.equal((await chamar('entrar', {})).status, 200);
  }
});

test('cópia semanal: feita antes de aplicar o que chegou, uma por semana, guarda as 8 últimas', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const { chamar } = servidor();
  await chamar('entrar', { criar: true });
  const muitos = Array.from({ length: 1200 }, (_, i) => ({ k: `p:2026-11:${i}`, u: 1, v: { nome: `Item ${i}` } }));
  await chamar('sync', { recs: muitos });
  assert.deepEqual((await chamar('copias')).corpo.copias, [], 'não havia nada para copiar');
  await chamar('sync', { recs: [{ k: 'p:2026-11:0', u: 2, v: null }] });
  await chamar('sync', { recs: [{ k: 'p:2026-11:1', u: 2, v: null }] });
  let { copias } = (await chamar('copias')).corpo;
  assert.equal(copias.length, 1);
  assert.equal(copias[0].registros, 1200);
  const { recs } = (await chamar(`copias?quando=${copias[0].quando}`)).corpo;
  assert.equal(recs.length, 1200);
  assert.deepEqual(recs.find((r) => r.k === 'p:2026-11:0'), { k: 'p:2026-11:0', v: { nome: 'Item 0' } }, 'de antes de apagar');
  for (let i = 0; i < 10; i++) { t.mock.timers.tick(7 * 864e5); await chamar('sync', {}); }
  copias = (await chamar('copias')).corpo.copias;
  assert.equal(copias.length, 8);
  assert.equal(copias[0].quando, Date.now(), 'a mais nova primeiro');
  assert.equal((await chamar('copias', null, { token: ERRADA })).status, 401);
});
