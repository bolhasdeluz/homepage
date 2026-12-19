// Cloudflare Pages Function: /api/amigo-secreto
//
// Confirmação de presença na confraternização, aberta (sem login — qualquer
// um com o link se cadastra com nome e e-mail). Cada pessoa escolhe também,
// à parte, se entra no Amigo Secreto (com o valor que acha bom pro presente)
// e se vai participar do karaokê (pro racha do aluguel do equipamento) — só
// quem marcou Amigo Secreto entra no sorteio. Sorteio e reset protegidos por
// admin (mesmo ehAdmin usado no resto do site). O sorteio manda, por e-mail
// (Resend), quem cada pessoa tirou — o botão "pedir sugestão de presente"
// dentro desse e-mail é tratado em /api/amigo-secreto-pedir.js (link direto,
// sem precisar logar).

import { ehAdmin } from '../_lib/admin-auth.js';
import {
  CHAVE_PARTICIPANTES, CHAVE_SORTEIO,
  obterParticipantes, obterSorteio,
  validarEmail, gerarId, gerarToken,
  enviarEmail, emailRevelacao, sortearCiclo,
  valorMedioSugerido,
} from '../_lib/amigo-secreto.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Password, Authorization',
  'Content-Type': 'application/json',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}

export async function onRequest(context) {
  const { request, env } = context;
  const KV = env.MENU_DATA;
  if (!KV) return json({ error: 'KV não configurado.' }, 500);

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (request.method === 'GET') {
    const participantes = await obterParticipantes(KV);
    const sorteio = await obterSorteio(KV);
    const doAmigoSecreto = participantes.filter(p => p.amigoSecreto);
    // pro público, só o nome (lista de "quem confirmou presença"); pra admin
    // (mesmo Authorization: Bearer já usado no sortear/resetar), a ficha
    // completa de cada um — é aqui que a admin vê quem marcou o quê e o
    // e-mail de cada pessoa
    const admin = await ehAdmin(request, env);
    return json({
      participantes: participantes.map(p => admin
        ? { nome: p.nome, email: p.email, amigoSecreto: !!p.amigoSecreto, valorSugerido: p.valorSugerido, karaoke: !!p.karaoke }
        : { nome: p.nome }),
      total: participantes.length,
      totalAmigoSecreto: doAmigoSecreto.length,
      totalKaraoke: participantes.filter(p => p.karaoke).length,
      sorteado: !!(sorteio && sorteio.feito),
      sorteadoEm: sorteio?.em || null,
      valorMedio: valorMedioSugerido(doAmigoSecreto),
    });
  }

  if (request.method !== 'POST') {
    return json({ error: 'Método não suportado' }, 405);
  }

  let body;
  try { body = await request.json(); }
  catch (e) { return json({ error: 'JSON inválido' }, 400); }

  const acao = body.acao;

  if (acao === 'inscrever') {
    const nome = String(body.nome || '').trim().slice(0, 60);
    const email = String(body.email || '').trim().toLowerCase().slice(0, 120);
    const amigoSecreto = !!body.amigoSecreto;
    const karaoke = !!body.karaoke;
    const valorSugerido = amigoSecreto ? Number(body.valorSugerido) : null;
    if (!nome) {
      return json({ error: 'Preenche seu nome.' }, 400);
    }
    // e-mail só é obrigatório pra quem entra no Amigo Secreto (é por ele que
    // a revelação do sorteio chega) — confirmar só presença/karaokê não
    // precisa de e-mail nenhum
    if (amigoSecreto && (!email || !validarEmail(email))) {
      return json({ error: 'Pra entrar no Amigo Secreto, precisa de um e-mail válido.' }, 400);
    }
    if (email && !validarEmail(email)) {
      return json({ error: 'Esse e-mail não parece válido.' }, 400);
    }
    if (amigoSecreto && !(valorSugerido > 0)) {
      return json({ error: 'Coloca um valor de presente válido (maior que zero) pro Amigo Secreto.' }, 400);
    }
    const sorteio = await obterSorteio(KV);
    if (amigoSecreto && sorteio && sorteio.feito) {
      return json({ error: 'O sorteio do Amigo Secreto já foi feito — você ainda pode confirmar presença, mas não entra mais nesse sorteio.' }, 409);
    }
    const participantes = await obterParticipantes(KV);
    if (email && participantes.some(p => p.email === email)) {
      return json({ error: 'Esse e-mail já confirmou presença!' }, 409);
    }
    participantes.push({ id: gerarId(), nome, email: email || null, amigoSecreto, valorSugerido, karaoke, criadoEm: Date.now() });
    await KV.put(CHAVE_PARTICIPANTES, JSON.stringify(participantes));
    return json({
      ok: true,
      total: participantes.length,
      valorMedio: valorMedioSugerido(participantes.filter(p => p.amigoSecreto)),
    });
  }

  if (acao === 'sortear') {
    if (!(await ehAdmin(request, env))) return json({ error: 'Não autorizado' }, 401);

    const todos = await obterParticipantes(KV);
    const participantes = todos.filter(p => p.amigoSecreto);
    if (participantes.length < 3) {
      return json({ error: 'Precisa de pelo menos 3 pessoas no Amigo Secreto pra sortear (com 2, cada um já sabe que tirou o outro — não tem graça).' }, 400);
    }
    const sorteioAnterior = await obterSorteio(KV);
    if (sorteioAnterior && sorteioAnterior.feito) {
      return json({ error: 'O sorteio já foi feito. Resete antes de sortear de novo.' }, 409);
    }

    const pares = sortearCiclo(participantes);
    const atribuicoes = pares.map(({ de, para }) => ({
      deId: de.id, paraId: para.id, token: gerarToken(), pedidoFeito: false, pedidoEm: null,
    }));
    const sorteio = { feito: true, em: Date.now(), atribuicoes };
    await KV.put(CHAVE_SORTEIO, JSON.stringify(sorteio));

    const valorMedio = valorMedioSugerido(participantes);
    const origem = new URL(request.url).origin;
    for (const a of atribuicoes) {
      const de = participantes.find(p => p.id === a.deId);
      const para = participantes.find(p => p.id === a.paraId);
      if (!de || !para) continue;
      const linkPedir = origem + '/api/amigo-secreto-pedir?token=' + a.token;
      context.waitUntil(enviarEmail(env, {
        to: de.email,
        subject: '🎁 Seu Amigo Secreto saiu!',
        html: emailRevelacao(de.nome, para.nome, linkPedir, valorMedio),
      }));
    }
    return json({ ok: true, total: participantes.length });
  }

  if (acao === 'resetar') {
    if (!(await ehAdmin(request, env))) return json({ error: 'Não autorizado' }, 401);
    await KV.delete(CHAVE_PARTICIPANTES);
    await KV.delete(CHAVE_SORTEIO);
    return json({ ok: true });
  }

  return json({ error: 'Ação inválida' }, 400);
}
