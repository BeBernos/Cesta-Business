// Histórico: a história do mês (gasto, inflação do carrinho, o que mudou) e o preço de um produto
// ao longo dos meses, por mercado (etiquetas de cada mês, gráfico e tabela).

import { app } from './ctx.js';
import { h, fmtRS, fmtN, icone, precoEtq } from './ui.js';
import { norm, nomeMes, mesDe } from './modelo.js';
import { gastoDoMes, gastoPorOnde, fraseUmSo } from './fechamento.js';

const CORES = ['#60a5fa', '#f472b6', '#fb923c', '#a78bfa', '#22d3ee', '#f87171', '#e879f9', '#facc15', '#94a3b8'];
const SVG = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...filhos) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const f of filhos) el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  return el;
};

let escolhido = null;
let termo = '';

export function abrirHistorico(pid) { escolhido = pid; }

export function telaHistorico(topo, tela) {
  const { loja } = app;
  topo.append(h('div', { class: 'linha-topo' }, h('b', { class: 'titulo-topo' }, 'Histórico'), h('div', { class: 'espaco' }), app.seloSinc()));
  const meses = loja.meses();
  historia(tela, meses);
  const mercs = loja.mercados({ todos: true });
  const cor = (mid) => CORES[Math.max(0, mercs.findIndex((m) => m.id === mid)) % CORES.length];

  // ---- escolher produto ----
  const linhagens = loja.linhagens();
  const resultados = h('div', { class: 'opcoes' });
  const busca = h('input', { class: 'entrada', type: 'search', placeholder: 'Buscar produto (ex.: leite)', value: termo,
    oninput: (e) => { termo = e.target.value; pintarResultados(); } });
  function pintarResultados() {
    const t = norm(termo);
    if (!t) { resultados.replaceChildren(); return; }
    const achados = linhagens.filter((l) => norm(l.nome).includes(t)).slice(0, 8);
    resultados.replaceChildren(...achados.map((l) => h('button', { class: `opcao${l.id === escolhido ? ' atual' : ''}`, onclick: () => { escolhido = l.id; termo = ''; app.render(); } },
      h('span', { class: 'ic' }, icone('tag')), h('span', { class: 'tx' }, l.nome, h('small', null, loja.categorias().find((c) => c.id === l.cat)?.nome || '')))));
    if (!achados.length) resultados.replaceChildren(h('p', { class: 'sub' }, 'Nenhum produto com esse nome.'));
  }
  pintarResultados();
  tela.append(h('div', { class: 'secao' }, h('h3', { class: 'trilho' }, 'Preço de um produto'), h('p', { class: 'sub' }, 'Veja como o preço mudou mês a mês em cada mercado.'), busca, h('div', { style: { height: '8px' } }), resultados));

  if (escolhido && linhagens.some((l) => l.id === escolhido)) {
    const l = linhagens.find((x) => x.id === escolhido);
    const hist = loja.historico(escolhido);
    const sec = h('div', { class: 'secao' }, h('h3', { class: 'trilho' }, l.nome));
    if (!hist.series.length) {
      sec.append(h('p', { class: 'sub' }, 'Ainda não há preços deste produto em nenhum mês.'));
    } else {
      const comDados = hist.meses.map((m, i) => i).filter((i) => hist.series.some((se) => se.pontos[i] !== null));
      const ini = comDados[0], fim = comDados[comDados.length - 1];
      const rot = hist.meses.slice(ini, fim + 1);
      const series = hist.series.map((se) => ({ nome: se.mercado.nome + (se.mercado.arquivado ? ' (arquivado)' : ''), cor: cor(se.mercado.id), pontos: se.pontos.slice(ini, fim + 1) }));
      const menores = hist.menores.slice(ini, fim + 1);
      const valid = menores.map((v, i) => [v, i]).filter(([v]) => v !== null);
      if (valid.length >= 2) {
        const [, ia] = valid[valid.length - 2], [b, ib] = valid[valid.length - 1];
        const pct = loja.variacaoMenor(rot[ia], rot[ib], escolhido);
        sec.append(h('p', { class: 'sub' }, 'Menor preço: ', h('b', { class: 'num' }, fmtRS(b)), ' · ',
          pct === null ? `não dá para comparar com ${nomeMes(rot[ia], true)} (outra embalagem ou preço a conferir)`
            : h('span', { class: pct > 0.5 ? 'var-sobe' : pct < -0.5 ? 'var-desce' : '' }, pct ? icone(pct > 0 ? 'up' : 'down') : '= ', `${Math.abs(pct).toFixed(1).replace('.', ',')}% desde ${nomeMes(rot[ia], true)}, no mesmo tamanho`)));
      }
      // as etiquetas de cada mês (menor preço), a mais recente destacada
      sec.append(h('div', { class: 'etq-meses' }, rot.slice(-6).map((m, i, arr) => {
        const v = menores[rot.indexOf(m)];
        const ultimo = i === arr.length - 1;
        return h('div', { class: `mini-etq${ultimo ? ' atual' : ''}${ultimo && i && loja.variacaoMenor(arr[i - 1], m, escolhido) > 0 ? ' subiu' : ''}` },
          h('small', { class: 'trilho' }, nomeMes(m, true)), precoEtq(v, { cifrao: false }));
      })));
      sec.append(graficoLinhas(rot.map((m) => nomeMes(m, true)), series),
        h('div', { class: 'legenda' }, series.map((se) => h('span', null, h('i', { style: { background: se.cor } }), se.nome))));
      const tabela = h('table', { class: 'tabela num' },
        h('thead', null, h('tr', null, h('th', null, 'Mês'), series.map((se) => h('th', null, se.nome.split(' ')[0])))),
        h('tbody', null, rot.map((m, i) => h('tr', null, h('td', null, nomeMes(m, true)),
          series.map((se) => h('td', { class: se.pontos[i] !== null && menores[i] !== null && Math.abs(se.pontos[i] - menores[i]) < 0.0005 ? 'menor' : '' }, se.pontos[i] === null ? '—' : fmtN(se.pontos[i])))))));
      sec.append(h('div', { class: 'rolavel' }, tabela));
    }
    tela.append(sec);
  }

  // ---- gasto por mês ----
  // mês com a compra marcada: o gasto de verdade; os outros: quanto daria no menor preço (soma das listas do mês)
  const totais = meses.map((m) => {
    const g = gastoDoMes(m);
    return { m, gasto: g.fechado ? g.total : null, menor: loja.listas(m).reduce((t, l) => t + loja.calcMes(l).totalGeral, 0) };
  }).filter((t) => t.gasto || t.menor);
  const sec2 = h('div', { class: 'secao' }, h('h3', { class: 'trilho' }, 'Gasto por mês'),
    h('p', { class: 'sub' }, 'Barra cheia: o que foi gasto. Barra clara: mês sem a compra marcada, quanto daria no menor preço.'));
  if (totais.length) {
    sec2.append(graficoBarras(totais.map((t) => nomeMes(t.m, true)), totais.map((t) => t.gasto ?? t.menor), totais.findIndex((t) => t.m === mesDe(app.mes)), totais.map((t) => t.gasto !== null)));
    sec2.append(h('div', { class: 'rolavel' }, h('table', { class: 'tabela num' },
      h('thead', null, h('tr', null, h('th', null, 'Mês'), h('th', null, 'Gasto'), h('th', null, 'Menor preço'), h('th', null, 'Valor'))),
      h('tbody', null, totais.map((t) => {
        const v = loja.valorMes(t.m);
        return h('tr', null, h('td', null, nomeMes(t.m, true)), h('td', { class: v && t.gasto > v ? 'var-sobe' : '' }, t.gasto === null ? '—' : fmtRS(t.gasto)),
          h('td', null, t.menor ? fmtRS(t.menor) : '—'), h('td', null, v ? fmtRS(v) : '—'));
      })))));
  } else sec2.append(h('p', { class: 'sub' }, 'Ainda não há meses com preços e quantidades.'));
  tela.append(sec2);
}

