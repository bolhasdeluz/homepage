import { ehAdmin } from '../_lib/admin-auth.js';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Password',
  'Content-Type': 'application/json',
};


// ── FONTE ÚNICA ───────────────────────────────────────────────────
// Antes, Tesouraria, Relatório Anual e Meus Pagamentos tinham cada um sua
// própria cópia desta lista — e elas saíam de sincronia (foi o que causou o
// card de Meus Pagamentos mostrar 92% enquanto a Tesouraria mostrava 100%).
// Agora é só aqui: as três páginas buscam o resultado deste endpoint em vez
// de guardar a lista no próprio HTML.
//
// A lista em si (quem conta, desde quando, até quando) mora no KV, editável
// pela tela de admin "Gerenciar Membros" — estes valores abaixo são só o
// ponto de partida, usado uma única vez se ninguém nunca editou nada ainda.
const MEMBROS_CONFIG_KEY = 'membros_config';
const MEMBROS_TODOS_BASE = ['Ness','Thali','Jaque','Tassi','Brenda','Anne','Vitória','Manu','Juliana','Gabi','Márcia','Nicole','Stephani','Luana','Mikael','Miguel'];
// Membros que saíram da casa, com o mês (YYYY-MM) a partir do qual não contam mais
const MEMBROS_SAIDA_BASE = { 'Juliana': '2026-07', 'Ness': '2026-07', 'Mikael': '2026-04', 'Miguel': '2026-02' };
// mês (YYYY-MM) a partir do qual cada uma passou a contar — só precisa entrada
// pra quem entrou depois do começo do histórico (ex-membros cadastradas aqui
// só pra contar certinho em anos passados)
const MEMBROS_ENTRADA_BASE = { 'Miguel': '2025-07' };
// cargos "de casa" que contam como membro pagante da Tesouraria — mesma
// escada usada no Quadro das Filhas, menos Mãe da Casa (ela não paga
// mensalidade pra própria casa)
const MEMBROS_CARGOS_PERMITIDOS = ['Curumim', 'Tamoio', 'Naurú', 'Cacique', 'Cambona'];

