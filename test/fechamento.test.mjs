// 1.17: gasto de verdade ao fechar a compra, comparação com um mercado só e aviso de preço estranho.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Loja } from '../app/js/modelo.js';

const MES = '2026-11';
function loja(itens, m = MES) {
  const l = new Loja();
  l.set('c:c1', { nome: 'Mercearia', ordem: 0 });
  l.set('c:c2', { nome: 'Limpeza', ordem: 1 });
  ['Assaí', 'Atacadão', 'Extra', 'COOP'].forEach((nome, i) => l.set(`m:${nome}`, { nome, ordem: i, arquivado: false }));
  por(l, m, itens);
  return l;
}
function por(l, m, itens) {
  l.set(`mes:${m}`, { criado: 1 });
  for (const [nome, qtd, precos = {}, cat = 'c1'] of itens) {
    l.set(`p:${m}:${nome}`, { nome, cat, qtd, obs: '' });
    for (const [mid, [preco, marca = '']] of Object.entries(precos)) l.set(`r:${m}:${nome}:${mid}`, { preco, marca, auto: false, obs: '' });
  }
}

test('gasto: só o que está no carrinho, por mercado e por categoria, com o que falta anotar', () => {
  const l = loja([
    ['Arroz', 2, { 'Assaí': [20], 'Atacadão': [22] }],
    ['Sabão', 1, { 'Assaí': [12], 'Atacadão': [10] }, 'c2'],
    ['Feijão', 1, { 'Assaí': [8] }],
    ['Palha', 2],
  ]);
  l.marcarCompra(MES, 'Arroz', true);
  l.pagarNoCaixa(MES, 'Sabão', { mid: 'Atacadão', preco: 11 });
  l.marcarCompra(MES, 'Palha', true);
  const g = l.gasto([MES]);
  assert.equal(g.total, 51);
  assert.deepEqual(g.porMercado.map((x) => [x.nome, x.n, x.total]), [['Assaí', 1, 40], ['Atacadão', 1, 11]]);
  assert.deepEqual(g.porCategoria.map((x) => [x.nome, x.total]), [['Mercearia', 40], ['Limpeza', 11]]);
  assert.deepEqual(g.semPreco.map((x) => x.p.nome), ['Palha'], 'comprado, mas ninguém anotou o preço');
  assert.deepEqual(g.faltaram.map((x) => x.p.nome), ['Feijão']);
  assert.equal(g.comprados, 3);
  assert.equal(g.comOrcado, 2);
  assert.equal(g.orcado, 50, 'o planejado dos mesmos itens');
  l.pagarNoCaixa(MES, 'Palha', { mid: 'Extra', preco: 5 });
  assert.equal(l.gasto([MES]).total, 61);
  assert.equal(l.gasto([MES]).semPreco.length, 0);
});

test('gasto: preço do mês passado conta, mas fica marcado para conferir', () => {
  const l = loja([['Arroz', 1, { 'Assaí': [20] }]], '2026-10');
  por(l, MES, [['Arroz', 1]]);
  l.marcarCompra(MES, 'Arroz', true);
  const g = l.gasto([MES]);
  assert.equal(g.total, 20);
  assert.deepEqual(g.estimados.map((x) => x.p.nome), ['Arroz']);
});

test('um mercado só: compara os itens que ele tem, com o tamanho certo', () => {
  const l = loja([
    ['Arroz', 2, { 'Assaí': [20, 'Camil 5kg'], 'Atacadão': [23, 'Camil 5kg'] }],
    ['Toddy', 1, { 'Assaí': [30, 'Toddy 1,8kg'], 'Atacadão': [15, 'Toddy 1kg'] }],
    ['Sabão', 1, { 'Assaí': [12] }],
    ['Sal', 1, { 'Extra': [2] }],
  ]);
  const c = l.umMercadoSo([MES]);
  assert.equal(c.mercado.nome, 'Assaí', 'o que tem mais itens da lista');
  assert.deepEqual([c.n, c.de], [3, 4]);
  // aqui: arroz 40 + toddy 15 (1 kg) + sabão 12; lá: arroz 40 + toddy 30 ÷ 1,8 kg + sabão 12
  assert.equal(c.dif, 1.67);
  l.marcarCompra(MES, 'Sal', true);
  assert.equal(l.umMercadoSo([MES], { comprados: true }), null, 'tudo que foi comprado saiu do mesmo mercado');
});

