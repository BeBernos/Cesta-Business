// Conector do Claude (claude.ai → Configurações → Conectores → Adicionar conector personalizado), no modelo do Pulse e da Mesa:
// endereço secreto (/api/mcp/<token>; o servidor guarda só o sha256), transporte "Streamable HTTP" simples
// (cada POST = uma mensagem JSON-RPC, resposta JSON, sem SSE nem sessão).
// O Claude lê as ideias e problemas que a família manda em Mais → Ideias e marca o que foi feito (a resposta aparece no app),
// lê a lista de compras para comparar preços em mercados online e manda os preços achados para a família conferir (po:).

import { Loja, mesDe, mesDeData, nomeMes, norm, lerTamanho } from '../app/js/modelo.js';

const VERSOES = ['2025-06-18', '2025-03-26', '2024-11-05'];

export const INSTRUCOES = `Este conector é a Cesta, o app de pesquisa de preços de supermercado da família.
1. feedbacks traz as ideias e problemas que a família mandou em Mais → Ideias (os abertos, ou todos com todos=true).
2. Depois que uma mudança for publicada, marque com responder_feedback (status "resolvido" e uma resposta curta e simples, ex.: "feito na versão 1.14"). A resposta aparece no celular na próxima sincronização.
3. lista_de_compras traz a lista de compras da família (só leitura): itens pendentes, quantidade, marca, categoria e os preços pesquisados nos mercados físicos. Esses preços são só referência: o objetivo é achar o menor preço (ex.: em mercados online); item sem preço precisa ser pesquisado do zero.
4. gravar_precos_online manda para o app os preços que você achou na internet; a família confere e confirma na aba Preços.
Fale em português, com linguagem simples.`;

const STATUS = ['novo', 'andamento', 'resolvido'];
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const erro = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const hora = (t) => new Date(t - 3 * 3600_000).toISOString().slice(0, 16).replace('T', ' '); // horário de São Paulo

// "5 kg", "500 g", "1,5 L", "350 ml", "3 un"
function fmtTamanho(t) {
  if (!t) return undefined;
  const n = (x) => String(Math.round(x * 1000) / 1000).replace('.', ',');
  if (t.base === 'kg') return t.qtd < 1 ? `${n(t.qtd * 1000)} g` : `${n(t.qtd)} kg`;
  if (t.base === 'L') return t.qtd < 1 ? `${n(t.qtd * 1000)} ml` : `${n(t.qtd)} L`;
  return `${n(t.qtd)} un`;
}

// Lista pedida pelo nome ou, sem nome, a ativa: a que tem o nome do mês de hoje (horário de SP); senão a nº 1 do mês de hoje ou, vazia, do mês mais recente com itens.
function escolherLista(loja, lista) {
  const meses = loja.meses();
  if (!meses.length) throw new Error('A Cesta ainda não tem nenhuma lista.');
  const todasListas = meses.slice().reverse().flatMap((m) => loja.listas(m)); // mais recentes primeiro
  if (lista !== undefined && lista !== null && String(lista).trim()) {
    const q = norm(lista);
    const nomes = (l) => [norm(l), norm(loja.nomeLista(l)), ...(mesDe(l) === l ? [norm(nomeMes(l))] : [])];
    const id = todasListas.find((l) => nomes(l).includes(q)) || todasListas.find((l) => nomes(l).some((n) => n.includes(q)));
    if (!id) throw new Error(`Lista "${lista}" não encontrada. Listas: ${todasListas.slice(0, 12).map((l) => loja.nomeLista(l)).join(', ')}.`);
    return id;
  }
  const hoje = mesDeData(new Date(Date.now() - 3 * 3600_000));
  const temItens = (l) => loja.produtos(l).some((p) => p.qtd);
  // a família às vezes cria a lista do mês seguinte dentro do mês anterior ("Dezembro" com id 2026-11~…):
  // vale primeiro a lista com itens cujo nome tem o nome do mês de hoje, depois a nº 1 do mês de hoje e, vazia, o mês mais recente com itens
  const nomeHoje = norm(nomeMes(hoje)).split(' ')[0];
  const anterior = mesDeData(new Date(Number(hoje.slice(0, 4)), Number(hoje.slice(5)) - 2, 1));
  return todasListas.find((l) => mesDe(l) >= anterior && temItens(l) && norm(loja.nomeLista(l)).split(/[^a-z]+/).includes(nomeHoje))
    || (temItens(hoje) ? hoje : [...meses].reverse().find(temItens) || (meses.includes(hoje) ? hoje : meses.at(-1)));
}

