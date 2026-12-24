// 1.16: começar o mês com as quantidades da última compra de verdade, preço estimado e "mesmo preço".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Loja } from '../app/js/modelo.js';

function base() {
  const l = new Loja();
  l.set('c:c1', { nome: 'Mercearia', ordem: 0 });
  ['Assaí', 'Atacadão'].forEach((nome, i) => l.set(`m:${nome}`, { nome, ordem: i, arquivado: false }));
  return l;
}
function mes(l, m, itens) {
  l.set(`mes:${m}`, { criado: 1, orcamento: 900 });
  for (const [nome, qtd, precos = {}] of itens) {
    l.set(`p:${m}:${nome}`, { nome, cat: 'c1', qtd, obs: '' });
    for (const [mid, [preco, marca = '']] of Object.entries(precos)) l.set(`r:${m}:${nome}:${mid}`, { preco, marca, auto: false, obs: '' });
  }
}
const muitos = (n, qtd = 1) => Array.from({ length: n }, (_, i) => [`Item ${i}`, qtd, { 'Assaí': [10] }]);

test('mês que falta: oferece o mês de hoje com a última compra de verdade como modelo', () => {
  const l = base();
  mes(l, '2026-10', muitos(20, 2));
  mes(l, '2026-11', [...muitos(3), ...muitos(20, null).slice(3), ['Novidade', null]]); // quase vazio: não serve de modelo
  assert.deepEqual(l.mesParaComecar('2026-12'), { mes: '2026-12', de: '2026-10', itens: 20 });
  assert.equal(l.mesParaComecar('2026-11'), null, 'o mês já existe');
  const desfazer = l.comecarMes('2026-12');
  assert.equal(l.produto('2026-12', 'Item 5').qtd, 2);
  assert.ok(l.produto('2026-12', 'Novidade'), 'os produtos vêm do mês mais recente');
  assert.equal(l.preco('2026-12', 'Item 5', 'Assaí'), null, 'preço antigo não vira preço do mês');
  assert.equal(l.valorMes('2026-12'), 900);
  desfazer();
  assert.deepEqual(l.meses(), ['2026-10', '2026-11']);
});

test('modelo do mês: vale a maior lista do mês, menos a da dieta', () => {
  const l = base();
  mes(l, '2026-11', muitos(20, null));
  const id = l.criarLista('2026-11', { nome: 'Compra grande' });
  for (let i = 0; i < 12; i++) l.setQtd(id, `Item ${i}`, 3);
  l.set('l:2026-11~dieta', { nome: 'Dieta', criado: 9, dieta: { de: 'a', ate: 'b' } });
  for (let i = 0; i < 20; i++) l.setQtd('2026-11~dieta', `Item ${i}`, 1);
  assert.deepEqual(l.mesParaComecar('2026-12'), { mes: '2026-12', de: id, itens: 12 });
  l.comecarMes('2026-12');
  assert.equal(l.produto('2026-12', 'Item 3').qtd, 3);
  assert.equal(new Loja().mesParaComecar('2026-12'), null, 'app vazio: boas-vindas cuida');
});

test('preço estimado: item sem preço no mês usa o do mês passado na lista, no total e na rota, marcado como estimado', () => {
  const l = base();
  mes(l, '2026-11', [['Arroz', 2, { 'Assaí': [20, 'Camil 5kg'], 'Atacadão': [22, 'Camil 5kg'] }], ['Feijão', 1, { 'Atacadão': [8] }]]);
  l.comecarMes('2026-12');
  const lc = l.listaCompra('2026-12');
  assert.equal(lc.total, 48);
  assert.equal(lc.semPreco.length, 0);
  const arroz = lc.grupos.flatMap((g) => g.itens).find((i) => i.p.nome === 'Arroz');
  assert.deepEqual([arroz.mid, arroz.preco, arroz.estimado, arroz.marca], ['Assaí', 20, '2026-11', 'Camil 5kg']);
  const o = l.orcamento('2026-12');
  assert.deepEqual([o.planejado, o.estimados, o.semPreco], [48, 2, 0]);
  assert.equal(l.sugerirRota('2026-12').usados, 2);
  assert.equal(l.calcMes('2026-12').totalGeral, 0, 'o histórico e o menor preço do mês só contam preço pesquisado');
  assert.deepEqual(l.variacoes('2026-11', '2026-12'), []);
  // pesquisou em um mercado: a estimativa deste produto sai de cena
  l.setPreco('2026-12', 'Arroz', 'Atacadão', 25);
  const it = l.listaCompra('2026-12').grupos.flatMap((g) => g.itens).find((i) => i.p.nome === 'Arroz');
  assert.deepEqual([it.mid, it.preco, it.estimado], ['Atacadão', 25, undefined]);
});

test('preço estimado: não vale com outro tamanho, nem de mais de 3 meses atrás', () => {
  const l = base();
  mes(l, '2026-07', [['Velho', 1, { 'Assaí': [5] }]]);
  mes(l, '2026-11', [['Arroz', 1, { 'Assaí': [20, 'Camil 5kg'] }], ['Chá', 1, { 'Assaí': [6, 'Leão c/10'] }], ['Velho', 1]]);
  mes(l, '2026-12', [['Arroz', 1, { 'Assaí': [null, 'Camil 1kg'] }], ['Chá', 1, { 'Assaí': [null, 'Leão c/10'] }], ['Velho', 1]]);
  assert.equal(l.ultimoPreco('2026-12', 'Arroz', 'Assaí'), null);
  assert.equal(l.ultimoPreco('2026-12', 'Velho', 'Assaí'), null);
  assert.deepEqual(l.ultimoPreco('2026-12', 'Chá', 'Assaí'), { preco: 6, marca: 'Leão c/10', mes: '2026-11' });
  assert.equal(l.listaCompra('2026-12').semPreco.length, 2);
});

test('mesmo preço: um toque grava o preço do mês passado como pesquisado agora', () => {
  const l = base();
  mes(l, '2026-11', [['Arroz', 1, { 'Assaí': [20, 'Camil 5kg'] }]]);
  mes(l, '2026-12', [['Arroz', 1]]);
  l.repetirPreco('2026-12', 'Arroz', 'Assaí');
  assert.deepEqual([l.preco('2026-12', 'Arroz', 'Assaí').preco, l.preco('2026-12', 'Arroz', 'Assaí').marca], [20, 'Camil 5kg']);
  assert.equal(l.orcamento('2026-12').estimados, 0);
});

test('orçado congelado e item marcado com preço estimado continuam no mercado', () => {
  const l = base();
  mes(l, '2026-11', [['Arroz', 2, { 'Assaí': [20], 'Atacadão': [22] }]]);
  l.comecarMes('2026-12');
  l.marcarCompra('2026-12', 'Arroz', true);
  l.setForaCompra('2026-12', 'Assaí', true);
  assert.equal(l.orcado('2026-12').total, 40);
  const g = l.listaCompra('2026-12').grupos.find((x) => x.mercado.id === 'Assaí');
  assert.equal(g.total, 40);
});

test('mês mais recente criado do zero (sem produtos): os produtos vêm do mês da última compra', () => {
  const l = base();
  mes(l, '2026-10', muitos(20, 2));
  mes(l, '2026-11', []);
  l.comecarMes('2026-12');
  assert.equal(l.produtos('2026-12').filter((p) => p.qtd === 2).length, 20);
});
