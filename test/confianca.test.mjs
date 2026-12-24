// 1.15: o que já foi comprado não muda de mercado, comparações só entre o que é comparável, rota que tolera item sem preço,
// e o app abre com sinal fraco (service worker).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { Loja } from '../app/js/modelo.js';

const MES = '2026-11';
// itens: [nome, qtd, { mercado: [preço, marca] }]
function loja(itens, { mes = MES, l = new Loja(), mercados = ['Assaí', 'Atacadão', "Sam's Club"] } = {}) {
  if (!l.categorias().length) {
    l.set('c:c1', { nome: 'Mercearia', ordem: 0 });
    mercados.forEach((nome, i) => l.set(`m:${nome}`, { nome, ordem: i, arquivado: false }));
  }
  l.set(`mes:${mes}`, { criado: 1 });
  for (const [nome, qtd, precos] of itens) {
    l.set(`p:${mes}:${nome}`, { nome, cat: 'c1', qtd, obs: '' });
    for (const [mid, [preco, marca = '']] of Object.entries(precos)) l.set(`r:${mes}:${nome}:${mid}`, { preco, marca, auto: false, obs: '' });
  }
  return l;
}
const grupo = (l, mid, lista = MES) => l.listaCompra(lista).grupos.find((g) => g.mercado.id === mid);
const nomes = (g) => (g?.itens || []).map((i) => i.p.nome).sort();

test('item comprado fica no mercado onde foi comprado quando o mercado sai da rota', () => {
  const l = loja([['Arroz', 2, { 'Assaí': [20], 'Atacadão': [22] }], ['Lenço', 1, { 'Assaí': [5] }], ['Feijão', 1, { 'Assaí': [8], 'Atacadão': [9] }]]);
  l.marcarCompra(MES, 'Arroz', true);
  l.marcarCompra(MES, 'Lenço', true);
  l.setForaCompra(MES, 'Assaí', true);
  assert.deepEqual(nomes(grupo(l, 'Assaí')), ['Arroz', 'Lenço']);
  assert.equal(grupo(l, 'Assaí').total, 45);
  assert.deepEqual(nomes(grupo(l, 'Atacadão')), ['Feijão'], 'o que falta comprar vai para o próximo mercado da rota');
  assert.equal(l.listaCompra(MES).semPreco.length, 0);
  assert.equal(l.listaCompra(MES).grupos.at(-1).mercado.id, 'Assaí', 'o mercado que já saiu da rota vai para o fim');
  l.marcarCompra(MES, 'Arroz', false);
  assert.deepEqual(nomes(grupo(l, 'Atacadão')), ['Arroz', 'Feijão'], 'desmarcado, volta a seguir a rota');
});

test('preço da gôndola fica no mercado da compra quando ele sai da rota ou é arquivado', () => {
  const l = loja([['Arroz', 1, { 'Assaí': [20], 'Atacadão': [22] }]]);
  l.pagarNoCaixa(MES, 'Arroz', { mid: 'Assaí', preco: 19, qtd: 2 });
  l.setForaCompra(MES, 'Assaí', true);
  assert.equal(grupo(l, 'Assaí').total, 38);
  l.setForaCompra(MES, 'Assaí', false);
  l.arquivarMercado('Assaí');
  assert.equal(grupo(l, 'Assaí').total, 38, 'mercado arquivado não muda a compra antiga');
});

test('compras feitas antes da 1.15 (sem o mercado gravado) usam o mercado do orçado', () => {
  const l = loja([['Arroz', 1, { 'Assaí': [20], 'Atacadão': [22] }], ['Feijão', 1, { 'Assaí': [8], 'Atacadão': [7] }]]);
  l.congelarOrcado(MES);
  l.set(`k:${MES}:Arroz`, { ok: true });
  l.setForaCompra(MES, 'Assaí', true);
  assert.deepEqual(nomes(grupo(l, 'Assaí')), ['Arroz']);
});

test('não achei: o preço anotado na gôndola não vai junto para o outro mercado', () => {
  const l = loja([['Arroz', 1, { 'Assaí': [20], 'Atacadão': [22] }]]);
  l.pagarNoCaixa(MES, 'Arroz', { mid: 'Assaí', preco: 15, qtd: 3, pegar: false, atualizarPesquisa: false });
  l.naoAchei(MES, 'Arroz', 'Assaí');
  const it = grupo(l, 'Atacadão').itens[0];
  assert.equal(it.total, 22);
  assert.equal(it.pago, undefined);
  const l2 = loja([['Arroz', 1, { 'Assaí': [20], 'Atacadão': [22] }]]);
  l2.pagarNoCaixa(MES, 'Arroz', { mid: 'Assaí', preco: 15, pegar: false, atualizarPesquisa: false });
  l2.escolherMercadoCompra(MES, 'Arroz', 'Atacadão');
  assert.equal(grupo(l2, 'Atacadão').itens[0].total, 22, 'escolher outro mercado também não leva o preço');
});

test('item que só tem preço num mercado fora da rota diz onde tem', () => {
  const l = loja([['Lenço', 2, { 'Assaí': [5] }]]);
  l.setForaCompra(MES, 'Assaí', true);
  const [it] = l.listaCompra(MES).semPreco;
  assert.deepEqual(it.soEm, { mid: 'Assaí', nome: 'Assaí', preco: 5 });
});

