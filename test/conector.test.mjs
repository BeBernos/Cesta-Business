import test from 'node:test';
import assert from 'node:assert/strict';
import { ferramentas, tratar } from '../worker/conector.js';
import { Loja, MESES } from '../app/js/modelo.js';

function banco() {
  const recs = new Map([
    ['fb:a', { tipo: 'problema', texto: 'total não muda', status: 'novo', resposta: '', quando: 2 }],
    ['fb:b', { tipo: 'ideia', texto: 'modo escuro', status: 'resolvido', resposta: 'feito', quando: 1 }],
  ]);
  return { recs, feedbacks: async () => [...recs].map(([k, v]) => ({ id: k.slice(3), v })), gravar: async (k, v) => recs.set(k, v) };
}
const chamar = async (db, name, args) => JSON.parse((await tratar({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ferramentas(db))).result.content[0].text);

test('conector: initialize e lista de ferramentas', async () => {
  const db = banco();
  const ini = await tratar({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, ferramentas(db));
  assert.equal(ini.result.protocolVersion, '2025-03-26');
  const l = await tratar({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ferramentas(db));
  assert.deepEqual(l.result.tools.map((t) => t.name), ['feedbacks', 'responder_feedback', 'lista_de_compras', 'gravar_precos_online']);
  assert.equal(await tratar({ jsonrpc: '2.0', method: 'notifications/initialized' }, ferramentas(db)), null);
});

test('conector: feedbacks abertos, todos e responder', async () => {
  const db = banco();
  assert.deepEqual((await chamar(db, 'feedbacks', {})).map((f) => f.id), ['a']);
  assert.deepEqual((await chamar(db, 'feedbacks', { todos: true })).map((f) => f.id), ['a', 'b']);
  const r = await tratar({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'responder_feedback', arguments: { id: 'a', status: 'resolvido', resposta: ' Feito na 1.14 ' } } }, ferramentas(db));
  assert.equal(r.result.isError, false);
  assert.deepEqual(db.recs.get('fb:a'), { tipo: 'problema', texto: 'total não muda', status: 'resolvido', resposta: 'Feito na 1.14', quando: 2 });
  const e = await tratar({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'responder_feedback', arguments: { id: 'x', status: 'resolvido' } } }, ferramentas(db));
  assert.equal(e.result.isError, true);
});

test('conector: lista_de_compras (pendentes, todos, outra lista, só leitura)', async () => {
  const l = new Loja();
  l.iniciarPadrao('2026-10');
  l.criarMes('2026-11', {});
  const [atac, assai] = l.mercados();
  const cat = (nome) => l.categorias().find((c) => c.nome === nome).id;
  const arroz = l.addProduto('2026-11', { nome: 'Arroz', cat: cat('Mercearia'), qtd: 2, obs: 'tipo 1' });
  const leite = l.addProduto('2026-11', { nome: 'Leite', cat: cat('Frios, leites e derivados'), qtd: 12 });
  const sabao = l.addProduto('2026-11', { nome: 'Sabão em pó', cat: cat('Bazar e limpeza'), qtd: 1 });
  l.addProduto('2026-11', { nome: 'Sem quantidade', cat: cat('Mercearia') });
  l.setPreco('2026-11', arroz, atac.id, 24.9); l.setMarca('2026-11', arroz, atac.id, 'Camil 5kg');
  l.setPreco('2026-11', arroz, assai.id, 22.5); l.setMarca('2026-11', arroz, assai.id, 'Prato Fino 5kg');
  l.setPreco('2026-11', leite, atac.id, 4.79); l.setMarca('2026-11', leite, atac.id, 'Piracanjuba 1L');
  l.setMarca('2026-11', sabao, assai.id, 'Omo 1,6kg'); // marca anotada, ainda sem preço
  l.setMarcasAceitas(arroz, ['Camil', 'Tio João']);
  l.marcarCompra('2026-11', leite, true);
  const extra = l.criarLista('2026-11', { nome: 'Churrasco' });
  l.setQtd(extra, sabao, 3);
  l.criarMes('2027-01', {}); // mês novo ainda vazio: a lista ativa continua sendo a de novembro
  const antes = JSON.stringify(l.todos());
  const db = { feedbacks: async () => [], gravar: async () => { throw new Error('não deveria gravar'); }, recs: async () => l.todos() };

  const r = await chamar(db, 'lista_de_compras', {});
  assert.equal(r.lista.id, '2026-11');
  assert.deepEqual(r.listas, ['Novembro nº 1', 'Churrasco']);
  assert.equal(r.pendentes, 2); assert.equal(r.comprados, 1);
  assert.deepEqual(r.itens.map((i) => i.nome), ['Sabão em pó', 'Arroz']); // ordem das categorias; leite já comprado
  const a = r.itens[1];
  assert.equal(a.quantidade, 2); assert.equal(a.unidade, 'un'); assert.equal(a.tamanho, '5 kg');
  assert.equal(a.marca, 'Camil 5kg'); assert.equal(a.preco, 24.9); assert.equal(a.mercado, atac.nome); // Prato Fino não é aceita
  assert.deepEqual(a.marcas_aceitas, ['Camil', 'Tio João']);
  // todas as variações por mercado, com o preço por kg (Prato Fino é mais barato, mas não é aceita)
  assert.deepEqual(a.mercados, [
    { mercado: atac.nome, marca: 'Camil 5kg', tamanho: '5 kg', preco: 24.9, preco_por: 4.98, por: 'kg' },
    { mercado: assai.nome, marca: 'Prato Fino 5kg', tamanho: '5 kg', preco: 22.5, preco_por: 4.5, por: 'kg', nao_aceita: true },
  ]);
  assert.equal(a.categoria, 'Mercearia'); assert.equal(a.observacao, 'tipo 1'); assert.equal(a.status, 'pendente');
  assert.match(a.quando, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.equal(r.itens[0].marca, 'Omo 1,6kg'); assert.equal(r.itens[0].tamanho, '1,6 kg'); // sem preço: a marca anotada no produto
  assert.ok(!('preco' in r.itens[0]) && !('mercado' in r.itens[0]) && !('observacao' in r.itens[0])); // campos vazios ficam de fora

  const t = await chamar(db, 'lista_de_compras', { todos: true });
  assert.deepEqual(t.itens.map((i) => [i.nome, i.status]), [['Sabão em pó', 'pendente'], ['Leite', 'comprado'], ['Arroz', 'pendente']]);
  assert.equal(t.itens[1].tamanho, '1 L');

  const c = await chamar(db, 'lista_de_compras', { lista: 'churrasco' });
  assert.equal(c.lista.id, extra);
  assert.deepEqual(c.itens.map((i) => [i.nome, i.quantidade]), [['Sabão em pó', 3]]);
  assert.equal((await chamar(db, 'lista_de_compras', { lista: 'Outubro 2026' })).lista.id, '2026-10');

  const e = await tratar({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'lista_de_compras', arguments: { lista: 'Natal' } } }, ferramentas(db));
  assert.equal(e.result.isError, true);
  assert.match(e.result.content[0].text, /Churrasco/);
  assert.equal(JSON.stringify(l.todos()), antes); // nada mudou

  // lista do mês de hoje criada no mês anterior ("Dezembro" com id 2026-11~…): é ela a lista ativa
  const nomeHoje = MESES[new Date(Date.now() - 3 * 3600_000).getUTCMonth()];
  const doMes = l.criarLista('2026-11', { nome: nomeHoje });
  l.setQtd(doMes, arroz, 1);
  const d = await chamar(db, 'lista_de_compras', {});
  assert.equal(d.lista.id, doMes); assert.equal(d.lista.nome, nomeHoje);
  assert.deepEqual(d.itens.map((i) => i.nome), ['Arroz']);
});

test('conector: lista_de_compras com embalagens diferentes em cada mercado (Toddy 1,2 kg × 1,8 kg)', async () => {
  const l = new Loja();
  l.iniciarPadrao('2026-11');
  const [atac, assai, sams] = l.mercados();
  const cat = l.categorias().find((c) => c.nome === 'Mercearia').id;
  const toddy = l.addProduto('2026-11', { nome: 'Achocolatado', cat, qtd: 1 });
  l.setMarca('2026-11', toddy, atac.id, 'Toddy 1,2kg'); l.setPreco('2026-11', toddy, atac.id, 19.9);
  l.setMarca('2026-11', toddy, assai.id, 'Toddy 1,8kg'); l.setPreco('2026-11', toddy, assai.id, 27.9);
  l.setMarca('2026-11', toddy, sams.id, 'Nescau 2kg'); // anotada, sem preço
  const db = { feedbacks: async () => [], gravar: async () => {}, recs: async () => l.todos() };
  const [i] = (await chamar(db, 'lista_de_compras', { lista: '2026-11' })).itens;
  assert.equal(i.preco, 19.9); assert.equal(i.mercado, atac.nome); assert.equal(i.tamanho, '1,2 kg'); // o mesmo que o app escolhe (menor preço da embalagem)
  assert.deepEqual(i.mercados, [
    { mercado: atac.nome, marca: 'Toddy 1,2kg', tamanho: '1,2 kg', preco: 19.9, preco_por: 16.58, por: 'kg' },
    { mercado: assai.nome, marca: 'Toddy 1,8kg', tamanho: '1,8 kg', preco: 27.9, preco_por: 15.5, por: 'kg' }, // mais barato por kg
    { mercado: sams.nome, marca: 'Nescau 2kg', tamanho: '2 kg' },
  ]);

  // comprado com o preço da gôndola, sem gravar na pesquisa: o preço pago aparece no mercado
  const batata = l.addProduto('2026-11', { nome: 'Batata palha', cat, qtd: 2 });
  l.setMarca('2026-11', batata, assai.id, 'Yoki 105g');
  l.pagarNoCaixa('2026-11', batata, { mid: assai.id, preco: 4.69, atualizarPesquisa: false });
  const b = (await chamar(db, 'lista_de_compras', { lista: '2026-11', todos: true })).itens.find((x) => x.nome === 'Batata palha');
  assert.equal(b.status, 'comprado'); assert.equal(b.preco, 4.69); assert.equal(b.mercado, assai.nome);
  assert.deepEqual(b.mercados.find((m) => m.mercado === assai.nome), { mercado: assai.nome, marca: 'Yoki 105g', tamanho: '105 g', pago: 4.69, preco_por: 44.67, por: 'kg' });
});
