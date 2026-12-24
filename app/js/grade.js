// Vista de planilha (computador): os mercados lado a lado, como no Excel. Mesmos dados e filtros da aba Preços.
// Enter desce para a mesma coluna do próximo produto; Tab anda para a direita.

import { app } from './ctx.js';
import { h, fmtRS, fmtN, fmtQ, lerExpr, campoMoeda, toast, icone } from './ui.js';
import { lerNumero, nomeMes } from './modelo.js';
import { fmtDieta } from './dieta.js';

export const telaLarga = () => matchMedia('(min-width: 900px)').matches;

// grupos: [{ c: categoria, lista: produtos }]
// recolher uma categoria usa a mesma preferência da vista de cartões (prefs.recolhidas); buscando, abre tudo
export function montarGrade(grupos, { aoMudar, editar, abrirTudo = false }) {
  const mercs = app.loja.mercados();
  const cab = h('thead', null,
    h('tr', null, h('th', { rowspan: 2, class: 'g-prod' }, 'Produto'), h('th', { rowspan: 2 }, 'Qtd.'),
      h('th', { rowspan: 2 }, 'Menor preço'), h('th', { rowspan: 2 }, 'Mais barato'), h('th', { rowspan: 2 }, 'Total'),
      mercs.map((m) => h('th', { colspan: 2, class: 'g-merc' }, m.nome))),
    h('tr', null, mercs.map(() => [h('th', { class: 'g-sub' }, 'Preço'), h('th', { class: 'g-sub' }, 'Marca/tam.')])));
  const corpo = h('tbody');
  const recolhidas = new Set(app.prefs.recolhidas || []);
  for (const { c, lista } of grupos) {
    const fechada = recolhidas.has(c.id) && !abrirTudo;
    const alternar = () => {
      const s = new Set(app.prefs.recolhidas || []);
      if (s.has(c.id)) s.delete(c.id); else s.add(c.id);
      app.prefs.recolhidas = [...s]; app.salvarPrefs(); app.render();
    };
    corpo.append(h('tr', { class: 'g-cat' }, h('td', { colspan: 5 + mercs.length * 2 },
      h('button', { class: 'g-cat-bt', 'aria-expanded': String(!fechada), onclick: alternar },
        icone(fechada ? 'chevR' : 'chevD'), c.nome, fechada ? h('small', null, ` · ${lista.length} ${lista.length === 1 ? 'produto' : 'produtos'}`) : null))));
    if (!fechada) for (const p of lista) corpo.append(linha(p, mercs, aoMudar, editar));
  }
  return h('div', { class: 'grade-env' }, h('table', { class: 'grade' }, cab, corpo));
}

