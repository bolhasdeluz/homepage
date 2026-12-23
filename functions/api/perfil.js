import { ehAdmin, emailVerificado } from '../_lib/admin-auth.js';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Password, X-User-Email',
  'Content-Type': 'application/json',
};

// --- Boneco da Nossa Terreirinha (nossa-terreirinha.html) — mesmas opções
// do editor no cliente; se mudar uma lista aqui, muda lá também ---------
const GIRA_PELE = ['#f5d5bd', '#e0ac82', '#c68a5e', '#8d5a3b', '#5a3825'];
const GIRA_ROUPA = ['#ffffff', '#dbe9ff', '#ffe3ec', '#fff1bf', '#dff3e1', '#efe3ff', '#ffd9c2', '#c7f2ea', '#e3e3e3', '#ffd0d0', '#c2d6ff', '#cfe8b8', '#f0c9d6', '#f6e3a8'];
const GIRA_GUIA = ['#ffffff', '#2f6fd6', '#d9343f', '#f2c230', '#2e9b57', '#8a3fb5', '#1a1a1a', '#c8a27a'];
const GIRA_CAB = ['torco', 'coque', 'curto', 'crespo', 'longo'];
const GIRA_CABELO = ['#1a1210', '#3b2415', '#6b4423', '#9c7047', '#d9b873', '#eee3c0', '#a84b2a', '#b7b2ab', '#f5f1e8', '#e8a0c4', '#7fb8e8', '#8fcf9a', '#b89ae0', '#d9434f'];
const GIRA_CABELO_PADRAO = '#2b1d17'; // cor fixa de antes de existir essa opção
const GIRA_VESTE = ['saia', 'calca'];
const GIRA_ACOES = ['defumacao', 'polvora', 'sineta', 'atabaque', 'palma', 'cantando', 'vela', 'rezando', 'flores', 'saudando', 'cabeca'];

