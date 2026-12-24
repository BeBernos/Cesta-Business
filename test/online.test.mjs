// 1.18: o Claude grava preços da internet como proposta (po:); só viram preço do mercado "Online" quando alguém confirma no app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Loja } from '../app/js/modelo.js';
import { ferramentas, listaDeCompras } from '../worker/conector.js';

const MES = '2026-11';
function base() {
  const l = new Loja();
  l.set('c:c1', { nome: 'Mercearia', ordem: 0 });
  l.set('m:a', { nome: 'Assaí', ordem: 0, arquivado: false });
  l.set(`mes:${MES}`, { criado: 1 });
  for (const [pid, nome, qtd] of [['arroz', 'Arroz', 2], ['sal', 'Sal', 1], ['mel', 'Mel', null]]) l.set(`p:${MES}:${pid}`, { nome, cat: 'c1', qtd, obs: '' });
  l.set(`r:${MES}:arroz:a`, { preco: 25, marca: 'Camil 5kg', auto: false, obs: '' });
  return l;
}
// o servidor de mentira grava direto na Loja, como a sincronização faria
const gravar = async (l, args) => ferramentas({ recs: async () => l.todos(), gravar: async (k, v) => l.set(k, v), feedbacks: async () => [] })
  .find((f) => f.name === 'gravar_precos_online').run({ lista: MES, ...args });

test('grava propostas pelo nome do produto e diz o que não entendeu; nada vira preço sozinho', async () => {
  const l = base();
  const r = await gravar(l, { itens: [
    { produto: 'arroz', loja: 'Pão de Açúcar', preco: 22.9, marca: 'Camil 5kg', link: 'https://exemplo.com/arroz' },
    { produto: 'Sal', loja: 'iFood', preco: 3.456, link: 'javascript:alert(1)' },
    { produto: 'Banana', loja: 'iFood', preco: 5 },
    { produto: 'Mel', loja: 'iFood', preco: -1 },
  ] });
  assert.equal(r.gravados, 2);
  assert.deepEqual(r.recusados.map((x) => x.produto), ['Banana', 'Mel']);
  assert.equal(l.get(`po:${MES}:sal`).preco, 3.46);
  assert.equal(l.get(`po:${MES}:sal`).link, undefined, 'só link https');
  assert.equal(l.calcProduto(MES, 'arroz').menor, 25);
  assert.equal(l.mercados().length, 1);
  assert.deepEqual(l.propostasOnline(MES).map((x) => [x.p.nome, x.v.loja, x.v.preco]), [['Arroz', 'Pão de Açúcar', 22.9], ['Sal', 'iFood', 3.46]]);
});

test('confirmar cria o mercado Online uma vez só e o preço passa a valer; descartar só apaga a proposta', async () => {
  const l = base();
  await gravar(l, { itens: [{ produto: 'Arroz', loja: 'Pão de Açúcar', preco: 22.9, marca: 'Camil 5kg' }, { produto: 'Sal', loja: 'iFood', preco: 3 }] });
  const desfazer = l.usarOnline(MES, ['arroz']);
  const online = l.mercados().find((m) => m.nome === 'Online');
  assert.deepEqual([l.preco(MES, 'arroz', online.id).preco, l.preco(MES, 'arroz', online.id).marca, l.preco(MES, 'arroz', online.id).obs], [22.9, 'Camil 5kg', 'Pão de Açúcar']);
  assert.equal(l.calcProduto(MES, 'arroz').menor, 22.9);
  assert.deepEqual(l.propostasOnline(MES).map((x) => x.p.nome), ['Sal']);
  assert.ok(listaDeCompras(l.todos(), { lista: MES }).itens[0].mercados.some((m) => m.mercado === 'Online'));
  desfazer();
  assert.equal(l.propostasOnline(MES).length, 2);
  l.usarOnline(MES, ['arroz']); l.usarOnline(MES, ['sal']);
  assert.equal(l.mercados().filter((m) => m.nome === 'Online').length, 1);
  await gravar(l, { itens: [{ produto: 'Sal', loja: 'iFood', preco: 2 }] });
  l.descartarOnline(MES, ['sal']);
  assert.equal(l.propostasOnline(MES).length, 0);
  assert.equal(l.preco(MES, 'sal', l.mercados().find((m) => m.nome === 'Online').id).preco, 3);
});

test('lista extra: a proposta é do mês; e produto ou mês excluído leva a proposta junto', async () => {
  const l = base();
  const id = l.criarLista(MES, { nome: 'Festa' });
  await gravar(l, { lista: 'Festa', itens: [{ produto: 'Mel', loja: 'iFood', preco: 9 }, { produto: 'Sal', loja: 'iFood', preco: 3 }] });
  assert.equal(l.propostasOnline(id).length, 2);
  l.excluirProduto(MES, 'mel');
  assert.equal(l.get(`po:${MES}:mel`), null);
  l.excluirMes(MES);
  assert.equal(l.get(`po:${MES}:sal`), null);
});