// A história: quanto gastaram e onde, a inflação do carrinho e o que mais mudou
function historia(tela, meses) {
  const { loja } = app;
  const atual = mesDe(app.mes);
  const anteriores = meses.filter((m) => m < atual);
  const g = gastoDoMes(atual);
  const nomeAtual = nomeMes(atual).split(' ')[0].toLowerCase();
  const v = loja.valorMes(atual);
  const umSo = fraseUmSo(loja.umMercadoSo(loja.listas(atual), { comprados: g.comprados > 0 }));
  const blocos = [h('section', { class: 'etq-mes' },
    h('div', { class: 'etq-mes-val' }, h('div', { class: 'etq-mes-valor' }, precoEtq(g.comprados ? g.total : loja.orcamentoMes(atual).planejado)),
      h('span', { class: 'de-valor' }, g.comprados ? `gasto em ${nomeAtual}` : `planejado para ${nomeAtual}`)),
    g.comprados ? h('div', { class: 'etq-mes-linha' }, h('span', null, `${g.comprados} de ${g.comprados + g.faltaram.length} itens comprados`),
      v ? h('span', null, `valor do mês `, h('b', { class: 'num' }, fmtRS(v))) : null) : null,
    umSo ? h('div', { class: 'etq-mes-linha' }, umSo) : null,
    g.semPreco.length ? h('div', { class: 'etq-mes-linha' }, h('span', null, `${g.semPreco.length} ${g.semPreco.length === 1 ? 'item comprado' : 'itens comprados'} sem preço: anote em Compra, “Fechar a compra”.`)) : null)];
  if (g.porMercado.length) blocos.push(...gastoPorOnde(g));
  const base = anteriores.slice(-3)[0];
  const inf = base ? loja.inflacao(base, atual) : null;
  if (inf) {
    blocos.push(h('div', { class: 'faixa-hist' }, h('span', { class: 'trilho' }, 'Inflação do carrinho de vocês'),
      h('b', { class: `num ${inf.pct > 0 ? 'var-sobe' : 'var-desce'}` }, `${inf.pct > 0 ? '+' : ''}${fmtN(inf.pct).replace(/0$/, '')}%`)),
      h('p', { class: 'sub hist-sub' }, `Os mesmos ${inf.n} produtos, por kg, litro ou unidade, ${nomeMes(base).split(' ')[0].toLowerCase()} → ${nomeMes(atual).split(' ')[0].toLowerCase()}, no menor preço de cada mês.`));
  }
  const ant = anteriores.at(-1);
  if (ant) {
    const v = loja.variacoes(ant, atual).filter((x) => Math.abs(x.pct) >= 3);
    const subiram = v.filter((x) => x.pct > 0).slice(0, 3), baixaram = v.filter((x) => x.pct < 0).slice(-2).reverse();
    if (subiram.length || baixaram.length) {
      const botao = (x) => h('button', { class: 'mudou', onclick: () => { escolhido = x.p.id; app.render(); } },
        h('span', null, x.p.nome), h('b', { class: `num ${x.pct > 0 ? 'var-sobe' : 'var-desce'}` }, icone(x.pct > 0 ? 'up' : 'down'), `${fmtN(Math.abs(x.pct)).replace(/,?0+$/, '')}%`));
      blocos.push(h('div', { class: 'faixa-hist' }, h('span', { class: 'trilho' }, `O que mais mudou desde ${nomeMes(ant).split(' ')[0].toLowerCase()}`)),
        h('div', { class: 'lista-mudou' }, subiram.map(botao),
          subiram.length ? null : h('p', { class: 'nada-mudou' }, 'Nada subiu 3% ou mais.'),
          baixaram.map(botao),
          baixaram.length ? null : h('p', { class: 'nada-mudou' }, 'Nada baixou 3% ou mais.')));
    }
  }
  tela.append(...blocos);
}