function hashEstavel(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const HEX_COR = /^#[0-9a-fA-F]{6}$/;
function giraAvatarValido(g) {
  return !!g && HEX_COR.test(g.pele) && HEX_COR.test(g.roupa) && HEX_COR.test(g.guia) && HEX_COR.test(g.cabelo)
    && GIRA_CAB.includes(g.cab) && GIRA_VESTE.includes(g.veste) && GIRA_ACOES.includes(g.acao);
}

// aparência padrão determinística (mesmo e-mail sempre dá o mesmo boneco),
// pra toda perfil ativa já aparecer na roda mesmo antes de personalizar
function giraAvatarEfetivo(p) {
  if (giraAvatarValido(p.giraAvatar)) return p.giraAvatar;
  // migrações de boneco salvo antes de alguma mudança nas opções — corrige
  // só o campo que faltar/ficou inválido, sem perder o resto da personalização
  if (p.giraAvatar) {
    const corrigido = { ...p.giraAvatar };
    let mudou = false;
    if (corrigido.acao === 'girando') { corrigido.acao = 'saudando'; mudou = true; } // ação removida
    if (!HEX_COR.test(corrigido.cabelo)) { corrigido.cabelo = GIRA_CABELO_PADRAO; mudou = true; } // campo novo
    if (mudou && giraAvatarValido(corrigido)) return corrigido;
  }
  const h = hashEstavel(p.email || p.nome || '');
  return {
    pele: GIRA_PELE[h % GIRA_PELE.length],
    roupa: '#ffffff',
    guia: GIRA_GUIA[Math.floor(h / 7) % GIRA_GUIA.length],
    cab: GIRA_CAB[Math.floor(h / 11) % GIRA_CAB.length],
    cabelo: GIRA_CABELO[Math.floor(h / 19) % GIRA_CABELO.length],
    veste: GIRA_VESTE[Math.floor(h / 13) % GIRA_VESTE.length],
    acao: GIRA_ACOES[Math.floor(h / 17) % GIRA_ACOES.length],
  };
}

// mesma normalização de grupo usada em index.html (GRUPOS_LEGADO_PARA_ASSISTENCIA/
// grupoEfetivoDoPerfil) — se mudar lá, mudar aqui também
const GIRA_GRUPOS_LEGADO_PARA_ASSISTENCIA = new Set(['tamboreiro', 'amigos', 'familia']);
function grupoEfetivoDoPerfil(p) {
  if (p && p.ativo === false) return 'visitante';
  const g = p?.grupo || 'visitante';
  return GIRA_GRUPOS_LEGADO_PARA_ASSISTENCIA.has(g) ? 'assistencia' : g;
}

// onde cada boneco fica na roda da Nossa Terreirinha: quem tem o cargo de
// Cambona ou Ogaygua fica na mesa de apoio (bebidas e velas) — estão ali
// pra ajudar, não pra dançar; só quem é "filhas da casa" de verdade dança
// na roda — visitante, assistência e qualquer outro grupo ficam sentados,
// já que não são corrente confirmada
const GIRA_CARGOS_CAMBONAGEM = new Set(['cambona', 'ogaygua']);
function papelNaGira(p) {
  if (GIRA_CARGOS_CAMBONAGEM.has((p.cargo || '').trim().toLowerCase())) return 'cambona';
  if (grupoEfetivoDoPerfil(p) === 'filhas') return 'corrente';
  return 'assistencia';
}

// --- Índice de e-mails, pra não depender de list() a cada carregamento --
//
// O plano Free do Cloudflare dá uma cota de list() muito menor que a de
// get()/put() (list() é por conta inteira, compartilhada com todos os
// outros projetos — foi o que esgotou e tirou o site do ar). Como o
// cadastro de perfis é lido por várias telas (Quadro das Filhas, Planilha
// Geral, /api/membros...), guardamos a lista de e-mails num único registro
// (atualizado a cada perfil novo) em vez de perguntar pro KV "quais chaves
// existem" todo carregamento. Esse mesmo registro é reaproveitado por
// membros.js e cartinha-email.js. Só recorre ao list() de verdade se o
// índice ainda não existir — primeira leitura depois desse deploy,
// reconstrói e guarda uma vez só.
const PERFIL_INDICE_KEY = 'perfil:_index';

async function perfilIndiceObter(KV) {
  const indice = await KV.get(PERFIL_INDICE_KEY, { type: 'json' });
  if (indice) return indice;
  const list = await KV.list({ prefix: 'perfil:' });
  const emails = list.keys.map(k => k.name.slice('perfil:'.length)).filter(e => e !== '_index');
  await KV.put(PERFIL_INDICE_KEY, JSON.stringify(emails));
  return emails;
}

async function perfilIndiceAdicionar(KV, email) {
  const indice = await perfilIndiceObter(KV);
  if (indice.indexOf(email) === -1) {
    indice.push(email);
    await KV.put(PERFIL_INDICE_KEY, JSON.stringify(indice));
  }
}

async function enviarEmail(env, { email, nome, foto, novoPerfil, inativo }) {
  const RESEND_KEY = env.RESEND_API_KEY;
  if (!RESEND_KEY) return;

  const assunto = inativo
    ? `🚫 Login de perfil INATIVO — ${nome || email}`
    : novoPerfil
    ? `🌸 Novo login — ${nome || email}`
    : `✦ Login — ${nome || email}`;

  // perfil inativo não é barrado — continua entrando, só com acesso de
  // visitante (ver grupoEfetivoDoPerfil no index.html), sem mexer no
  // grupo/cargo salvo dela. O e-mail avisa mesmo assim, pra admin ter
  // visibilidade de quem desativado ainda está acessando o site
  const situacao = inativo
    ? '🚫 Perfil inativo — entrou com acesso de visitante'
    : novoPerfil ? '🆕 Primeiro login' : '↩️ Login recorrente';

  const html = `
    <div style="font-family:Georgia,serif;max-width:480px;margin:0 auto;padding:24px;background:#fff5f7;border-radius:12px">
      <h2 style="font-family:Georgia,serif;color:#c4396b;margin-bottom:4px">${assunto}</h2>
      <p style="color:#8a6070;font-size:14px;margin-bottom:20px">
        ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}
      </p>
      ${foto ? `<img src="${foto}" style="width:56px;height:56px;border-radius:50%;border:2px solid #c4396b;margin-bottom:16px">` : ''}
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <tr><td style="padding:6px 0;color:#8a6070">Nome</td><td style="padding:6px 0;color:#2a1a22"><b>${nome || '—'}</b></td></tr>
        <tr><td style="padding:6px 0;color:#8a6070">E-mail</td><td style="padding:6px 0;color:#2a1a22">${email}</td></tr>
        <tr><td style="padding:6px 0;color:#8a6070">Situação</td><td style="padding:6px 0;color:#c4396b">${situacao}</td></tr>
      </table>
      <div style="margin-top:20px;padding:12px;background:#fff;border-radius:8px;border:1px solid rgba(196,57,107,.15)">
        <a href="https://homepage-3vx.pages.dev" style="color:#c4396b;font-size:13px">Acessar painel admin →</a>
      </div>
    </div>`;

  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: 'Bolhas de Luz <notificacoes@bolhasdeluz.ong.br>',
      to: ['bolhasdeluz@gmail.com'],
      subject: assunto,
      html
    })
  });
}