// Lista de compras montada a partir dos registros do servidor (mesma conta do Modo compra do app: loja.listaCompra)
export function listaDeCompras(recs, { lista, todos = false } = {}) {
  const loja = new Loja();
  loja.carregar(recs);
  const id = escolherLista(loja, lista);
  const lc = loja.listaCompra(id);
  const cats = new Map(loja.categorias().map((c, i) => [c.id, i]));
  const dieta = loja.get(`l:${id}`)?.dietaQtd || {};
  const quando = (k) => { const u = loja.recs.get(k)?.u; return u ? hora(u) : undefined; };
  const itens = [...lc.grupos.flatMap((g) => g.itens), ...lc.semPreco]
    .sort((a, b) => (cats.get(a.p.cat) ?? 99) - (cats.get(b.p.cat) ?? 99) || a.p.nome.localeCompare(b.p.nome, 'pt'));
  const saida = itens.filter((i) => todos === true || !i.ok).map((i) => {
    // cada mercado pode ter outra marca/embalagem e outro preço (ex.: Toddy 1,2 kg num, 1,8 kg noutro): vão todos, com o preço por kg/L/un
    const c = loja.calcProduto(mesDe(id), i.p.id);
    const mercados = c.linhas.filter((l) => l.preco !== null || (l.marca && !l.auto)).map((l) => Object.fromEntries(Object.entries({
      mercado: l.nome, marca: l.marca || undefined, tamanho: fmtTamanho(l.tam),
      preco: l.preco ?? undefined, preco_por: l.porUnid !== null ? Math.round(l.porUnid * 100) / 100 : undefined, por: l.porUnid !== null ? l.tam.base : undefined,
      nao_aceita: l.aceita ? undefined : true,
    }).filter(([, v]) => v !== undefined)));
    // preço visto na gôndola ou cobrado na nota (o app pode não ter gravado na pesquisa): vai no mercado onde foi comprado, como "pago"
    const pago = i.nota?.preco ?? i.pago?.preco;
    if (typeof pago === 'number' && i.mid) {
      const nome = loja.get(`m:${i.mid}`)?.nome;
      let e = mercados.find((x) => x.mercado === nome);
      if (!e) mercados.push(e = { mercado: nome });
      const tam = lerTamanho(i.marca || '');
      e.pago = Math.round(pago * 100) / 100;
      if (e.preco_por === undefined && tam) { e.preco_por = Math.round((pago / tam.qtd) * 100) / 100; e.por = tam.base; }
    }
    // sem preço pesquisado não há mercado escolhido: a 1ª marca anotada (aceita) deste mês e, sem ela, a mais recente dos meses anteriores
    const marca = i.marca || c.linhas.find((l) => l.marca && !l.auto && l.aceita)?.marca || loja.marcasUsadas(i.p.id).find((m) => loja.marcaAceita(i.p.id, m));
    const preco = i.estimado ? undefined : i.nota?.preco ?? i.pago?.preco ?? i.preco; // o preço do mês passado não vai como preço: o item é pesquisado do zero
    const aceitas = loja.get(`mc:${i.p.id}`)?.aceitas;
    const d = dieta[i.p.id];
    const item = {
      nome: i.p.nome,
      quantidade: i.p.qtd,
      unidade: 'un',
      tamanho: fmtTamanho(lerTamanho(marca || '')),
      marca: marca || undefined,
      marcas_aceitas: aceitas?.length ? aceitas : undefined,
      categoria: i.cat?.nome,
      observacao: i.p.obs || undefined,
      status: i.ok ? 'comprado' : 'pendente',
      preco: typeof preco === 'number' ? Math.round(preco * 100) / 100 : undefined,
      preco_mes_passado: i.estimado ? Math.round(i.preco * 100) / 100 : undefined,
      mercado: i.mid && !i.estimado ? loja.get(`m:${i.mid}`)?.nome : undefined,
      nao_achou_em: i.faltou.length ? i.faltou : undefined,
      mercados: mercados.length ? mercados : undefined,
      dieta_pede: d?.qtd ? `${String(d.qtd).replace('.', ',')} ${d.unid}` : undefined,
      quando: quando(mesDe(id) === id ? `p:${id}:${i.p.id}` : `q:${id}:${i.p.id}`),
    };
    return Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined && v !== ''));
  });
  return {
    lista: { id, nome: loja.nomeLista(id) },
    listas: loja.listas(id).map((l) => loja.nomeLista(l)),
    pendentes: itens.filter((i) => !i.ok).length,
    comprados: itens.filter((i) => i.ok).length,
    itens: saida,
  };
}

// Registros que a lista de compras usa (o resto — notas, feedbacks, vínculos — não precisa ser lido)
export const PREFIXOS_LISTA = ['m', 'c', 'mes', 'p', 'r', 'k', 'cm', 'l', 'q', 'oc', 'mc'];

