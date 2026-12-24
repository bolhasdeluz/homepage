// Localização ao vivo da página /viagem, pra quem recebe o link /viagem-ao-vivo.
//   POST   grava a posição (só com a chave da dona, header X-Viagem-Dono)
//   GET    lê a posição (só com o código secreto da viagem, header X-Viagem)
//   DELETE para de compartilhar e apaga na hora
// Aqui fica só o hash da chave: o repositório é público. Nada disso entra em
// histórico: cada gravação substitui a anterior e some sozinha.
const HASH_DONO = '9fcc5c048ab8c1358e1925b0eab1d53569c094feef4e3c5a1b4f3f886b0182ee';
const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const resp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: H });

const codigo = req => {
  const v = req.headers.get('X-Viagem') || '';
  return /^[a-f0-9]{32}$/.test(v) ? 'viagem-ao-vivo:' + v : null;
};
async function ehDona(req) {
  const k = req.headers.get('X-Viagem-Dono') || '';
  if (!k || k.length > 100) return false;
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('') === HASH_DONO;
}
// Caminho rápido: guarda a última posição no cache do Cloudflare a cada envio
// (uns 15 s) e só grava no KV uma vez por minuto, pra não gastar a cota do site.
// Se quem olha cair em outro data center, vale o KV, que demora até uns 2 min.
const chaveCache = c => new Request('https://viagem-ao-vivo.interno/' + c.split(':')[1]);
const cache = () => globalThis.caches?.default;

const num = (x, a, b) => typeof x === 'number' && isFinite(x) && x >= a && x <= b ? x : null;
const txt = x => String(x ?? '').slice(0, 80);
const ponto = p => Array.isArray(p) && num(p[0], -90, 90) !== null && num(p[1], -180, 180) !== null ? [p[0], p[1]] : null;
const lista = l => (Array.isArray(l) ? l : []).slice(0, 12).map(k => ({ n: txt(k?.n), h: num(k?.h, 0, 1e14), p: ponto(k?.p) }));
const linha = (l, max) => (Array.isArray(l) ? l : []).slice(0, max).filter(ponto);
const trechos = l => (Array.isArray(l) ? l : []).slice(0, 80).map(k => ({ p: ponto(k?.p), i: num(k?.i, 0, 1e14), f: num(k?.f, 0, 1e14) })).filter(k => k.p && k.i && k.f);

export async function onRequestGet({ request, env }) {
  const c = codigo(request);
  if (!c) return resp({ erro: 'link' }, 400);
  let d = null;
  try { const r = await cache()?.match(chaveCache(c)); if (r) d = await r.json(); } catch (e) {}
  if (!d || Date.now() - d.rx > 45000) {
    const k = await env.MENU_DATA.get(c, { type: 'json' });
    if (k && (!d || (k.rx || 0) > d.rx)) d = k;
  }
  return d ? resp(d) : resp({ erro: 'nada' }, 404);
}
export async function onRequestPost({ request, env }) {
  if (!(await ehDona(request))) return resp({ erro: 'chave' }, 403);
  const c = codigo(request);
  if (!c) return resp({ erro: 'link' }, 400);
  const cru = await request.text();
  if (cru.length > 90000) return resp({ erro: 'tamanho' }, 413);
  let b; try { b = JSON.parse(cru); } catch (e) { return resp({ erro: 'json' }, 400); }
  const lat = num(b?.p?.[0], -90, 90), lon = num(b?.p?.[1], -180, 180);
  if (lat === null || lon === null) return resp({ erro: 'posicao' }, 400);
  const st = ['on', 'pausa', 'fim', 'chegou'].includes(b.st) ? b.st : 'on';
  const d = { rx: Date.now(), vs: num(b.vs, 0, 1e14) || 0, t: num(b.t, 0, 1e14), p: [lat, lon], v: num(b.v, 0, 400) || 0, st, par: num(b.par, 0, 1e14) || 0,
    et: lista(b.et), ok: lista(b.ok), dest: txt(b.dest), cheg: num(b.cheg, 0, 1e14) || 0,
    tr: linha(b.tr, 1500).map(q => [q[0], q[1], num(q[2], -1, 400) || 0]), rs: linha(b.rs, 400).map(ponto), pr: trechos(b.pr), ln: trechos(b.ln) };
  let rapido = false;
  try {
    if (cache()) { await cache().put(chaveCache(c), new Response(JSON.stringify(d), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=90' } })); rapido = true; }
  } catch (e) {}
  if (b.kv || !rapido) await env.MENU_DATA.put(c, JSON.stringify(d), { expirationTtl: st === 'fim' ? 3600 : 6 * 3600 });
  return resp({ ok: true, rapido });
}
export async function onRequestDelete({ request, env }) {
  if (!(await ehDona(request))) return resp({ erro: 'chave' }, 403);
  const c = codigo(request);
  if (!c) return resp({ erro: 'link' }, 400);
  await env.MENU_DATA.delete(c);
  try { await cache()?.delete(chaveCache(c)); } catch (e) {}
  return resp({ ok: true });
}
