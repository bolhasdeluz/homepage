// Verifica se quem está chamando uma API administrativa é mesmo admin.
// Aceita QUALQUER UMA das duas coisas (pra não quebrar os dois jeitos que
// o site já usa pra entrar como admin):
//   1) a senha única de admin (header X-Admin-Password), comparada com
//      a variável de ambiente ADMIN_PASSWORD configurada no Cloudflare —
//      NUNCA com um valor fixo no código;
//   2) um Firebase ID token de verdade (header Authorization: Bearer <token>)
//      de uma conta cujo email está na lista de admins abaixo — cobre quem
//      já está logada com a conta Google de admin e nunca digitou senha.
//
// O ID token é verificado de verdade contra o Firebase (accounts:lookup),
// então não dá pra forjar só mandando um email no header.

// mesma apiKey pública já exposta no client (firebaseConfig do index.html) — não é segredo
const FIREBASE_API_KEY = 'AIzaSyDZ_vFMHZ7t7nyJWJPRfD280VZzagqY5Ws';

// mesma lista usada em index.html (ADMIN_EMAILS) — se mudar lá, mudar aqui também
export const ADMIN_EMAILS = ['bolhasdeluz@gmail.com', 'annagomes.bdl@gmail.com'];

async function emailDoIdToken(idToken) {
  try {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.users?.[0]?.email || null;
  } catch (e) {
    return null;
  }
}

// Verifica de verdade quem está chamando, pelo ID token do Firebase (header
// Authorization: Bearer <token>) — devolve o e-mail real da conta logada, ou
// null se não tiver token ou ele não for válido. Usado nos endpoints onde
// importa saber QUEM é a pessoa (não só se é admin), tipo "essa reserva de
// rifa é mesmo sua?" — antes esses lugares confiavam direto num header
// X-User-Email mandado pelo próprio navegador, fácil de forjar com curl.
export async function emailVerificado(request) {
  const auth = request.headers.get('Authorization') || '';
  const idToken = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!idToken) return null;
  const email = await emailDoIdToken(idToken);
  return email ? email.toLowerCase() : null;
}

export async function ehAdmin(request, env) {
  const senha = request.headers.get('X-Admin-Password');
  if (senha && env.ADMIN_PASSWORD && senha === env.ADMIN_PASSWORD) return true;

  const email = await emailVerificado(request);
  return !!email && ADMIN_EMAILS.includes(email);
}
