// Cloudflare Pages Function: /api/aviso-notificacoes (admin only)
//
// E-mail avulso explicando como ativar as notificações push do site —
// a admin escolhe, na tela "📧 Avisar: Ative Notificações" do Painel Admin,
// pra quem manda. Guarda quem já recebeu (CHAVE_ENVIADOS) só pra marcar na
// lista da próxima vez — não impede reenviar pra quem já recebeu.

import { ehAdmin } from '../_lib/admin-auth.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Password, Authorization',
  'Content-Type': 'application/json',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}

const CHAVE_ENVIADOS = 'aviso_notificacoes:enviados';

// mesmo índice de e-mails mantido por perfil.js — evita cair no list(), que
// no plano Free do Cloudflare tem uma cota do dia bem mais baixa que get/put
const PERFIL_INDICE_KEY = 'perfil:_index';
async function perfilIndiceObter(KV) {
  const indice = await KV.get(PERFIL_INDICE_KEY, { type: 'json' });
  if (indice) return indice;
  const list = await KV.list({ prefix: 'perfil:' });
  const emails = list.keys.map(k => k.name.slice('perfil:'.length)).filter(e => e !== '_index');
  await KV.put(PERFIL_INDICE_KEY, JSON.stringify(emails));
  return emails;
}

async function obterPerfis(KV) {
  const emails = await perfilIndiceObter(KV);
  const perfis = await Promise.all(emails.map(async email => {
    const val = await KV.get('perfil:' + email);
    return val ? JSON.parse(val) : null;
  }));
  return perfis.filter(Boolean);
}

async function obterEnviados(KV) {
  return (await KV.get(CHAVE_ENVIADOS, { type: 'json' })) || [];
}

function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// mesmo texto já aprovado — ver preview mostrado antes de criar esse endpoint
function emailAtivarNotificacoes() {
  return `
    <div style="font-family:Georgia,serif;max-width:480px;margin:0 auto;padding:24px;background:#fff5f7;border-radius:12px">
      <h2 style="font-family:Georgia,serif;color:#c4396b;margin:0 0 4px">🔔 Não perca nenhum aviso da casa</h2>
      <p style="color:#2a1a22;font-size:15px;margin:18px 0 10px;line-height:1.5">Oi! Dá pra receber notificação direto no celular toda vez que sair uma sessão nova, um aviso importante ou algo que a Mãe de Santo quiser avisar pra casa — sem precisar ficar checando o site toda hora.</p>
      <p style="color:#2a1a22;font-size:15px;margin:0 0 6px">É rapidinho de ativar:</p>
      <ol style="color:#2a1a22;font-size:14px;line-height:1.7;padding-left:20px;margin:0 0 18px">
        <li>Abra o site pelo navegador do celular</li>
        <li><b>iPhone:</b> toque em Compartilhar → Adicionar à Tela de Início<br><b>Android:</b> toque em "Instalar" quando aparecer o aviso</li>
        <li>Abra o app pelo ícone que apareceu na tela</li>
        <li>Toque em "Ativar" quando aparecer o aviso de notificações</li>
      </ol>
      <div style="text-align:center;margin-bottom:14px">
        <a href="https://bolhasdeluz.ong.br" style="display:inline-block;background:#c4396b;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:700;font-size:14px">🔔 Abrir o Bolhas de Luz</a>
      </div>
      <p style="color:#8a6070;font-size:12px;text-align:center;margin:0">Terreiro Bolhas de Luz</p>
    </div>`;
}

async function enviarEmail(env, { to, subject, html }) {
  const RESEND_KEY = env.RESEND_API_KEY;
  if (!RESEND_KEY) { console.error('aviso-notificacoes: RESEND_API_KEY não configurada'); return false; }
  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Bolhas de Luz <notificacoes@bolhasdeluz.ong.br>', to: [to], subject, html }),
  });
  if (!resp.ok) {
    const detalhe = await resp.text().catch(() => '');
    console.error('aviso-notificacoes: Resend recusou o envio', resp.status, detalhe);
    return false;
  }
  return true;
}

export async function onRequest(context) {
  const { request, env } = context;
  const KV = env.MENU_DATA;
  if (!KV) return json({ error: 'KV não configurado.' }, 500);

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (!(await ehAdmin(request, env))) return json({ error: 'Não autorizado' }, 401);

  if (request.method === 'GET') {
    const perfis = (await obterPerfis(KV)).filter(p => p.ativo !== false && p.email);
    const enviados = await obterEnviados(KV);
    const pessoas = perfis
      .map(p => ({ email: p.email, nome: escHtml(p.nome || p.email), jaRecebeu: enviados.includes(p.email) }))
      .sort((a, b) => a.nome.localeCompare(b.nome));
    return json({ pessoas });
  }

  if (request.method === 'POST') {
    let body;
    try { body = await request.json(); }
    catch (e) { return json({ error: 'JSON inválido' }, 400); }

    const alvos = Array.isArray(body.emails) ? body.emails.map(String) : [];
    if (!alvos.length) return json({ error: 'Selecione pelo menos uma pessoa.' }, 400);

    const perfis = await obterPerfis(KV);
    const enviados = await obterEnviados(KV);
    let sucesso = 0, falha = 0;

    for (const alvoEmail of alvos) {
      const perfil = perfis.find(p => p.email === alvoEmail);
      if (!perfil) { falha++; continue; }
      const ok = await enviarEmail(env, {
        to: perfil.email,
        subject: '🔔 Não perca os avisos do terreiro — ative as notificações',
        html: emailAtivarNotificacoes(),
      });
      if (ok) {
        sucesso++;
        if (!enviados.includes(perfil.email)) enviados.push(perfil.email);
      } else {
        falha++;
      }
    }

    await KV.put(CHAVE_ENVIADOS, JSON.stringify(enviados));
    return json({ ok: true, sucesso, falha });
  }

  return json({ error: 'Método não suportado' }, 405);
}
