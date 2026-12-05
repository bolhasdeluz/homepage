// Cloudflare Pages Function: /mcp/:token
//
// Servidor MCP remoto (Streamable HTTP, JSON-RPC 2.0, sem estado de sessão
// entre chamadas) pra um conector do Claude ler as mensalidades lançadas na
// Tesouraria. Só leitura — nenhuma ferramenta de escrita é exposta.
//
// As mensalidades NÃO moram no Firestore (o pedido original achava que sim)
// — elas ficam no Cloudflare KV, binding TESOURARIA_KV, chave "lancamentos"
// (um array JSON só, lido/escrito por tesouraria.html e meus-pagamentos.html
// via /api/dados?chave=lancamentos — ver functions/api/dados.js). Por isso
// essa function lê o mesmo binding direto, sem precisar de credencial
// nenhuma do Firebase — o token em MCP_TOKEN é o único segredo.
//
// O token vem na própria URL (não em header), porque é assim que um
// conector remoto do claude.ai é configurado: uma única URL completa.
// Qualquer pedido com o token errado (ou sem a env var configurada) responde
// 404 — nunca 401/403, pra não confirmar que o endpoint existe.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
};

const TOOL_LISTAR_MENSALIDADES = {
  name: 'listar_mensalidades',
  description: 'Lista as mensalidades do Terreiro Bolhas de Luz recebidas num mês.',
  inputSchema: {
    type: 'object',
    properties: {
      mes: {
        type: 'string',
        description: 'Mês de referência, no formato AAAA-MM (ex: "2026-12").',
        pattern: '^\\d{4}-\\d{2}$',
      },
    },
    required: ['mes'],
  },
  annotations: { readOnlyHint: true },
};

// mesmo critério de "é mensalidade" já usado em tesouraria.html e
// meus-pagamentos.html (calcularStatsMes): entrada, não-extra, com membro —
// e o mês de referência é a competência quando preenchida, senão o mês da
// data do lançamento
function ehMensalidadeDoMes(l, mes) {
  if (!l || l.tipo !== 'entrada' || l.subTipo === 'extra' || !l.membro) return false;
  const ref = l.competencia || (l.data ? l.data.slice(0, 7) : '');
  return ref === mes;
}

async function listarMensalidades(env, mes) {
  if (!mes || !/^\d{4}-\d{2}$/.test(mes)) {
    throw new Error('Informe "mes" no formato AAAA-MM.');
  }
  if (!env.TESOURARIA_KV) throw new Error('Binding TESOURARIA_KV ausente.');

  const bruto = await env.TESOURARIA_KV.get('lancamentos');
  const lista = bruto ? JSON.parse(bruto) : [];

  const itens = lista
    .filter((l) => ehMensalidadeDoMes(l, mes))
    .map((l) => ({
      nome: l.membro,
      valor: Number(l.valor) || 0,
      data: l.data || '',
      // não existe um status "pendente" de verdade pra entrada (ela só
      // existe quando o dinheiro já entrou) — só fica "pago: false" se
      // alguém marcar isso manualmente na edição do lançamento
      pago: l.status !== 'pendente',
    }));

  const total = itens.filter((i) => i.pago).reduce((soma, i) => soma + i.valor, 0);

  return { mes, total, itens };
}

function respostaRpc(id, result) {
  return { jsonrpc: '2.0', id, result };
}
function erroRpc(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

async function tratarMensagem(msg, env) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return null;
  const { id, method, params } = msg;
  const temId = id !== undefined && id !== null;

  try {
    if (method === 'initialize') {
      return respostaRpc(id, {
        protocolVersion: (params && params.protocolVersion) || '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'mensalidades-terreiro', version: '1.0.0' },
      });
    }
    if (method === 'ping') {
      return temId ? respostaRpc(id, {}) : null;
    }
    // notificações do cliente — não geram resposta
    if (!temId) return null;

    if (method === 'tools/list') {
      return respostaRpc(id, { tools: [TOOL_LISTAR_MENSALIDADES] });
    }
    if (method === 'tools/call') {
      const nomeFerramenta = params && params.name;
      if (nomeFerramenta !== 'listar_mensalidades') {
        return erroRpc(id, -32602, 'Ferramenta desconhecida: ' + nomeFerramenta);
      }
      const args = (params && params.arguments) || {};
      const resultado = await listarMensalidades(env, args.mes);
      return respostaRpc(id, {
        content: [{ type: 'text', text: JSON.stringify(resultado) }],
        isError: false,
      });
    }
    return erroRpc(id, -32601, 'Método não encontrado: ' + method);
  } catch (e) {
    if (method === 'tools/call') {
      // erro de ferramenta (ex.: mês inválido) vira isError, não um erro de
      // transporte JSON-RPC — é assim que o protocolo espera que o cliente
      // saiba mostrar o problema sem quebrar a conversa inteira
      return respostaRpc(id, {
        content: [{ type: 'text', text: String((e && e.message) || e) }],
        isError: true,
      });
    }
    return erroRpc(id, -32000, String((e && e.message) || e));
  }
}

export async function onRequest(context) {
  const { request, env, params } = context;

  if (!env.MCP_TOKEN || params.token !== env.MCP_TOKEN) {
    return new Response('Not found', { status: 404 });
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: CORS });
  }

  let corpo;
  try {
    corpo = await request.json();
  } catch (e) {
    return new Response(
      JSON.stringify(erroRpc(null, -32700, 'JSON inválido')),
      { status: 400, headers: { 'Content-Type': 'application/json', ...CORS } }
    );
  }

  const mensagens = Array.isArray(corpo) ? corpo : [corpo];
  const respostas = [];
  for (const msg of mensagens) {
    const resposta = await tratarMensagem(msg, env);
    if (resposta) respostas.push(resposta);
  }

  if (!respostas.length) {
    // só notificações, nenhuma esperava resposta
    return new Response(null, { status: 202, headers: CORS });
  }
  const corpoResposta = Array.isArray(corpo) ? respostas : respostas[0];
  return new Response(JSON.stringify(corpoResposta), {
    status: 200,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}
