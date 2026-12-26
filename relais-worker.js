// Relais de notification : n'envoie à ntfy que pour le compte équipe connecté à Firebase.
const APP = 'https://omarlouati-crypto.github.io';
const PROJECT = 'maintenance-hotel';
const EMAIL = 'equipe@maintenance-hotel.app';
const JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (s) => JSON.parse(new TextDecoder().decode(bytes(s)));

async function verify(token) {
  const [h, p, s] = String(token).split('.');
  const head = json(h), c = json(p), now = Date.now() / 1000;
  if (head.alg !== 'RS256' || c.aud !== PROJECT || c.iss !== 'https://securetoken.google.com/' + PROJECT) return false;
  if (!(c.exp > now) || c.email !== EMAIL) return false;
  const jwk = (await (await fetch(JWKS)).json()).keys.find((k) => k.kid === head.kid);
  if (!jwk) return false;
  const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', jwk, alg, false, ['verify']);
  return crypto.subtle.verify(alg, key, bytes(s), new TextEncoder().encode(h + '.' + p));
}

export default {
  async fetch(request) {
    const cors = { 'Access-Control-Allow-Origin': APP };
    const reply = (status, text) => new Response(text, { status, headers: cors });
    if (request.method !== 'POST' || request.headers.get('Origin') !== APP) return reply(403, 'refusé');
    try {
      const body = await request.text();
      if (body.length > 4000) return reply(413, 'trop long');
      const d = JSON.parse(body);
      if (!(await verify(d.token))) return reply(401, 'connexion refusée');
      if (!/^bhs-[a-z0-9]{20}$/.test(d.topic)) return reply(400, 'canal invalide');
      const r = await fetch('https://ntfy.sh', {
        method: 'POST',
        body: JSON.stringify({
          topic: d.topic,
          title: String(d.title || '').slice(0, 100),
          message: String(d.message || '').slice(0, 500),
          priority: Math.min(5, Math.max(1, Number(d.priority) || 3)),
          tags: [String(d.tag || 'wrench').slice(0, 40)],
        }),
      });
      return reply(r.status, r.ok ? 'ok' : 'ntfy : ' + (await r.text()).slice(0, 150));
    } catch (e) {
      return reply(400, 'demande invalide');
    }
  },
};