test('preço estranho: foge dos outros mercados ou do último mês, até alguém dizer que está certo', () => {
  const l = loja([
    ['Refri', 1, { 'Assaí': [1.79, 'Pepsi 1,5L'], 'Atacadão': [7.29, 'Pepsi 1,5L'], 'Extra': [7.69, 'Pepsi 1,5L'] }],
    ['Toddy', 1, { 'Assaí': [30, 'Toddy 1,8kg'], 'Atacadão': [7, 'Toddy 400g'], 'Extra': [20, 'Toddy 1,2kg'] }],
    ['Lenço', 1, { 'Assaí': [0.69] }],
  ]);
  assert.equal(Math.round(l.precoEstranho(MES, 'Refri', 'Assaí').ref * 100) / 100, 7.49);
  assert.equal(l.precoEstranho(MES, 'Refri', 'Atacadão'), null);
  assert.equal(l.precoEstranho(MES, 'Toddy', 'Atacadão'), null, 'embalagem menor não é preço estranho');
  assert.equal(l.precoEstranho(MES, 'Lenço', 'Assaí'), null, 'sem com o que comparar');
  por(l, '2026-12', [['Lenço', 1, { 'Assaí': [6.9] }]]);
  assert.deepEqual(l.precoEstranho('2026-12', 'Lenço', 'Assaí'), { ref: 0.69, base: 'antes' });
  assert.deepEqual(l.estranhos(MES).map((x) => [x.p.nome, x.nome]), [['Refri', 'Assaí']]);
  l.confirmarPreco(MES, 'Refri', 'Assaí');
  assert.equal(l.precoEstranho(MES, 'Refri', 'Assaí'), null);
  l.setPreco(MES, 'Refri', 'Assaí', 0.79);
  assert.ok(l.precoEstranho(MES, 'Refri', 'Assaí'), 'mudou o preço: avisa de novo');
  l.pagarNoCaixa(MES, 'Refri', { mid: 'Assaí', preco: 0.79 });
  assert.equal(l.precoEstranho(MES, 'Refri', 'Assaí'), null, 'visto na gôndola: está certo');
});

test('preço estranho fica fora da inflação e do que mais mudou', () => {
  const precos = (a) => ({ 'Assaí': [a, 'Pepsi 1,5L'], 'Atacadão': [7.2, 'Pepsi 1,5L'], 'Extra': [7.6, 'Pepsi 1,5L'] });
  const l = loja([['Refri', 1, precos(1.79)], ['Arroz', 1, { 'Assaí': [20] }]], '2026-10');
  por(l, MES, [['Refri', 1, precos(5)], ['Arroz', 1, { 'Assaí': [22] }]]);
  assert.deepEqual(l.variacoes('2026-10', MES).map((x) => [x.p.nome, x.pct]), [['Arroz', 10]]);
  assert.equal(l.inflacao('2026-10', MES).pct, 10);
});

test('variação grande demais para ser verdade (preço digitado errado num dos meses) fica de fora', () => {
  const l = loja([['Refri', 1, { 'Assaí': [1.79] }]], '2026-10'); // o único preço de outubro: não há com o que comparar lá
  por(l, MES, [['Refri', 1, { 'Assaí': [7.49], 'Atacadão': [7.29], 'Extra': [4.99] }]]);
  assert.equal(l.variacaoMenor('2026-10', MES, 'Refri'), null);
});

test('idade do preço em dias', () => {
  const l = loja([['Arroz', 1, { 'Assaí': [20] }]]);
  assert.equal(l.idadePreco(MES, 'Arroz', 'Assaí'), 0);
  l.recs.get(`r:${MES}:Arroz:Assaí`).u = Date.now() - 10 * 864e5;
  assert.equal(l.idadePreco(MES, 'Arroz', 'Assaí'), 10);
  assert.equal(l.idadePreco(MES, 'Arroz', 'Extra'), null);
});
