// Helpers compartilhados entre /api/amigo-secreto (inscrição/sorteio) e
// /api/amigo-secreto-pedir (o botão "Pedir sugestão de presente" dentro do
// e-mail de revelação) — tudo guardado na mesma KV (MENU_DATA) usada pelo
// resto do site, sob as chaves "amigosecreto:participantes" e
// "amigosecreto:sorteio".

export const CHAVE_PARTICIPANTES = 'amigosecreto:participantes';
export const CHAVE_SORTEIO = 'amigosecreto:sorteio';

export async function obterParticipantes(KV) {
  return (await KV.get(CHAVE_PARTICIPANTES, { type: 'json' })) || [];
}

export async function obterSorteio(KV) {
  return await KV.get(CHAVE_SORTEIO, { type: 'json' });
}

export function validarEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function gerarId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function gerarToken() {
  return crypto.randomUUID().replace(/-/g, '');
}

function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function fmt(valor) {
  return 'R$ ' + Number(valor || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// valor combinado do amigo secreto = média do que cada pessoa achou um bom
// limite pra gastar no presente (campo valorSugerido, preenchido na
// inscrição) — null quando ninguém preencheu nada ainda
export function valorMedioSugerido(participantes) {
  const valores = participantes.map(p => Number(p.valorSugerido)).filter(v => v > 0);
  if (!valores.length) return null;
  return valores.reduce((a, b) => a + b, 0) / valores.length;
}

// ── Envio via Resend — mesma conta/remetente já usado em cartinha-email.js.
// replyTo (opcional) faz quem receber e responder o e-mail cair direto na
// caixa de quem pediu, sem precisar revelar o nome dela no corpo do e-mail.
export async function enviarEmail(env, { to, subject, html, replyTo }) {
  const RESEND_KEY = env.RESEND_API_KEY;
  if (!RESEND_KEY) { console.error('amigo-secreto: RESEND_API_KEY não configurada'); return; }
  const body = {
    from: 'Bolhas de Luz <notificacoes@bolhasdeluz.ong.br>',
    to: [to],
    subject,
    html,
  };
  if (replyTo) body.reply_to = replyTo;
  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const detalhe = await resp.text().catch(() => '');
    console.error('amigo-secreto: Resend recusou o envio', resp.status, detalhe);
  }
}

export function emailRevelacao(nomeQuemTirou, nomeSorteado, linkPedir, valorMedio) {
  const linhaValor = valorMedio
    ? `<p style="color:#2a1a22;font-size:14px;margin-bottom:18px;text-align:center">💰 Valor combinado pelo grupo: <b>${fmt(valorMedio)}</b> (média do que cada uma achou um bom limite)</p>`
    : '';
  return `
    <div style="font-family:Georgia,serif;max-width:480px;margin:0 auto;padding:24px;background:#fff5f7;border-radius:12px">
      <h2 style="font-family:Georgia,serif;color:#c4396b;margin-bottom:4px">🎁 Amigo Secreto — Bolhas de Luz</h2>
      <p style="color:#2a1a22;font-size:15px;margin:18px 0 10px">Oi, ${escHtml(nomeQuemTirou)}! No sorteio deste ano, você tirou:</p>
      <div style="padding:18px;background:#fff;border-radius:8px;border:1px solid rgba(196,57,107,.15);text-align:center;margin-bottom:18px">
        <span style="font-family:Georgia,serif;font-size:1.3rem;font-weight:700;color:#c4396b">${escHtml(nomeSorteado)}</span>
      </div>
      ${linhaValor}
      <p style="color:#8a6070;font-size:13px;margin-bottom:22px">Psiu — é segredo! Não conta pra ninguém quem você tirou 🤫</p>
      <div style="text-align:center;margin-bottom:14px">
        <a href="${linkPedir}" style="display:inline-block;background:#c4396b;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:700;font-size:14px">🎁 Pedir sugestão de presente</a>
      </div>
      <p style="color:#8a6070;font-size:12px;text-align:center">Clicando aí, a pessoa que você tirou recebe um e-mail pedindo dicas de presente — sem saber que foi você que pediu.</p>
    </div>`;
}

export function emailPedido(nomeSorteado) {
  return `
    <div style="font-family:Georgia,serif;max-width:480px;margin:0 auto;padding:24px;background:#fff5f7;border-radius:12px">
      <h2 style="font-family:Georgia,serif;color:#c4396b;margin-bottom:4px">🎁 Seu Amigo Secreto quer te agradar!</h2>
      <p style="color:#2a1a22;font-size:15px;margin:18px 0 10px">Oi, ${escHtml(nomeSorteado)}! Quem te tirou no Amigo Secreto da casa gostaria de saber o que você gostaria de ganhar 💝</p>
      <p style="color:#2a1a22;font-size:15px;margin-bottom:4px">Responde este e-mail contando suas preferências, ideias de presente, cor favorita, o que você anda precisando... qualquer dica ajuda! ✦</p>
      <p style="color:#8a6070;font-size:12px;text-align:center;margin-top:20px">Terreiro Bolhas de Luz</p>
    </div>`;
}

function embaralhar(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// derangement simples: embaralha e forma um único ciclo (cada um tira o
// próximo da fila embaralhada) — garante que ninguém tira a si mesmo,
// desde que n >= 2
export function sortearCiclo(participantes) {
  const emb = embaralhar(participantes);
  const n = emb.length;
  return emb.map((p, i) => ({ de: p, para: emb[(i + 1) % n] }));
}