test('o que mais mudou e a inflação comparam por kg/L/un e pulam o que não dá para comparar', () => {
  const l = loja([['Requeijão', 1, { 'Assaí': [7.45, 'Catupiry 200g'] }], ['Maionese', 1, { 'Assaí': [10, 'Hellmanns 1 un'] }], ['Arroz', 2, { 'Assaí': [20, 'Camil 5kg'] }]], { mes: '2026-10' });
  loja([['Requeijão', 1, { 'Assaí': [16, 'Catupiry 400g'] }], ['Maionese', 1, { 'Assaí': [20, 'Hellmanns 2x500g'] }], ['Arroz', 2, { 'Assaí': [22, 'Camil 5kg'] }]], { l });
  assert.deepEqual(l.variacoes('2026-10', MES).map((x) => [x.p.nome, x.pct]), [['Arroz', 10], ['Requeijão', 7.4]]);
  // hoje: 22×2 + 16 = 60; antes, nas mesmas embalagens de hoje: 20×2 + 14,90 = 54,90
  assert.deepEqual(l.inflacao('2026-10', MES), { pct: 9.3, n: 2 });
  assert.equal(l.variacaoMenor('2026-10', MES, 'Maionese'), null);
});

test('um mercado só: embalagens de tamanhos diferentes são comparadas no mesmo tamanho', () => {
  const l = loja([['Achocolatado', 1, { 'Assaí': [12, 'Toddy 1kg'], 'Atacadão': [27, 'Toddy 1,8kg'] }], ['Sabão', 1, { 'Assaí': [10, 'Omo 1kg'], 'Atacadão': [15, 'Omo 2L'] }]]);
  l.escolherMercadoCompra(MES, 'Sabão', 'Atacadão');
  const c = l.umMercadoSo([MES]);
  assert.deepEqual([c.mercado.nome, c.n, c.dif], ['Atacadão', 2, 3], '27 ÷ 1,8 = 15 por kg, contra 12');
  assert.equal(l.umMercadoSo([MES]).de, 2);
});

test('tamanho digitado errado (1g no lugar de 1kg) não distorce as comparações', () => {
  const l = loja([['Pipoca', 1, { 'Assaí': [14, 'Yoki 500g'], 'Atacadão': [16, 'Yoki 1g'] }]], { mes: '2026-10' });
  loja([['Pipoca', 1, { 'Atacadão': [16, 'Yoki 1g'] }]], { l });
  assert.equal(l.variacaoMenor('2026-10', MES, 'Pipoca'), null);
});

test('rota sugerida tolera poucos itens sem preço e diz quais faltam', () => {
  const itens = Array.from({ length: 19 }, (_, i) => [`Item ${i}`, 1, { 'Assaí': [10], 'Atacadão': [i ? 11 : 9] }]);
  const l = loja([...itens, ['Lenço', 1, { "Sam's Club": [30] }]]);
  const r = l.sugerirRota(MES);
  assert.equal(r.usados, 3);
  const dois = r.opcoes.find((o) => o.ids.length === 2);
  assert.deepEqual(dois.faltam, [], 'com o mesmo número de mercados, prefere a rota que tem tudo');
  const um = r.opcoes.find((o) => o.ids.length === 1);
  assert.deepEqual([um.ids, um.faltam], [['Assaí'], ['Lenço']]);
  assert.equal(um.extra, 1, 'o que falta entra pelo preço de onde tem, para as rotas serem comparáveis');
  assert.equal(loja([['A', 1, { 'Assaí': [1] }], ['B', 1, { 'Atacadão': [1] }]]).sugerirRota(MES).opcoes.length, 0, 'em lista pequena, falta de um item não é tolerada');
});

// ---------- service worker ----------
async function swAbrir({ fetch, guardado = 'copia' }) {
  const ouvintes = {};
  const cache = { match: async () => (guardado ? new Response(guardado) : undefined), put: async () => {} };
  const ctx = vm.createContext({ self: { addEventListener: (t, f) => { ouvintes[t] = f; } }, caches: { open: async () => cache, keys: async () => [] },
    location: { origin: 'https://cesta.test' }, URL, Response, fetch, setTimeout, clearTimeout, console, Promise });
  vm.runInContext(readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8'), ctx);
  let resp;
  ouvintes.fetch({ request: { url: 'https://cesta.test/', method: 'GET', mode: 'navigate' }, respondWith: (r) => { resp = r; }, waitUntil: () => {} });
  return Promise.race([resp.then((r) => r.text()), new Promise((ok) => setTimeout(() => ok('em branco'), 4000))]);
}

test('sinal fraco: o app abre da cópia do celular quando o servidor não responde', async () => {
  assert.equal(await swAbrir({ fetch: () => new Promise(() => {}) }), 'copia');
});
test('com internet boa a página vem da rede; sem internet, da cópia', async () => {
  assert.equal(await swAbrir({ fetch: async () => new Response('rede') }), 'rede');
  assert.equal(await swAbrir({ fetch: async () => { throw new TypeError('offline'); } }), 'copia');
});
test('sem cópia no celular, espera a rede mesmo demorando', async () => {
  assert.equal(await swAbrir({ guardado: null, fetch: () => new Promise((ok) => setTimeout(() => ok(new Response('rede lenta')), 2800)) }), 'rede lenta');
});

test('versão: todos os arquivos do app estão no service worker e a versão tem novidade', () => {
  const ler = (f) => readFileSync(new URL(`../app/${f}`, import.meta.url), 'utf8');
  const sw = ler('sw.js');
  for (const f of readdirSync(new URL('../app/js', import.meta.url))) assert.ok(sw.includes(`'js/${f}'`), `js/${f} fora de ARQUIVOS (não abre sem internet)`);
  assert.equal(/app\.versao = '([\d.]+)'/.exec(ler('js/app.js'))[1], /versao: '([\d.]+)'/.exec(ler('js/novidades.js'))[1]);
});
