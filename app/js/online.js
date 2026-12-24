// Preços da internet que o Claude achou (po:): a família confere aqui e só então eles valem, como mercado "Online".

import { app } from './ctx.js';
import { h, fmtRS, folha, toast, icone } from './ui.js';
import { lerTamanho } from './modelo.js';

export function bannerOnline() {
  const { loja, mes } = app;
  const n = loja.propostasOnline(mes).length;
  if (!n) return null;
  return h('div', { class: 'banner-repetir banner-online' },
    h('div', null, h('b', null, `${n} ${n === 1 ? 'preço da internet' : 'preços da internet'} para conferir`),
      h('small', null, 'Achados pelo Claude. Só passam a valer depois que vocês confirmarem.')),
    h('button', { class: 'btn prim', onclick: conferir }, 'Conferir'));
}

// Sem o tamanho não dá para saber se é a mesma embalagem: não vem marcado
const semTamanho = (p, v) => {
  const c = app.loja.calcProduto(app.mes, p.id);
  return !!c.linhas.find((x) => x.mid === c.mercMenor)?.tam && !lerTamanho(v.marca || '');
};

// "R$ 2,10 a menos que no Atacadão", no mesmo tamanho quando dá para comparar por kg/L/un
function comparar(p, v) {
  const c = app.loja.calcProduto(app.mes, p.id);
  const l = c.linhas.find((x) => x.mid === c.mercMenor);
  if (!l) return 'vocês ainda não têm preço deste mês';
  const t = lerTamanho(v.marca || '');
  if (semTamanho(p, v)) return 'tamanho não informado: veja na loja antes de usar';
  if (t && l.tam && t.base === l.tam.base && t.qtd !== l.tam.qtd) return `${fmtRS(v.preco / t.qtd)}/${t.base}, contra ${fmtRS(l.porUnid)}/${t.base} no ${l.nome}`;
  const dif = v.preco - l.preco;
  return Math.abs(dif) < 0.005 ? `igual ao ${l.nome}` : `${fmtRS(Math.abs(dif))} a ${dif < 0 ? 'menos' : 'mais'} que no ${l.nome} (${fmtRS(l.preco)}${l.marca ? `, ${l.marca}` : ''})`;
}

function conferir() {
  const { loja, mes } = app;
  const lista = loja.propostasOnline(mes);
  const sel = new Set(lista.filter(({ p, v }) => loja.marcaAceita(p.id, v.marca) && !semTamanho(p, v)).map(({ p }) => p.id));
  const usar = h('button', { class: 'btn prim', onclick: () => fim(() => loja.usarOnline(mes, [...sel]), `${sel.size} ${sel.size === 1 ? 'preço confirmado' : 'preços confirmados'} no mercado Online.`) });
  const pintar = () => { usar.disabled = !sel.size; usar.textContent = `Usar ${sel.size} ${sel.size === 1 ? 'marcado' : 'marcados'}`; };
  const fim = (fn, texto) => {
    const desfazer = fn();
    f.fechar();
    app.render();
    toast(texto, { acao: { rotulo: 'Desfazer', fn: () => { desfazer(); app.render(); } } });
  };
  const f = folha([
    h('h2', null, 'Preços da internet'),
    h('p', { class: 'sub' }, 'Desmarque o que não serve. O frete não está incluído.'),
    h('div', { class: 'lista-ed' }, lista.map(({ p, v }) => h('label', { class: 'item-ed prop-online' },
      h('input', { type: 'checkbox', checked: sel.has(p.id), onchange: (e) => { if (e.target.checked) sel.add(p.id); else sel.delete(p.id); pintar(); } }),
      h('span', { class: 'tx' }, h('b', null, p.nome), h('small', null, [v.marca, v.loja, new Date(v.quando).toLocaleDateString('pt-BR')].filter(Boolean).join(' · ')),
        h('small', null, loja.marcaAceita(p.id, v.marca) ? comparar(p, v) : 'marca que vocês não compram'),
        /^https:\/\//.test(v.link || '') ? h('a', { href: v.link, target: '_blank', rel: 'noopener noreferrer' }, 'Ver na loja') : null),
      h('b', { class: 'num' }, fmtRS(v.preco))))),
    h('div', { class: 'acoes lado' },
      h('button', { class: 'btn fantasma', onclick: () => fim(() => loja.descartarOnline(mes, lista.map(({ p }) => p.id)), 'Preços da internet descartados.') }, icone('x'), 'Descartar todos'),
      usar),
  ]);
  pintar();
}