function vinculoNormalizar(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

async function configObter(KV) {
  const salvo = await KV.get(MEMBROS_CONFIG_KEY, { type: 'json' });
  if (salvo && Array.isArray(salvo.membrosTodos)) {
    return {
      membrosTodos: salvo.membrosTodos,
      membrosSaida: salvo.membrosSaida || {},
      membrosEntrada: salvo.membrosEntrada || {},
    };
  }
  // ninguém editou ainda — parte da lista histórica
  return {
    membrosTodos: MEMBROS_TODOS_BASE.slice(),
    membrosSaida: Object.assign({}, MEMBROS_SAIDA_BASE),
    membrosEntrada: Object.assign({}, MEMBROS_ENTRADA_BASE),
  };
}

// mesmo índice de e-mails mantido por perfil.js — evita cair no list(), que
// no plano Free do Cloudflare tem uma cota do dia bem mais baixa que get/put
// (é por conta inteira, compartilhada com todos os outros projetos)
const PERFIL_INDICE_KEY = 'perfil:_index';

async function perfilIndiceObter(KV) {
  const indice = await KV.get(PERFIL_INDICE_KEY, { type: 'json' });
  if (indice) return indice;
  const list = await KV.list({ prefix: 'perfil:' });
  const emails = list.keys.map(k => k.name.slice('perfil:'.length)).filter(e => e !== '_index');
  await KV.put(PERFIL_INDICE_KEY, JSON.stringify(emails));
  return emails;
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (request.method === 'POST') {
    if (!(await ehAdmin(request, env))) {
      return new Response(JSON.stringify({ erro: 'Não autorizado' }), { status: 401, headers: CORS });
    }
    const body = await request.json();
    if (!Array.isArray(body.membrosTodos)) {
      return new Response(JSON.stringify({ erro: 'membrosTodos precisa ser uma lista' }), { status: 400, headers: CORS });
    }
    const config = {
      membrosTodos: body.membrosTodos.map(String).map(s => s.trim()).filter(Boolean),
      membrosSaida: body.membrosSaida && typeof body.membrosSaida === 'object' ? body.membrosSaida : {},
      membrosEntrada: body.membrosEntrada && typeof body.membrosEntrada === 'object' ? body.membrosEntrada : {},
    };
    await env.MENU_DATA.put(MEMBROS_CONFIG_KEY, JSON.stringify(config));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: CORS });
  }

  if (request.method !== 'GET') {
    return new Response('Method not allowed', { status: 405, headers: CORS });
  }

  const config = await configObter(env.MENU_DATA);
  const membrosTodos = config.membrosTodos.slice();
  const membrosEntrada = Object.assign({}, config.membrosEntrada);
  const membrosSaida = Object.assign({}, config.membrosSaida);
  const membrosIsentos = {};

  // completa com quem tem cargo de casa no cadastro de perfis e ainda não
  // está na lista base (ex.: alguém que acabou de entrar), marca quem está
  // isenta de mensalidade e pega a data de entrada registrada no perfil —
  // mesma lógica que antes vivia duplicada em cada página
  try {
    const emails = await perfilIndiceObter(env.MENU_DATA);
    const perfis = (await Promise.all(emails.map(async (email) => {
      const val = await env.MENU_DATA.get('perfil:' + email);
      return val ? JSON.parse(val) : null;
    }))).filter(Boolean);

    perfis
      .filter((p) => p && p.nome && p.ativo !== false && !p.isento && MEMBROS_CARGOS_PERMITIDOS.indexOf(p.cargo) !== -1)
      .forEach((p) => {
        const normalizado = vinculoNormalizar(p.nome);
        const jaTemAlguem = membrosTodos.some((m) => normalizado.indexOf(vinculoNormalizar(m)) !== -1);
        if (jaTemAlguem) return;
        const apelido = p.nome.trim().split(' ')[0];
        if (membrosTodos.indexOf(apelido) !== -1) return;
        membrosTodos.push(apelido);
      });

    perfis
      .filter((p) => p && p.nome && p.isento)
      .forEach((p) => {
        const normalizado = vinculoNormalizar(p.nome);
        const membro = membrosTodos.find((m) => normalizado.indexOf(vinculoNormalizar(m)) !== -1);
        if (membro) membrosIsentos[membro] = true;
      });

    perfis
      .filter((p) => p && p.nome && p.historia && p.historia.data_entrada)
      .forEach((p) => {
        const normalizado = vinculoNormalizar(p.nome);
        const membro = membrosTodos.find((m) => normalizado.indexOf(vinculoNormalizar(m)) !== -1);
        // só preenche com a data do perfil se a admin ainda não configurou
        // nada em Gerenciar Membros — um ajuste manual (ex.: adiar o início
        // da cobrança de quem é nova na casa) não pode ser sobrescrito pela
        // data de entrada espiritual registrada na ficha, senão a tela de
        // Gerenciar Membros não serve pra nada
        if (membro && config.membrosEntrada[membro] === undefined) membrosEntrada[membro] = p.historia.data_entrada.slice(0, 7);
      });

    // mesma ideia pra saída: perfil marcado como inativo, com data de saída
    // registrada na ficha, conta pra Tesouraria a partir do mês SEGUINTE ao
    // da saída (quem saiu dia 28/11 ainda contava em novembro — só deixa de
    // contar em diante) — só preenche se a admin não tiver configurado nada
    // na mão em Gerenciar Membros, mesma regra de prioridade da entrada.
    // Esse cruzamento faltava antes: desativar o perfil não refletia na
    // Tesouraria/Relatório Anual, que seguiam cobrando mensalidade de quem
    // já tinha saído até alguém lembrar de editar Gerenciar Membros também.
    perfis
      .filter((p) => p && p.nome && p.ativo === false && p.historia && p.historia.data_saida)
      .forEach((p) => {
        const normalizado = vinculoNormalizar(p.nome);
        const membro = membrosTodos.find((m) => normalizado.indexOf(vinculoNormalizar(m)) !== -1);
        if (!membro || config.membrosSaida[membro] !== undefined) return;
        const [ano, mes] = p.historia.data_saida.slice(0, 7).split('-').map(Number);
        const proximoMes = new Date(ano, mes, 1); // mes (1-indexado) vira o mês seguinte em Date (0-indexado)
        membrosSaida[membro] = proximoMes.getFullYear() + '-' + String(proximoMes.getMonth() + 1).padStart(2, '0');
      });
  } catch (e) {
    // sem acesso ao cadastro de perfis agora — segue só com a lista configurada
  }

  const resultado = {
    membrosTodos,
    membrosSaida,
    membrosEntrada,
    membrosIsentos,
    membrosCargosPermitidos: MEMBROS_CARGOS_PERMITIDOS,
  };

  return new Response(JSON.stringify(resultado), { status: 200, headers: CORS });
}