function linha(p, mercs, aoMudar, editar) {
  const { loja, mes } = app;
  const tr = h('tr', { dataset: { pid: p.id } });
  const mudou = () => { pintarLinha(tr); aoMudar(); };
  // Enter: mesma coluna, próximo produto (como no Excel)
  const descer = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const coluna = [...tr.parentElement.querySelectorAll(`input[data-col="${e.target.dataset.col}"]`)];
    coluna[coluna.indexOf(e.target) + 1]?.focus();
  };
  const qtd = h('input', {
    class: 'g-in g-qtd num', inputmode: 'decimal', placeholder: '0', dataset: { col: 'q' }, 'aria-label': `Quantidade de ${p.nome}`,
    onfocus: (e) => e.target.select(), onkeydown: descer,
    oninput: (e) => { const v = lerNumero(e.target.value); if (v === null && e.target.value.trim()) return; loja.setQtd(mes, p.id, v); mudou(); },
    onblur: (e) => { e.target.value = fmtQ(loja.produto(mes, p.id)?.qtd); },
  });
  tr._qtd = qtd;
  // o resultado vem antes dos mercados: aparece sem rolar a planilha para o lado
  tr._menor = h('td', { class: 'num g-menor' });
  tr._onde = h('td', { class: 'g-onde' });
  tr._tot = h('td', { class: 'num g-tot' });
  tr._cel = new Map();
  const dq = loja.dietaQtd(mes, p.id);
  const tds = [h('td', { class: 'g-prod' }, h('button', { class: 'g-nome', title: 'Editar produto', onclick: () => editar(p.id) }, p.nome, dq ? h('small', { class: 'g-dieta' }, ` dieta: ${fmtDieta(dq.qtd, dq.unid)}`) : null)), h('td', null, qtd), tr._menor, tr._onde, tr._tot];
  for (const m of mercs) {
    const ant = loja.ultimoPreco(mes, p.id, m.id);
    const preco = h('input', {
      class: 'g-in g-preco num', inputmode: 'decimal', dataset: { col: `p:${m.id}` }, 'aria-label': `Preço de ${p.nome} no ${m.nome}`,
      placeholder: ant ? fmtN(ant.preco) : null, title: ant ? `${nomeMes(ant.mes, true)}: ${fmtRS(ant.preco)}. Tecle = para repetir.` : null,
      onfocus: (e) => e.target.select(),
      onkeydown: (e) => {
        if (e.key === '=' && !e.target.value) { e.preventDefault(); loja.repetirPreco(mes, p.id, m.id); mudou(); e.target.value = fmtN(loja.preco(mes, p.id, m.id)?.preco); return; }
        descer(e);
      },
      oninput: (e) => { const v = lerExpr(e.target.value); if (v === undefined) return; loja.setPreco(mes, p.id, m.id, v); mudou(); },
      onblur: (e) => {
        if (lerExpr(e.target.value) === undefined) toast(`Não entendi o preço “${e.target.value}”. Ficou o anterior.`);
        e.target.value = fmtN(loja.preco(mes, p.id, m.id)?.preco);
        setTimeout(() => pintarLinha(tr));
      },
    });
    campoMoeda(preco, () => app.prefs.moeda !== false);
    const marca = h('input', {
      class: 'g-in g-marca', dataset: { col: `m:${m.id}` }, 'aria-label': `Marca e tamanho de ${p.nome} no ${m.nome}`, onkeydown: descer,
      oninput: (e) => { loja.setMarca(mes, p.id, m.id, e.target.value); e.target.classList.remove('auto'); mudou(); },
    });
    const cel = { preco, marca, td: h('td', { class: 'g-p' }, preco) };
    tr._cel.set(m.id, cel);
    tds.push(cel.td, h('td', { class: 'g-m' }, marca));
  }
  tr.append(...tds);
  pintarLinha(tr);
  return tr;
}

// Recalcula a linha (sem mexer no campo em que a pessoa está digitando)
export function pintarLinha(tr) {
  const { loja, mes } = app;
  const pid = tr.dataset.pid;
  const p = loja.produto(mes, pid);
  if (!p) { tr.remove(); return; }
  const c = loja.calcProduto(mes, pid);
  const ativo = document.activeElement;
  if (ativo !== tr._qtd) tr._qtd.value = fmtQ(p.qtd);
  tr._qtd.classList.toggle('vazia', !p.qtd);
  for (const l of c.linhas) {
    const cel = tr._cel.get(l.mid);
    if (!cel) continue;
    if (ativo !== cel.preco && lerExpr(cel.preco.value) !== l.preco) cel.preco.value = fmtN(l.preco);
    if (ativo !== cel.marca) { cel.marca.value = l.marca; cel.marca.classList.toggle('auto', l.auto); }
    cel.td.classList.toggle('menor', c.baratos.has(l.mid));
    cel.td.classList.toggle('fora-marca', !l.aceita);
    const x = ativo === cel.preco ? null : loja.precoEstranho(mes, pid, l.mid);
    cel.td.classList.toggle('estranho', !!x);
    cel.td.title = x ? `Confira: ${x.base === 'outros' ? 'nos outros mercados sai por volta de' : 'no último mês era'} ${fmtRS(x.ref)}` : l.aceita ? '' : 'Marca que vocês não compram (não entra no menor preço)';
  }
  const e = c.menor === null ? loja.calcProduto(mes, pid, undefined, { estimar: true }) : c; // sem preço no mês: o último, em cinza
  tr.classList.toggle('g-est', !!e.estimado);
  tr._menor.textContent = e.menor !== null ? fmtN(e.menor) : '';
  tr._onde.textContent = e.menor === null ? '' : e.estimado ? `${e.nomeMercMenor}, ${nomeMes(e.estimado, true)}` : `${c.nomeMercMenor}${c.baratos.size > 1 ? ` (+${c.baratos.size - 1})` : ''}`;
  tr._tot.textContent = e.totalMenor !== null ? fmtRS(e.totalMenor) : '';
}
