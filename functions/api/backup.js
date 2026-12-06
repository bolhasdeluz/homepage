// Cloudflare Pages Function: /api/backup
//
// Endpoint só de leitura, feito especificamente pra alimentar o backup
// semanal automático do repositório privado bolhasdeluz/bolhasdeluz-backups
// (via GitHub Actions) — nunca é chamado por uma pessoa ou pelo site em si.
//
// O token vem num header (não na URL, diferente do conector MCP) porque
// quem chama aqui é sempre a Action, nunca um navegador — não precisa ser
// uma URL navegável. Qualquer pedido sem o token certo (ou sem a env var
// BACKUP_TOKEN configurada) responde 404, pra não revelar que o endpoint
// existe.
//
// Reúne os três grupos de dados que a Anna pediu pra ter backup: perfis,
// tesouraria e menu — todos vivem no Cloudflare KV (ver CLAUDE.md da
// própria Tesouraria/perfil.js/menu.js), nada mora no Firestore.

const PERFIL_INDICE_KEY = 'perfil:_index';
const MEMBROS_CONFIG_KEY = 'membros_config';
// mesma lista de chaves válidas usada por /api/dados — fonte única do que
// conta como "dado de tesouraria"
const TESOURARIA_CHAVES = [
  'lancamentos', 'ag_pgtos', 'ag_gastos', 'ag_cats', 'ag_catalogo',
  'ag_pessoas', 'caixa', 'contas_fixas', 'vinculo_membros',
  'previsao2027', 'tambor_config',
];

// mesmo índice de e-mails que perfil.js/membros.js já mantêm — evita um
// list() pra cada backup (cota bem mais curta que get/put no plano Free)
async function perfilIndiceObter(KV) {
  const indice = await KV.get(PERFIL_INDICE_KEY, { type: 'json' });
  if (indice) return indice;
  const list = await KV.list({ prefix: 'perfil:' });
  return list.keys.map((k) => k.name.slice('perfil:'.length)).filter((e) => e !== '_index');
}

async function montarBackup(env) {
  const menu = await env.MENU_DATA.get('menu', { type: 'json' });
  const membrosConfig = await env.MENU_DATA.get(MEMBROS_CONFIG_KEY, { type: 'json' });

  const emails = await perfilIndiceObter(env.MENU_DATA);
  const perfis = (await Promise.all(
    emails.map(async (email) => {
      const val = await env.MENU_DATA.get('perfil:' + email);
      return val ? JSON.parse(val) : null;
    })
  )).filter(Boolean);

  const tesouraria = {};
  for (const chave of TESOURARIA_CHAVES) {
    tesouraria[chave] = await env.TESOURARIA_KV.get(chave, { type: 'json' });
  }

  return {
    geradoEm: new Date().toISOString(),
    menu,
    membrosConfig,
    perfis,
    tesouraria,
  };
}

export async function onRequest(context) {
  const { request, env } = context;

  const token = request.headers.get('X-Backup-Token');
  if (!env.BACKUP_TOKEN || token !== env.BACKUP_TOKEN) {
    return new Response('Not found', { status: 404 });
  }

  if (request.method !== 'GET') {
    return new Response('Method not allowed', { status: 405 });
  }

  try {
    const corpo = await montarBackup(env);
    return new Response(JSON.stringify(corpo), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(
      JSON.stringify({ erro: 'exceção: ' + e.message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