// e-mail de boas-vindas pra pessoa recém-cadastrada pelo admin — avisa que o
// acesso já está liberado e explica como entrar (login com Google, mesmo e-mail).
// Devolve {ok, erro} em vez de só disparar e esquecer — senão uma falha (chave
// não configurada, Resend recusando, domínio não verificado etc.) nunca
// aparece pra admin, e ela só descobre quando a pessoa reclama que não recebeu.
async function enviarEmailBoasVindas(env, { email, nome, comAgenda, comDrive }) {
  const RESEND_KEY = env.RESEND_API_KEY;
  if (!RESEND_KEY) return { ok: false, erro: 'RESEND_API_KEY não configurada no Cloudflare.' };
  if (!email) return { ok: false, erro: 'E-mail vazio.' };

  const html = `
    <div style="font-family:Georgia,serif;max-width:480px;margin:0 auto;padding:24px;background:#fff5f7;border-radius:12px">
      <h2 style="font-family:Georgia,serif;color:#c4396b;margin-bottom:16px">✦ Seu acesso foi liberado!</h2>
      <p style="color:#2a1a22;font-size:15px;line-height:1.5">
        Olá${nome ? ', ' + nome : ''}!<br><br>
        Seu acesso ao site do Terreiro Bolhas de Luz foi liberado ✦<br><br>
        Para entrar, é só acessar <b>bolhasdeluz.ong.br</b> e fazer login com a conta Google desse mesmo e-mail (${email}).
        ${comAgenda ? `<br><br>Também liberamos pra você a nossa agenda de sessões — ela já deve aparecer sozinha no seu Google Agenda (no celular ou no computador), em "Outras agendas".` : ''}
        ${comDrive ? `<br><br>E liberamos também o acesso à pasta do Drive com as fotos e registros das sessões — você já consegue abrir ela direto com essa conta Google.` : ''}
      </p>
      ${comAgenda ? `
      <div style="margin-top:16px;padding:14px 16px;background:#fff;border-radius:8px;border:1px solid rgba(196,57,107,.15)">
        <p style="color:#c4396b;font-size:13px;font-weight:bold;margin:0 0 8px">📅 Como ativar ou desativar a agenda no app</p>
        <p style="color:#2a1a22;font-size:13px;line-height:1.6;margin:0">
          1. Abra o app Google Agenda no celular<br>
          2. Toque no menu ☰ no canto superior esquerdo<br>
          3. Procure "Terreiro Bolhas de Luz" em "Outras agendas"<br>
          4. Toque na caixinha ao lado do nome pra mostrar (marcada) ou esconder (desmarcada) os eventos dela
        </p>
      </div>` : ''}
      <div style="margin-top:20px;padding:12px;background:#fff;border-radius:8px;border:1px solid rgba(196,57,107,.15)">
        <a href="https://bolhasdeluz.ong.br" style="color:#c4396b;font-size:13px">Acessar o site →</a>
      </div>
    </div>`;

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Bolhas de Luz <notificacoes@bolhasdeluz.ong.br>',
        to: [email],
        subject: '✦ Seu acesso ao Bolhas de Luz foi liberado!',
        html
      })
    });
    if (!resp.ok) {
      const corpo = await resp.text().catch(() => '');
      return { ok: false, erro: `Resend recusou (status ${resp.status}): ${corpo.slice(0, 300)}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

// e-mail avisando que o acesso foi desativado — espelha enviarEmailBoasVindas
// (mesmo padrão {ok, erro}, pra admin saber na hora se não deu certo em vez
// de só descobrir quando a pessoa reclamar que não recebeu nada)
async function enviarEmailDesativacao(env, { email, nome, motivo }) {
  const RESEND_KEY = env.RESEND_API_KEY;
  if (!RESEND_KEY) return { ok: false, erro: 'RESEND_API_KEY não configurada no Cloudflare.' };
  if (!email) return { ok: false, erro: 'E-mail vazio.' };

  const html = `
    <div style="font-family:Georgia,serif;max-width:480px;margin:0 auto;padding:24px;background:#fff5f7;border-radius:12px">
      <h2 style="font-family:Georgia,serif;color:#c4396b;margin-bottom:16px">✦ Seu acesso foi desativado</h2>
      <p style="color:#2a1a22;font-size:15px;line-height:1.5">
        Olá${nome ? ', ' + nome : ''}!<br><br>
        Seu acesso de corrente da casa ao site do Terreiro Bolhas de Luz foi desativado — isso não apaga
        seu histórico nem seus dados, só tira o acesso às áreas internas (Textos, Quadro da Corrente...).
        Se você entrar de novo, o site vai te tratar como visitante.${motivo ? `<br><br>Motivo: ${motivo}` : ''}
        <br><br>Se achar que isso é um engano, é só falar com a Mãe da Casa.
      </p>
    </div>`;

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Bolhas de Luz <notificacoes@bolhasdeluz.ong.br>',
        to: [email],
        subject: '✦ Seu acesso ao Bolhas de Luz foi desativado',
        html
      })
    });
    if (!resp.ok) {
      const corpo = await resp.text().catch(() => '');
      return { ok: false, erro: `Resend recusou (status ${resp.status}): ${corpo.slice(0, 300)}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

// --- Compartilhamento da Agenda e do Drive do Google (mesma conta de
// serviço usada em sessoes.js pra sincronizar as sessões) --------------

function gcalB64Url(str) {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function gcalLimparChavePem(chavePem) {
  const comQuebras = String(chavePem || '').replace(/\\n/g, '\n');
  const linhas = comQuebras.split('\n').filter(l => !l.toUpperCase().includes('PRIVATE KEY'));
  return linhas.join('').replace(/[^A-Za-z0-9+/=]/g, '');
}

// autentica como a conta de serviço pedindo o escopo passado — reaproveitado
// tanto pra Agenda (auth/calendar) quanto pro Drive (auth/drive)
async function googleToken(env, scope) {
  const email = env.GOOGLE_SA_EMAIL;
  const chavePem = env.GOOGLE_SA_PRIVATE_KEY;
  if (!email || !chavePem) return null;

  const agora = Math.floor(Date.now() / 1000);
  const cabecalho = gcalB64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = gcalB64Url(JSON.stringify({
    iss: email,
    scope,
    aud: 'https://oauth2.googleapis.com/token',
    iat: agora,
    exp: agora + 3600,
  }));
  const entrada = `${cabecalho}.${claims}`;

  const pemLimpo = gcalLimparChavePem(chavePem);
  if (pemLimpo.length < 500) return null;
  const der = Uint8Array.from(atob(pemLimpo), c => c.charCodeAt(0));
  const chave = await crypto.subtle.importKey('pkcs8', der.buffer, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const assinatura = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, new TextEncoder().encode(entrada));
  const assinaturaB64 = btoa(String.fromCharCode(...new Uint8Array(assinatura))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const jwt = `${entrada}.${assinaturaB64}`;

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(jwt)}`,
  });
  if (!resp.ok) return null;
  const dados = await resp.json();
  return dados.access_token || null;
}

// dá acesso de leitura à agenda inteira do terreiro pro e-mail da pessoa —
// a agenda aparece sozinha no Google Agenda/celular dela, sem precisar
// aceitar convite. sendNotifications=false porque já mandamos nosso próprio
// e-mail de boas-vindas avisando disso. Devolve {ok, erro} pelo mesmo motivo
// do e-mail: uma falha silenciosa aqui só aparece quando alguém reclama que
// a agenda nunca chegou.
async function gcalDarAcessoAgenda(env, email) {
  if (!email) return { ok: false, erro: 'E-mail vazio.' };
  if (!env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_PRIVATE_KEY) return { ok: false, erro: 'GOOGLE_SA_EMAIL / GOOGLE_SA_PRIVATE_KEY não configurados no Cloudflare.' };
  if (!env.GOOGLE_CALENDAR_ID) return { ok: false, erro: 'GOOGLE_CALENDAR_ID não configurado no Cloudflare.' };
  const token = await googleToken(env, 'https://www.googleapis.com/auth/calendar');
  if (!token) return { ok: false, erro: 'Não consegui autenticar com a conta de serviço do Google — confere a chave privada.' };
  try {
    const resp = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(env.GOOGLE_CALENDAR_ID)}/acl?sendNotifications=false`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'reader', scope: { type: 'user', value: email } }),
    });
    if (!resp.ok) {
      const corpo = await resp.text().catch(() => '');
      return { ok: false, erro: `Google recusou (status ${resp.status}): ${corpo.slice(0, 300)}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

// pasta padrão de fotos/registros das sessões, já usada em sessoes.js/
// index.html (CAL_DRIVE_LINK_PADRAO) — pode ser trocada por outra pasta via
// GOOGLE_DRIVE_FOLDER_ID no Cloudflare, sem precisar mexer no código
const DRIVE_FOLDER_ID_PADRAO = '1T-tJ9bSfcZT8udd9nMulZZFWLy4N8OQT';

// dá acesso de leitura a uma pasta do Drive pro e-mail da pessoa — mesma
// lógica do acesso à agenda: exige que a pasta já tenha sido compartilhada
// com a conta de serviço como Editora (só assim ela pode gerenciar quem mais
// tem acesso), e sendNotificationEmail=false porque o aviso vai no nosso
// próprio e-mail de boas-vindas.
async function gdriveDarAcessoPasta(env, email) {
  if (!email) return { ok: false, erro: 'E-mail vazio.' };
  if (!env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_PRIVATE_KEY) return { ok: false, erro: 'GOOGLE_SA_EMAIL / GOOGLE_SA_PRIVATE_KEY não configurados no Cloudflare.' };
  const folderId = env.GOOGLE_DRIVE_FOLDER_ID || DRIVE_FOLDER_ID_PADRAO;
  const token = await googleToken(env, 'https://www.googleapis.com/auth/drive');
  if (!token) return { ok: false, erro: 'Não consegui autenticar com a conta de serviço do Google — confere a chave privada.' };
  try {
    const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}/permissions?sendNotificationEmail=false`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'reader', type: 'user', emailAddress: email }),
    });
    if (!resp.ok) {
      const corpo = await resp.text().catch(() => '');
      return { ok: false, erro: `Google recusou (status ${resp.status}): ${corpo.slice(0, 300)}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  const url = new URL(request.url);
  const isAdmin = await ehAdmin(request, env);
  // e-mail real de quem está chamando, verificado de verdade contra o
  // Firebase (ID token) — nunca o header X-User-Email mandado pelo próprio
  // navegador, que qualquer um pode forjar pra ler/editar o perfil alheio
  const quemEstaChamando = await emailVerificado(request);

  // GET ?aniversarios=1 — público, só nome + mês/dia de quem tem data de
  // nascimento cadastrada (perfil ativo). Alimenta o card "Aniversariantes
  // do Mês" do Resumo Mensal e o mini-card de aniversário do dashboard, que
  // antes dependiam só de uma lista manual separada (ver ANIVERSARIOS no
  // index.html) — essa lista manual continua existindo, pros aniversários
  // de quem não tem cadastro de perfil (ex.: guias, exús, pessoas externas).
  if (request.method === 'GET' && url.searchParams.get('aniversarios') === '1') {
    const emails = await perfilIndiceObter(env.MENU_DATA);
    const perfis = await Promise.all(emails.map(async email => {
      const val = await env.MENU_DATA.get('perfil:' + email);
      return val ? JSON.parse(val) : null;
    }));
    const aniversariantes = perfis
      .filter(p => p && p.nome && p.ativo !== false && p.dataNascimento)
      .map(p => {
        const [, mes, dia] = p.dataNascimento.split('-').map(n => parseInt(n, 10));
        return { nome: p.nome, mes, dia };
      })
      .filter(a => a.mes >= 1 && a.mes <= 12 && a.dia >= 1 && a.dia <= 31);
    return new Response(JSON.stringify(aniversariantes), { status: 200, headers: CORS });
  }

  // GET ?gira=1 — público, alimenta a roda de bonequinhos da Nossa
  // Terreirinha (nossa-terreirinha.html): só nome + a aparência/ação do
  // boneco de cada perfil ativo, nunca história/guias/notas/e-mail. Quem
  // ainda não escolheu nada ganha uma aparência padrão, sorteada de forma
  // estável a partir do e-mail (sempre a mesma pra ela, mas sem precisar
  // gravar nada até o primeiro "Pronto" de verdade)
  if (request.method === 'GET' && url.searchParams.get('gira') === '1') {
    const emails = await perfilIndiceObter(env.MENU_DATA);
    const perfis = await Promise.all(emails.map(async email => {
      const val = await env.MENU_DATA.get('perfil:' + email);
      return val ? JSON.parse(val) : null;
    }));
    const bonecos = perfis
      .filter(p => p && p.nome && p.ativo !== false)
      // "id" é só um hash do e-mail (não dá pra voltar o e-mail a partir
      // dele) — serve só pra cada pessoa logada achar o próprio boneco na
      // lista pública, sem a lista precisar expor e-mail de ninguém
      .map(p => {
        const papel = papelNaGira(p);
        const giraAvatar = giraAvatarEfetivo(p);
        // quem cambona fica na mesa com vela na mão; quem é assistência
        // fica sentada — essas duas posições não são escolha de ninguém,
        // então sobrescreve a ação (sem gravar, só na resposta)
        if (papel === 'cambona') giraAvatar.acao = 'vela';
        else if (papel === 'assistencia') giraAvatar.acao = 'sentado';
        // subPapel: qual cargo exato dentro da cambonagem (cambona na
        // frente, ogaygua atrás) — é um cargo público da casa, não é dado
        // sensível, só pra separar as duas fileiras na mesa de apoio
        const subPapel = papel === 'cambona' ? (p.cargo || '').trim().toLowerCase() : null;
        // trilhaLidos: só a CONTAGEM de textos já lidos (nunca quais) — usado
        // pra posicionar o boneco de cada pessoa na Trilha de Aprendizado 3D
        // (trilha-aprendizado-3d.html); ver perfilData.textosLidos no index.html
        const trilhaLidos = p.textosLidos ? Object.keys(p.textosLidos).length : 0;
        return { id: hashEstavel(p.email).toString(36), nome: p.nome, papel, subPapel, giraAvatar, trilhaLidos };
      });
    return new Response(JSON.stringify(bonecos), { status: 200, headers: CORS });
  }

  // GET ?todos=1 — admin lista todos os perfis
  if (request.method === 'GET' && url.searchParams.get('todos') === '1') {
    if (!isAdmin) return new Response(JSON.stringify({ error: 'Não autorizado' }), { status: 401, headers: CORS });
    const emails = await perfilIndiceObter(env.MENU_DATA);
    const perfis = await Promise.all(emails.map(async email => {
      const val = await env.MENU_DATA.get('perfil:' + email);
      return val ? JSON.parse(val) : null;
    }));
    return new Response(JSON.stringify(perfis.filter(Boolean)), { status: 200, headers: CORS });
  }

  // GET ?historico=email — admin vê histórico
  if (request.method === 'GET' && url.searchParams.get('historico')) {
    if (!isAdmin) return new Response(JSON.stringify({ error: 'Não autorizado' }), { status: 401, headers: CORS });
    const targetEmail = url.searchParams.get('historico').toLowerCase();
    const hist = await env.MENU_DATA.get('historico:' + targetEmail);
    return new Response(hist || '[]', { status: 200, headers: CORS });
  }

  // GET ?email=x — retorna perfil, auto-cria se não existir. Só a própria
  // dona desse e-mail (confirmada pelo ID token) ou a admin pode ver —
  // antes bastava mandar ?email=qualquercoisa pra ler o perfil de qualquer
  // pessoa (história, guias, notas...), sem provar que era ela mesma
  if (request.method === 'GET') {
    const email = (url.searchParams.get('email') || '').toLowerCase();
    if (!email) return new Response(JSON.stringify({ error: 'Email obrigatório' }), { status: 400, headers: CORS });
    if (!isAdmin && quemEstaChamando !== email) {
      return new Response(JSON.stringify({ error: 'Não autorizado' }), { status: 401, headers: CORS });
    }

    const key = 'perfil:' + email;
    const data = await env.MENU_DATA.get(key);
    const novoPerfil = !data;

    // auto-criar perfil na primeira vez
    if (novoPerfil) {
      const nome = url.searchParams.get('nome') || '';
      const foto = url.searchParams.get('foto') || '';
      const novo = {
        email, nome, foto, cargo: 'Visitante', emoji: '👤',
        grupo: 'visitante',
        revisadoAdmin: false, // pro banner "pessoas novas" do admin — some de lá assim que a admin confirmar o grupo de acesso
        boasVindas: { comoConheceu: '', tempoFrequenta: '' },
        historia: {}, guias: {}, cruzamentos: {}, notas: '',
        criadoEm: Date.now(), primeiroLogin: Date.now()
      };
      await env.MENU_DATA.put(key, JSON.stringify(novo));
      await perfilIndiceAdicionar(env.MENU_DATA, email);
      // notifica por e-mail (async, não bloqueia resposta) — só quando é de
      // fato alguém entrando, não a admin simulando/abrindo o perfil de outra
      if (!isAdmin) context.waitUntil(enviarEmail(env, { email, nome, foto, novoPerfil: true }));
      return new Response(JSON.stringify(novo), { status: 200, headers: CORS });
    }

    // perfil existente — notifica login
    const perfil = JSON.parse(data);

    // perfil pré-cadastrado pelo admin só com e-mail (sem nome) — puxa do
    // Google no primeiro login dela, em vez de depender de alguém digitar
    const nomeGoogle = url.searchParams.get('nome') || '';
    const fotoGoogle = url.searchParams.get('foto') || '';
    let precisaSalvar = false;
    if (!perfil.nome && nomeGoogle) { perfil.nome = nomeGoogle; precisaSalvar = true; }
    if (!perfil.foto && fotoGoogle) { perfil.foto = fotoGoogle; precisaSalvar = true; }
    if (precisaSalvar) await env.MENU_DATA.put(key, JSON.stringify(perfil));

    // mesma coisa aqui — "Simular visão" e editar perfil usam essa mesma
    // rota pra buscar os dados, e isso não é um login de verdade pra avisar
    if (!isAdmin) {
      context.waitUntil(enviarEmail(env, {
        email,
        nome: perfil.nome || '',
        foto: perfil.foto || '',
        novoPerfil: false,
        inativo: perfil.ativo === false,
      }));
    }

    return new Response(JSON.stringify(perfil), { status: 200, headers: CORS });
  }

  // POST — salvar perfil + histórico
  if (request.method === 'POST') {
    if (!quemEstaChamando && !isAdmin) return new Response(JSON.stringify({ error: 'Não autorizado' }), { status: 401, headers: CORS });

    let body;
    try { body = await request.json(); }
    catch(e) { return new Response(JSON.stringify({ error: 'JSON inválido' }), { status: 400, headers: CORS }); }

    const targetEmail = (body.email || quemEstaChamando || '').toLowerCase();
    // só a própria dona do e-mail (confirmada pelo ID token, não pelo header
    // X-User-Email que o navegador manda e qualquer um pode forjar) pode se
    // auto-editar; a admin continua podendo editar qualquer perfil
    if (!isAdmin && quemEstaChamando !== targetEmail) {
      return new Response(JSON.stringify({ error: 'Não autorizado' }), { status: 403, headers: CORS });
    }

    // perfil inativo não pode mexer no próprio histórico (entrada, cortes,
    // cruzamentos, guias...) — mesmo sendo dono do e-mail. Olha o perfil
    // GRAVADO no KV, não o que veio no body, pra não dar pra burlar mandando
    // um payload com "ativo: true" direto; só se aplica a quem salva sozinha
    // (self-edit) — admin continua podendo editar perfil inativo normalmente
    if (!isAdmin) {
      const atualRaw = await env.MENU_DATA.get('perfil:' + targetEmail);
      const atual = atualRaw ? JSON.parse(atualRaw) : null;
      if (atual?.ativo === false) {
        return new Response(JSON.stringify({ error: 'Esse perfil está inativo — só a admin pode editar os dados dele agora.' }), { status: 403, headers: CORS });
      }
    }

    // salvar histórico
    const histKey = 'historico:' + targetEmail;
    const histRaw = await env.MENU_DATA.get(histKey);
    const hist = histRaw ? JSON.parse(histRaw) : [];
    hist.unshift({
      quem: isAdmin ? 'admin' : quemEstaChamando,
      quando: Date.now(),
      solicitacao: body.solicitacao || '',
      snapshot: { historia: body.historia || {}, guias: body.guias || {}, cruzamentos: body.cruzamentos || {} }
    });
    if (hist.length > 20) hist.splice(20);
    await env.MENU_DATA.put(histKey, JSON.stringify(hist));

    // flags de controle, não fazem parte do perfil salvo
    const enviarBoasVindas = isAdmin && !!body.enviarBoasVindas;
    const darAcessoCalendario = isAdmin && !!body.darAcessoCalendario;
    const darAcessoDrive = isAdmin && !!body.darAcessoDrive;
    const enviarDesativacao = isAdmin && !!body.enviarDesativacao;
    delete body.enviarBoasVindas;
    delete body.darAcessoCalendario;
    delete body.darAcessoDrive;
    delete body.enviarDesativacao;

    body.atualizadoEm = Date.now();
    await env.MENU_DATA.put('perfil:' + targetEmail, JSON.stringify(body));
    await perfilIndiceAdicionar(env.MENU_DATA, targetEmail);

    // espera todos terminarem (em vez de só disparar e esquecer) pra poder
    // contar pra admin se realmente deu certo, com o motivo quando não deu
    const resultado = { ok: true };
    if (darAcessoCalendario) {
      resultado.agenda = await gcalDarAcessoAgenda(env, targetEmail);
    }
    if (darAcessoDrive) {
      resultado.drive = await gdriveDarAcessoPasta(env, targetEmail);
    }
    // manda o e-mail sempre que algum acesso foi de fato concedido (agenda
    // ou Drive), mesmo que o checkbox geral de boas-vindas não esteja
    // marcado — conceder acesso e avisar sobre ele andam juntos
    const comAgenda = darAcessoCalendario && resultado.agenda?.ok;
    const comDrive = darAcessoDrive && resultado.drive?.ok;
    if (enviarBoasVindas || comAgenda || comDrive) {
      resultado.email = await enviarEmailBoasVindas(env, { email: targetEmail, nome: body.nome || '', comAgenda, comDrive });
    }
    if (enviarDesativacao) {
      resultado.emailDesativacao = await enviarEmailDesativacao(env, { email: targetEmail, nome: body.nome || '', motivo: (body.historia || {}).motivo_saida || '' });
    }

    return new Response(JSON.stringify(resultado), { status: 200, headers: CORS });
  }

  // PUT — ações rápidas que NÃO reescrevem o perfil (hoje só reenviar e-mail
  // de boas-vindas / dar acesso à agenda ou ao Drive de novo) — ao contrário
  // do POST, não mexe em nenhum outro campo do perfil já salvo
  if (request.method === 'PUT') {
    if (!isAdmin) return new Response(JSON.stringify({ error: 'Não autorizado' }), { status: 401, headers: CORS });

    let body;
    try { body = await request.json(); }
    catch (e) { return new Response(JSON.stringify({ error: 'JSON inválido' }), { status: 400, headers: CORS }); }

    const targetEmail = (body.email || '').toLowerCase();
    if (!targetEmail) return new Response(JSON.stringify({ error: 'E-mail obrigatório' }), { status: 400, headers: CORS });

    const data = await env.MENU_DATA.get('perfil:' + targetEmail);
    if (!data) return new Response(JSON.stringify({ error: 'Perfil não encontrado' }), { status: 404, headers: CORS });
    const perfil = JSON.parse(data);

    const enviarBoasVindas = !!body.enviarBoasVindas;
    const darAcessoCalendario = !!body.darAcessoCalendario;
    const darAcessoDrive = !!body.darAcessoDrive;
    const enviarDesativacao = !!body.enviarDesativacao;

    const resultado = { ok: true };
    if (darAcessoCalendario) resultado.agenda = await gcalDarAcessoAgenda(env, targetEmail);
    if (darAcessoDrive) resultado.drive = await gdriveDarAcessoPasta(env, targetEmail);
    // mesma regra do POST: acesso concedido (agenda ou Drive) já basta pra
    // mandar o e-mail, independente do checkbox geral de boas-vindas
    const comAgenda = darAcessoCalendario && resultado.agenda?.ok;
    const comDrive = darAcessoDrive && resultado.drive?.ok;
    if (enviarBoasVindas || comAgenda || comDrive) {
      resultado.email = await enviarEmailBoasVindas(env, { email: targetEmail, nome: perfil.nome || '', comAgenda, comDrive });
    }
    if (enviarDesativacao) {
      resultado.emailDesativacao = await enviarEmailDesativacao(env, { email: targetEmail, nome: perfil.nome || '', motivo: body.motivo || perfil.historia?.motivo_saida || '' });
    }

    return new Response(JSON.stringify(resultado), { status: 200, headers: CORS });
  }

  // DELETE — apaga um perfil de vez (ex: lixo de dados antigo, conta de
  // teste, duplicata). Não dá pra desfazer. Tira do índice também, pra não
  // sobrar referência a uma chave que não existe mais. O histórico
  // (historico:<email>) fica órfão, mas é inofensivo — só é lido pelo
  // e-mail, nunca listado sozinho.
  if (request.method === 'DELETE') {
    if (!isAdmin) return new Response(JSON.stringify({ error: 'Não autorizado' }), { status: 401, headers: CORS });

    let body;
    try { body = await request.json(); }
    catch (e) { return new Response(JSON.stringify({ error: 'JSON inválido' }), { status: 400, headers: CORS }); }

    const targetEmail = (body.email || '').toLowerCase();
    if (!targetEmail) return new Response(JSON.stringify({ error: 'E-mail obrigatório' }), { status: 400, headers: CORS });

    await env.MENU_DATA.delete('perfil:' + targetEmail);
    const indice = await perfilIndiceObter(env.MENU_DATA);
    const novoIndice = indice.filter(e => e !== targetEmail);
    if (novoIndice.length !== indice.length) {
      await env.MENU_DATA.put(PERFIL_INDICE_KEY, JSON.stringify(novoIndice));
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: CORS });
  }

  return new Response('Method not allowed', { status: 405, headers: CORS });
}
