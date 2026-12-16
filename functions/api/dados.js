import { ehAdmin, emailVerificado, ADMIN_EMAILS } from '../_lib/admin-auth.js';
// functions/api/dados.js

// Chaves com nome, valor pago ou e-mail de cada pessoa. Antes qualquer um com
// o endereço lia essas listas (só a gravação pedia senha). Agora a leitura
// também exige login: admin (senha ou conta Google de admin) ou uma pessoa
// logada cujo e-mail está no vínculo nome↔e-mail da Tesouraria (é quem usa
// Meus Pagamentos e o card de mensalidade). O conector MCP e o backup leem o
// KV direto, com token próprio, e não passam por aqui.
const CHAVES_PRIVADAS = ['lancamentos', 'ag_pgtos', 'ag_pessoas', 'caixa', 'vinculo_membros'];

async function podeLerTesouraria(request, env) {
  const senha = request.headers.get('X-Admin-Password');
  if (senha && env.ADMIN_PASSWORD && senha === env.ADMIN_PASSWORD) return true;
  const email = await emailVerificado(request);
  if (!email) return false;
  if (ADMIN_EMAILS.includes(email)) return true;
  const vinculo = await env.TESOURARIA_KV.get('vinculo_membros', { type: 'json' });
  if (!vinculo || typeof vinculo !== 'object') return false;
  return Object.values(vinculo).some((e) => typeof e === 'string' && e.trim().toLowerCase() === email);
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const chave = url.searchParams.get('chave');

  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Password, Authorization',
  };

  if (request.method === 'OPTIONS') return new Response(null, { headers });

  const CHAVES_VALIDAS = ['lancamentos', 'ag_pgtos', 'ag_gastos', 'ag_cats', 'ag_catalogo', 'ag_pessoas', 'caixa', 'contas_fixas', 'vinculo_membros', 'previsao2027', 'tambor_config'];

  if (!chave || !CHAVES_VALIDAS.includes(chave)) {
    return new Response(JSON.stringify({ erro: 'Chave inválida' }), { status: 400, headers });
  }

  if (request.method === 'GET') {
    if (CHAVES_PRIVADAS.includes(chave) && !(await podeLerTesouraria(request, env))) {
      return new Response(JSON.stringify({ erro: 'Não autorizado' }), { status: 401, headers });
    }
    const valor = await env.TESOURARIA_KV.get(chave);
    return new Response(valor || 'null', { headers });
  }

  if (request.method === 'POST') {
    // dado financeiro — mesma senha de admin usada nos outros endpoints administrativos
    if (!(await ehAdmin(request, env))) {
      return new Response(JSON.stringify({ erro: 'Não autorizado' }), { status: 401, headers });
    }
    const body = await request.text();
    try { JSON.parse(body); } catch {
      return new Response(JSON.stringify({ erro: 'JSON inválido' }), { status: 400, headers });
    }
    await env.TESOURARIA_KV.put(chave, body);
    return new Response(JSON.stringify({ ok: true }), { headers });
  }

  return new Response(JSON.stringify({ erro: 'Método não suportado' }), { status: 405, headers });
}
