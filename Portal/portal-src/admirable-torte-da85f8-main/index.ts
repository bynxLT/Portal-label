// AI assist for the portal: writes artist bios and checks release details.
// The AI key stays here on the server. It is never sent to the website.

const KEY = Deno.env.get('ANTHROPIC_API_KEY')!;
const MODEL = Deno.env.get('ANTHROPIC_MODEL') ?? 'claude-sonnet-5-5';
const SB = Deno.env.get('https://czngjyotbljezdomehla.supabase.co')!;
const SRK = Deno.env.get('sb_publishable_Hej7BL30CNisfL7gO_na5g_a2NCJxkX')!;
const DAILY_LIMIT = 20; // AI assists per person per day

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Content-Type': 'application/json' };
const reply = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: cors });
const clip = (s: unknown, n: number) => String(s ?? '').slice(0, n);

const SYSTEM: Record<string, string> = {
  bio: 'You write short, professional artist bios for a music label\u2019s artist profiles. Write in third person, 2 to 4 sentences, at most 450 characters, no hashtags, no emojis. Use only facts from the notes. Never invent awards, numbers, collaborations or locations. If the notes are thin, keep the bio short and generic. Return only the bio text.',
  check: 'You review release details for a music distribution label before delivery to streaming stores. Reply with at most 6 short lines, each starting with "- ". Look for: inconsistent capitalization or all-caps titles, featuring artists written in titles instead of credits, missing ISRCs, missing key credits (songwriter, producer), a single with several tracks, tracks without titles, and anything else a store would reject. If everything looks fine, reply with one short line saying so. No preamble.',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const u = await fetch(`${SB}/auth/v1/user`, { headers: { Authorization: req.headers.get('Authorization') ?? '', apikey: SRK } });
    if (!u.ok) return reply({ error: 'Please sign in again.' }, 401);
    const uid = (await u.json()).id;

    const day = new Date().toISOString().slice(0, 10);
    const h = { apikey: SRK, Authorization: `Bearer ${SRK}`, 'Content-Type': 'application/json' };
    const cur = await (await fetch(`${SB}/rest/v1/ai_usage?user_id=eq.${uid}&day=eq.${day}&select=n`, { headers: h })).json();
    const n = cur[0]?.n ?? 0;
    if (n >= DAILY_LIMIT) return reply({ error: `You\u2019ve used today\u2019s ${DAILY_LIMIT} AI assists. Try again tomorrow.` }, 429);

    const body = await req.json();
    let content = '';
    if (body.task === 'bio') content = `Artist name: ${clip(body.name, 80)}\nInstagram: ${clip(body.instagram, 80)}\nNotes from the artist:\n${clip(body.notes, 1200)}`;
    else if (body.task === 'check') content = clip(JSON.stringify(body.release), 4000);
    else return reply({ error: 'Unknown request.' }, 400);

    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 400, system: SYSTEM[body.task], messages: [{ role: 'user', content }] }),
    });
    if (!r.ok) { console.error(await r.text()); return reply({ error: 'AI assist is unavailable right now.' }, 502); }
    const j = await r.json();

    await fetch(`${SB}/rest/v1/ai_usage`, { method: 'POST', headers: { ...h, Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ user_id: uid, day, n: n + 1 }) });
    return reply({ text: (j.content?.[0]?.text ?? '').trim() });
  } catch (e) {
    console.error(e);
    return reply({ error: 'AI assist is unavailable right now.' }, 500);
  }
});