function escala(min, max) {
  if (min === max) { min = min * 0.9; max = max * 1.1 || 1; }
  const pad = (max - min) * 0.12;
  return [Math.max(0, min - pad), max + pad];
}

function graficoLinhas(rotulos, series) {
  const W = 360, H = 220, L = 46, R = 24, T = 12, B = 26;
  const vals = series.flatMap((se) => se.pontos.filter((v) => v !== null));
  const [y0, y1] = escala(Math.min(...vals), Math.max(...vals));
  const n = rotulos.length;
  const x = (i) => (n === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const y = (v) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'grafico', role: 'img', 'aria-label': 'Gráfico do preço por mês' });
  for (let k = 0; k <= 4; k++) {
    const v = y0 + ((y1 - y0) * k) / 4;
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grade' }), s('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, fmtN(v)));
  }
  rotulos.forEach((r, i) => svg.append(s('text', { x: x(i), y: H - 8, 'text-anchor': 'middle' }, r)));
  for (const se of series) {
    let d = '';
    se.pontos.forEach((v, i) => { if (v === null) return; d += `${d && se.pontos[i - 1] !== null && i > 0 ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
    svg.append(s('path', { d, fill: 'none', stroke: se.cor, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    se.pontos.forEach((v, i) => { if (v !== null) svg.append(s('circle', { cx: x(i), cy: y(v), r: 4, fill: se.cor }, s('title', {}, `${se.nome} · ${rotulos[i]}: ${fmtRS(v)}`))); });
  }
  return svg;
}

// Passo "redondo" para o eixo (1, 2, 2,5 ou 5 × 10ⁿ)
function passoRedondo(v) {
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((x) => x >= v);
}

function graficoBarras(rotulos, valores, destaque, cheias) {
  const W = 360, H = 200, L = 52, R = 10, T = 18, B = 26;
  const passoY = passoRedondo(Math.max(...valores) / 4);
  const max = passoY * Math.ceil((Math.max(...valores) * 1.08) / passoY);
  const n = valores.length;
  const passo = (W - L - R) / n;
  const bw = Math.min(42, passo * 0.62);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'grafico', role: 'img', 'aria-label': 'Total por mês' });
  for (let v = 0; v <= max + 0.001; v += passoY) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grade' }), s('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, fmtN(v).replace(/,00$/, '')));
  }
  valores.forEach((v, i) => {
    const cx = L + passo * i + passo / 2;
    const atual = i === destaque;
    svg.append(s('rect', { x: cx - bw / 2, y: y(v), width: bw, height: y(0) - y(v), rx: 6, fill: 'var(--petroleo)', 'fill-opacity': cheias[i] ? 1 : 0.35 }, s('title', {}, `${rotulos[i]}: ${fmtRS(v)}`)),
      s('text', { x: cx, y: H - 8, 'text-anchor': 'middle', style: atual ? 'fill: var(--texto); font-weight: 750' : '' }, rotulos[i]),
      s('text', { x: cx, y: y(v) - 5, 'text-anchor': 'middle', style: 'fill: var(--texto); font-weight: 700; font-size: 10px' }, Math.round(v)));
  });
  return svg;
}
