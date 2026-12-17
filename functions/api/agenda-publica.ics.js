// Cloudflare Pages Function: GET /api/agenda-publica.ics
//
// Feed .ics público e somente-leitura com as sessões abertas ao público
// (mesmo filtro "grupo público" usado no calendário — ver sessaoVisivel em
// calendario.html), pra quem da assistência quiser assinar a agenda no
// próprio Google Agenda (Configurações > Adicionar calendário > A partir de
// URL) em vez de só poder baixar evento por evento — assim novas sessões
// aparecem sozinhas quando o Google relê essa URL de tempos em tempos, sem
// precisar reimportar nada. Não exige login nem senha, já que só mostra o
// que qualquer visitante anônimo já vê na página do calendário.

const SESSOES_INDICE_KEY = 'sessao:_index';

async function listarSessoes(KV) {
  let ids = await KV.get(SESSOES_INDICE_KEY, { type: 'json' });
  if (!ids) {
    const list = await KV.list({ prefix: 'sessao:' });
    ids = list.keys.map(k => k.name).filter(n => n !== SESSOES_INDICE_KEY);
  }
  const items = await Promise.all(ids.map(id => KV.get(id, { type: 'json' })));
  return items.filter(Boolean);
}

function sessaoVisivelPublico(s) {
  const grupos = s.grupos || ['publico', 'visitante', 'filhas', 'tamboreiro'];
  return grupos.includes('publico');
}

// mesma máscara do calendario.html (sessaoPublica) — Visita não mostra
// detalhe nenhum pra quem não é da corrente da casa
function mascarar(s) {
  if (s.tipo === 'Visita') {
    return { ...s, nome: 'Sessão de Visita', descricao: 'Visita a outro Ilê' + (s.responsavel ? ' · ' + s.responsavel : ''), responsavel: '' };
  }
  return s;
}

function escICS(v) {
  return String(v || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function pad(n) { return String(n).padStart(2, '0'); }
function dataICS(data) { return data.replace(/-/g, ''); }

function somarDias(dataStr, dias) {
  const d = new Date(dataStr + 'T12:00:00');
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

function vevent(s, dataAlvo, ehAlternativa, agoraStr) {
  const tentativa = !!(s.dataAlternativa && s.data !== s.dataAlternativa);
  const titulo = (tentativa ? '❓ ' : '') + (s.nome || 'Sessão');
  const partes = [];
  if (s.descricao) partes.push(s.descricao);
  if (tentativa) partes.push(`Data ainda não confirmada — pode ser ${s.data} ou ${s.dataAlternativa}.`);
  const desc = partes.join('\n\n');
  const horaAlvo = ehAlternativa ? (s.horaAlternativa || s.hora) : s.hora;

  const linhas = ['BEGIN:VEVENT'];
  linhas.push('UID:' + s.id + (ehAlternativa ? '-alt' : '') + '@bolhasdeluz.ong.br');
  linhas.push('DTSTAMP:' + agoraStr);
  if (horaAlvo) {
    const [h, min] = horaAlvo.split(':');
    const inicio = dataICS(dataAlvo) + 'T' + pad(h) + pad(min) + '00';
    const fim = dataICS(dataAlvo) + 'T' + pad((parseInt(h, 10) + 3) % 24) + pad(min) + '00';
    linhas.push('DTSTART;TZID=America/Sao_Paulo:' + inicio);
    linhas.push('DTEND;TZID=America/Sao_Paulo:' + fim);
  } else {
    linhas.push('DTSTART;VALUE=DATE:' + dataICS(dataAlvo));
    linhas.push('DTEND;VALUE=DATE:' + somarDias(dataAlvo, 1));
  }
  linhas.push('SUMMARY:' + escICS(titulo));
  linhas.push('LOCATION:' + escICS(s.endereco || s.onde || 'Terreiro Bolhas de Luz'));
  if (desc) linhas.push('DESCRIPTION:' + escICS(desc));
  linhas.push('STATUS:' + (tentativa ? 'TENTATIVE' : 'CONFIRMED'));
  linhas.push('END:VEVENT');
  return linhas.join('\r\n');
}

export async function onRequestGet(context) {
  const { env } = context;
  const KV = env.SESSOES_KV;
  if (!KV) return new Response('KV não configurado.', { status: 500 });

  const hoje = new Date();
  const hojeStr = `${hoje.getFullYear()}-${pad(hoje.getMonth() + 1)}-${pad(hoje.getDate())}`;
  const agoraStr = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  const sessoes = await listarSessoes(KV);
  const publicas = sessoes
    .filter(s => s.data >= hojeStr && sessaoVisivelPublico(s))
    .map(mascarar);

  const vevents = [];
  publicas.forEach(s => {
    vevents.push(vevent(s, s.data, false, agoraStr));
    if (s.dataAlternativa) vevents.push(vevent(s, s.dataAlternativa, true, agoraStr));
  });

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Bolhas de Luz//Agenda Publica//PT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Terreiro Bolhas de Luz',
    'X-WR-TIMEZONE:America/Sao_Paulo',
    ...vevents,
    'END:VCALENDAR',
  ].join('\r\n');

  return new Response(ics, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=1800',
    },
  });
}
