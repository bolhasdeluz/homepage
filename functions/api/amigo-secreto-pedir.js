// Cloudflare Pages Function: GET /api/amigo-secreto-pedir?token=...
//
// É o link que fica dentro do botão "🎁 Pedir sugestão de presente" do
// e-mail de revelação do Amigo Secreto — abre direto no navegador (vindo do
// e-mail), sem precisar logar: o token já identifica sozinho quem tirou quem.
// Manda um e-mail pra pessoa sorteada pedindo dicas de presente, com
// reply-to pra quem pediu — assim quem recebe pode simplesmente responder o
// e-mail e cai direto na caixa de quem perguntou, sem o nome dela aparecer
// no corpo da mensagem.

import { obterParticipantes, obterSorteio, CHAVE_SORTEIO, enviarEmail, emailPedido } from '../_lib/amigo-secreto.js';

function pagina({ titulo, mensagem, cor }) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${titulo} — Bolhas de Luz</title>
<style>
body{font-family:Georgia,serif;background:#fff5f7;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
.card{background:#fff;border-radius:14px;padding:34px 28px;max-width:420px;text-align:center;box-shadow:0 8px 32px rgba(196,57,107,.15);border-top:4px solid ${cor || '#c4396b'}}
h1{color:#c4396b;font-size:1.25rem;margin:0 0 12px}
p{color:#5a3a40;font-size:1rem;line-height:1.55;margin:0 0 10px}
a{color:#c4396b}
</style>
</head>
<body><div class="card"><h1>${titulo}</h1><p>${mensagem}</p><p><a href="/">← Voltar ao site</a></p></div></body>
</html>`;
}

function respostaHtml(conteudo, status = 200) {
  return new Response(conteudo, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const KV = env.MENU_DATA;
  const token = new URL(request.url).searchParams.get('token');

  if (!KV) return respostaHtml(pagina({ titulo: 'Ops', mensagem: 'Serviço indisponível no momento.' }), 500);
  if (!token) return respostaHtml(pagina({ titulo: 'Link inválido', mensagem: 'Esse link não é válido.' }), 400);

  const sorteio = await obterSorteio(KV);
  if (!sorteio || !sorteio.feito) {
    return respostaHtml(pagina({ titulo: 'Ops', mensagem: 'O sorteio do Amigo Secreto ainda não foi feito, ou já foi reiniciado.' }), 404);
  }

  const atrib = sorteio.atribuicoes.find(a => a.token === token);
  if (!atrib) {
    return respostaHtml(pagina({ titulo: 'Link inválido', mensagem: 'Esse link não é válido ou é de um sorteio antigo.' }), 404);
  }

  const participantes = await obterParticipantes(KV);
  const de = participantes.find(p => p.id === atrib.deId);
  const para = participantes.find(p => p.id === atrib.paraId);
  if (!de || !para) {
    return respostaHtml(pagina({ titulo: 'Ops', mensagem: 'Não encontrei os participantes desse sorteio.' }), 404);
  }

  if (atrib.pedidoFeito) {
    return respostaHtml(pagina({
      titulo: 'Já pedido! 🎁',
      mensagem: para.nome + ' já recebeu seu pedido de dicas — pode aguardar a resposta por e-mail.',
      cor: '#2a7a60',
    }));
  }

  context.waitUntil(enviarEmail(env, {
    to: para.email,
    subject: '🎁 Seu Amigo Secreto quer te agradar!',
    html: emailPedido(para.nome),
    replyTo: de.email,
  }));

  atrib.pedidoFeito = true;
  atrib.pedidoEm = Date.now();
  await KV.put(CHAVE_SORTEIO, JSON.stringify(sorteio));

  return respostaHtml(pagina({
    titulo: 'Pedido enviado! 🎁',
    mensagem: para.nome + ' vai receber um e-mail pedindo dicas de presente — sem saber que foi você que pediu.',
    cor: '#2a7a60',
  }));
}