// db: { feedbacks() → [{ id, v }], gravar(k, v), recs() → [{ k, u, v }] } — implementado pelo Durable Object (worker/index.js)
export function ferramentas(db) {
  return [
    {
      name: 'feedbacks',
      title: 'Ideias e problemas',
      description: 'Ideias, problemas e elogios que a família mandou em Mais → Ideias, do mais novo ao mais antigo. Sem argumentos: só os abertos (novo e em andamento).',
      inputSchema: { type: 'object', properties: { todos: { type: 'boolean', description: 'true = inclui os resolvidos.' } } },
      annotations: { readOnlyHint: true },
      run: async (a) => {
        const lista = (await db.feedbacks())
          .filter(({ v }) => a.todos === true || v.status !== 'resolvido')
          .sort((x, y) => (y.v.quando || 0) - (x.v.quando || 0))
          .map(({ id, v }) => ({ id, tipo: v.tipo, status: v.status, texto: v.texto, resposta: v.resposta || '', quando: v.quando ? hora(v.quando) : null,
            versao: v.versao, tela: v.tela, lista: v.lista, aparelho: v.aparelho }));
        return lista.length ? lista : 'Nenhum feedback aberto.';
      },
    },
    {
      name: 'responder_feedback',
      title: 'Responder feedback',
      description: 'Muda a situação de um feedback (novo, andamento, resolvido) e grava uma resposta curta que a família vê no app. Use depois que a mudança for publicada.',
      inputSchema: {
        type: 'object',
        required: ['id', 'status'],
        properties: {
          id: { type: 'string', description: 'O id que veio em feedbacks.' },
          status: { type: 'string', enum: STATUS },
          resposta: { type: 'string', description: 'Resposta curta em linguagem simples, ex.: "Feito na versão 1.14".' },
        },
      },
      annotations: { destructiveHint: false, idempotentHint: true },
      run: async (a) => {
        if (!STATUS.includes(a.status)) throw new Error(`status deve ser ${STATUS.join(', ')}.`);
        const atual = (await db.feedbacks()).find((f) => f.id === a.id);
        if (!atual) throw new Error(`Feedback ${a.id} não encontrado (ou foi apagado).`);
        const v = { ...atual.v, status: a.status, ...(typeof a.resposta === 'string' ? { resposta: a.resposta.trim().slice(0, 500) } : {}) };
        await db.gravar(`fb:${a.id}`, v);
        return `Feedback ${a.id} marcado como "${a.status}". Aparece nos celulares na próxima sincronização.`;
      },
    },
    {
      name: 'lista_de_compras',
      title: 'Lista de compras',
      description: 'Lista de compras da família, só leitura (para comparar preços em mercados online e montar o carrinho). Sem argumentos: só os itens pendentes (ainda não postos no carrinho) da lista ativa: a lista com itens que tem o nome do mês atual (ex.: "Dezembro"), senão a nº 1 do mês atual ou, vazia, a do mês mais recente com itens. ' +
        'Cada item: nome, quantidade (número de embalagens/unidades; tamanho = tamanho de cada embalagem, lido da marca), marca (a da pesquisa no mercado mais barato; sem preço, a última marca anotada no produto), marcas_aceitas (as únicas que a família aceita, se houver), categoria, observacao, status (pendente ou comprado), ' +
        'preco (menor preço pesquisado por embalagem, em R$, nos mercados físicos da rota) e mercado (onde), mercados (cada mercado pesquisado com a sua marca, tamanho, preco e preco_por = R$ por kg, L ou un — use para comparar embalagens de tamanhos diferentes; nao_aceita = marca que a família não compra; pago = preço visto na gôndola ou cobrado na nota nesse mercado), preco_mes_passado (só quando ninguém pesquisou ainda neste mês: o último preço anotado, apenas para ter ideia do valor), nao_achou_em, dieta_pede (quanto a dieta pede, nas listas da dieta) e quando (última mudança do item, horário de São Paulo). ' +
        'Os preços (preco, mercados) são dos mercados físicos onde a família pesquisou: use só como referência para achar um preço menor; item sem preço deve ser pesquisado do zero. ' +
        'O retorno traz também os nomes das listas do mês (listas) e quantos itens estão pendentes e comprados. Campos vazios ficam de fora.',
      inputSchema: {
        type: 'object',
        properties: {
          todos: { type: 'boolean', description: 'true = inclui os itens já comprados (marcados no carrinho).' },
          lista: { type: 'string', description: 'Nome ou id de outra lista (ex.: "Dieta · Dezembro", "Novembro 2026", "2026-11"). Sem ele: a lista ativa.' },
        },
      },
      annotations: { readOnlyHint: true },
      run: async (a) => listaDeCompras(await db.recs(), { lista: a.lista, todos: a.todos === true }),
    },
    {
      name: 'gravar_precos_online',
      title: 'Gravar preços da internet',
      description: 'Manda para o app os preços que você achou na internet (site ou app de mercado). Eles aparecem na aba Preços para a família conferir e só passam a valer, como mercado "Online", depois que alguém confirma. ' +
        'Um preço por produto: o menor que você viu, já da marca aceita; gravar de novo troca o anterior. Mande só preço que você viu na página, nunca estimado, e por embalagem (não o total da quantidade nem o preço por kg).',
      inputSchema: {
        type: 'object',
        required: ['itens'],
        properties: {
          lista: { type: 'string', description: 'A mesma lista usada em lista_de_compras. Sem ela: a lista ativa.' },
          itens: { type: 'array', maxItems: 200, items: {
            type: 'object', required: ['produto', 'loja', 'preco'],
            properties: {
              produto: { type: 'string', description: 'O nome exato que veio em lista_de_compras.' },
              loja: { type: 'string', description: 'Onde viu, ex.: "Pão de Açúcar".' },
              preco: { type: 'number', description: 'Preço de uma embalagem, em R$.' },
              marca: { type: 'string', description: 'Marca e tamanho, ex.: "Camil 5kg".' },
              link: { type: 'string', description: 'Endereço da página do produto (https).' },
            },
          } },
        },
      },
      annotations: { destructiveHint: false, idempotentHint: true },
      run: async (a) => {
        if (!Array.isArray(a.itens) || !a.itens.length || a.itens.length > 200) throw new Error('Mande de 1 a 200 itens.');
        const loja = new Loja();
        loja.carregar(await db.recs());
        const id = escolherLista(loja, a.lista);
        const texto = (x, n) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
        const recusados = [];
        let gravados = 0;
        for (const i of a.itens) {
          const recusar = (motivo) => recusados.push({ produto: texto(i?.produto, 80), motivo });
          const iguais = loja.produtos(id).filter((p) => norm(p.nome) === norm(texto(i?.produto, 200)));
          const naLista = iguais.filter((p) => p.qtd);
          const p = iguais.length === 1 ? iguais[0] : naLista.length === 1 ? naLista[0] : null;
          if (!p) { recusar(iguais.length ? 'há mais de um produto com esse nome' : 'produto não encontrado: use o nome exato de lista_de_compras'); continue; }
          if (typeof i.preco !== 'number' || !(i.preco > 0 && i.preco < 100000)) { recusar('preço inválido'); continue; }
          if (!texto(i.loja, 40)) { recusar('falta a loja'); continue; }
          const link = texto(i.link, 500);
          await db.gravar(`po:${mesDe(id)}:${p.id}`, { loja: texto(i.loja, 40), preco: Math.round(i.preco * 100) / 100, marca: texto(i.marca, 80), quando: Date.now(), ...(/^https:\/\//.test(link) ? { link } : {}) });
          gravados++;
        }
        return { lista: loja.nomeLista(id), gravados, recusados, aviso: gravados ? 'Aparecem na aba Preços para a família confirmar.' : undefined };
      },
    },
  ];
}

export async function tratar(m, fs) {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return erro(m?.id ?? null, -32600, 'Requisição inválida');
  if (m.id === undefined || m.id === null) return null; // notificação: sem resposta
  switch (m.method) {
    case 'initialize':
      return ok(m.id, {
        protocolVersion: VERSOES.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSOES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'cesta', title: 'Cesta', version: '1.0.0' },
        instructions: INSTRUCOES,
      });
    case 'ping':
      return ok(m.id, {});
    case 'tools/list':
      return ok(m.id, { tools: fs.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const f = fs.find((t) => t.name === m.params?.name);
      if (!f) return erro(m.id, -32602, `Ferramenta desconhecida: ${m.params?.name}`);
      try {
        const r = await f.run(m.params.arguments || {});
        return ok(m.id, { content: [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r, null, 1) }], isError: false });
      } catch (e) {
        return ok(m.id, { content: [{ type: 'text', text: e.message }], isError: true });
      }
    }
    default:
      return erro(m.id, -32601, `Método não suportado: ${m.method}`);
  }
}

// POST /api/mcp/<token> já autorizado: uma mensagem ou um lote JSON-RPC
export async function responder(req, db) {
  if (req.method === 'DELETE') return new Response(null, { status: 204 });
  if (req.method !== 'POST') return new Response('Conector da Cesta para o Claude: use POST.', { status: 405, headers: { allow: 'POST, DELETE' } });
  let msg;
  try { msg = await req.json(); } catch { return Response.json(erro(null, -32700, 'JSON inválido'), { status: 400 }); }
  const fs = ferramentas(db);
  const lote = Array.isArray(msg);
  const respostas = [];
  for (const um of lote ? msg : [msg]) { const r = await tratar(um, fs); if (r) respostas.push(r); }
  if (!respostas.length) return new Response(null, { status: 202 });
  return Response.json(lote ? respostas : respostas[0], { headers: { 'cache-control': 'no-store' } });
}
