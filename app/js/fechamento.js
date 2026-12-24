// Fechar a compra: quanto saiu de verdade, por mercado e por categoria, contra o planejado. Quem comprou sem anotar o preço anota aqui.

import { app } from './ctx.js';
import { h, fmtRS, fmtN, fmtQ, folha, toast, campoMoeda, icone, precoEtq } from './ui.js';
import { lerExpr, nomeMes, mesDe } from './modelo.js';

// Barras de uma cor só, do maior para o menor
function barras(titulo, linhas, total) {
  return h('div', { class: 'gasto-barras' }, h('span', { class: 'trilho' }, titulo),
    linhas.map((x) => h('div', { class: 'gasto-l' },
      h('span', { class: 'tx' }, x.nome, h('small', null, ` ${x.n} ${x.n === 1 ? 'item' : 'itens'}`)), h('b', { class: 'num' }, fmtRS(x.total)),
      h('div', { class: 'orc-barra' }, h('i', { style: { width: `${total ? (x.total / total) * 100 : 0}%` } })))));
}

export const gastoPorOnde = (g) => [barras('Por mercado', g.porMercado, g.total), barras('Por categoria', g.porCategoria, g.total)];

// "R$ 32,10 a menos que comprar tudo no Assaí" (ou a mais: também vale saber)
export function fraseUmSo(u) {
  if (!u || Math.abs(u.dif) < 0.5) return null;
  return h('span', null, h('b', { class: `num${u.dif > 0 ? ' verde' : ''}` }, fmtRS(Math.abs(u.dif))), ` a ${u.dif > 0 ? 'menos' : 'mais'} que comprar tudo no ${u.mercado.nome}`,
    u.n < u.de ? h('small', null, ` (nos ${u.n} de ${u.de} itens que têm preço lá)`) : null);
}

// Item comprado sem preço (ou com o preço do mês passado): anota aqui, com o mercado
function linhaAnotar(i, refazer) {
  const { loja } = app;
  const preco = h('input', { class: 'entrada num', inputmode: 'decimal', placeholder: i.estimado ? fmtN(i.preco) : 'R$', 'aria-label': `Preço pago em ${i.p.nome}` });
  campoMoeda(preco, () => app.prefs.moeda !== false);
  const merc = h('select', { class: 'entrada', 'aria-label': `Mercado de ${i.p.nome}` }, loja.mercados().map((m) => h('option', { value: m.id, selected: m.id === i.mid }, m.nome)));
  const salvar = () => {
    const v = lerExpr(preco.value) ?? (i.estimado && !preco.value.trim() && merc.value === i.mid ? i.preco : null);
    if (!v) { preco.focus(); return; }
    loja.pagarNoCaixa(i.lista, i.p.id, { mid: merc.value, preco: v });
    refazer();
  };
  preco.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); salvar(); } });
  return h('div', { class: 'anotar' }, h('div', { class: 'tx' }, `${fmtQ(i.p.qtd)}× ${i.p.nome}`, h('small', null, i.estimado ? ` preço de ${nomeMes(i.estimado, true)}, foi esse?` : ' preço de cada um')),
    preco, merc, h('button', { class: 'btn prim', 'aria-label': `Salvar preço de ${i.p.nome}`, onclick: salvar }, icone('check')));
}

export function fecharCompra() {
  const { loja, mes } = app;
  const corpo = h('div');
  const pintar = () => {
    const g = loja.gasto([mes]);
    const falta = [...g.semPreco, ...g.estimados];
    const n = g.comprados + g.faltaram.length;
    const o = loja.orcamento(mes);
    // limite da lista compara com esta lista; o valor do mês, com tudo que já foi comprado no mês
    const sobra = o.valor ? o.valor - (o.tipo === 'lista' ? g.total : loja.gasto(loja.listas(mes)).total) : null;
    corpo.replaceChildren(...[
      h('h2', null, 'Fechar a compra'),
      h('p', { class: 'sub' }, `${loja.nomeLista(mes)} · ${g.comprados} de ${n} itens no carrinho`),
      h('section', { class: 'etq-mes' },
        h('div', { class: 'etq-mes-val' }, h('div', { class: 'etq-mes-valor' }, precoEtq(g.total)), h('span', { class: 'de-valor' }, 'gasto de verdade')),
        g.comOrcado > g.comprados / 2 ? h('div', { class: 'etq-mes-linha' }, h('span', null, `Planejado ${g.comOrcado < g.comprados ? `(${g.comOrcado} de ${g.comprados} itens)` : 'para os mesmos itens'} `, h('b', { class: 'num' }, fmtRS(g.orcado))),
          h('b', { class: `num ${g.difOrcado > 0.004 ? 'var-sobe' : 'verde'}` }, Math.abs(g.difOrcado) < 0.005 ? 'igual' : `${g.difOrcado > 0 ? '+' : '−'}${fmtRS(Math.abs(g.difOrcado))}`)) : null,
        sobra !== null ? h('div', { class: 'etq-mes-linha' }, h('span', null, sobra < 0 ? 'Passou ' : 'Sobraram ', h('b', { class: `num${sobra < 0 ? ' var-sobe' : ''}` }, fmtRS(Math.abs(sobra))), o.tipo === 'lista' ? ' do limite da lista' : ` do valor de ${fmtRS(o.valor)}`)) : null,
        (() => { const f = fraseUmSo(loja.umMercadoSo([mes], { comprados: true })); return f && h('div', { class: 'etq-mes-linha' }, f); })()),
      falta.length ? h('div', { class: 'anotar-lista' }, h('b', null, `Falta anotar o preço de ${falta.length} ${falta.length === 1 ? 'item' : 'itens'}`),
        h('p', { class: 'sub' }, 'Olhe no cupom. O preço também entra na pesquisa do mercado.'),
        falta.map((i) => linhaAnotar(i, () => { pintar(); toast(`${i.p.nome} anotado.`); }))) : null,
      ...(g.porMercado.length ? gastoPorOnde(g) : []),
      g.faltaram.length ? h('p', { class: 'sub' }, `Ficou sem comprar: ${g.faltaram.map((i) => i.p.nome).join(', ')}.`) : null,
      h('p', { class: 'sub' }, 'Esse gasto aparece no Histórico, mês a mês.'),
      h('div', { class: 'acoes lado' },
        h('button', { class: 'btn fantasma', onclick: () => { f.fechar(); app.irAba('historico'); } }, 'Ver o Histórico'),
        h('button', { class: 'btn prim', onclick: () => f.fechar() }, 'Pronto')),
    ].filter(Boolean));
  };
  pintar();
  const f = folha([corpo], { aoFechar: () => app.render() });
}

// Mês fechado = pelo menos metade dos itens da lista foi marcada (antes disso o gasto ainda está pela metade)
export function gastoDoMes(m) {
  const g = app.loja.gasto(app.loja.listas(mesDe(m)));
  return { ...g, fechado: g.comprados > 0 && g.comprados >= g.faltaram.length };
}
