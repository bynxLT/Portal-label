// Ana Hill artist portal 1.0
// Artists: Balance, Submit music, My releases, Profile.
// Label (admin): Artists, Releases, Payouts.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import * as CFG from './config.js';

const sb = createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
const MAX_MB = CFG.MAX_UPLOAD_MB || 50;
const BUCKET = 'releases';
const IMPRINTS = [
  { code: 'AHMG', name: 'Ana Hill Music Group' },
  { code: 'CKG', name: 'Copyright Kids Group' },
  { code: 'DSG', name: 'Dead School Girls Recordings' },
];
const KINDS = {
  royalty: { label: 'Streaming royalties', sign: 1 },
  sync: { label: 'Sync / licensing fee', sign: 1 },
  advance: { label: 'Advance', sign: 1 },
  recoup: { label: 'Recoupment', sign: -1 },
  payout: { label: 'Payout sent', sign: -1 },
  adjust: { label: 'Adjustment', sign: 0 },
  opening: { label: 'Opening balance', sign: 0 },
};
const REL_STATUS = { submitted: 'Submitted', in_review: 'In review', approved: 'Approved', delivered: 'Delivered' };
const METHODS = ['PayPal', 'Cash App', 'Zelle', 'Venmo', 'Check by mail'];

let me = null;          // signed-in profile row
let recovering = false; // true while setting a new password from an email link
let renderSeq = 0;

/* ---------- small helpers ---------- */
const $ = (s) => document.querySelector(s);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}
const usd = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n) || 0);
const day = (d) => { if (!d) return ''; const x = new Date(d.length === 10 ? d + 'T12:00:00' : d); return isNaN(x) ? '' : x.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const imprintName = (c) => (IMPRINTS.find((i) => i.code === c) || {}).name || '';
const safeName = (s) => String(s).normalize('NFKD').replace(/[^\w.\-]+/g, '_').slice(-80);
const field = (label, input, hint) => h('label', { class: 'f' }, label, hint ? h('small', { text: hint }) : null, input);
const pill = (status, text) => h('span', { class: 'pill ' + status, text: text || status });
let toastT;
function toast(msg, err) { const t = $('#toast'); t.textContent = msg; t.className = err ? 'err' : ''; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4200); }
function friendly(e) {
  const m = (e && (e.message || e.error_description)) || String(e || '');
  if (/Invalid login/i.test(m)) return 'That email and password don’t match. Try again or reset your password.';
  if (/Email not confirmed/i.test(m)) return 'Verify your email first. Check your inbox for the link.';
  if (/exceeded the maximum allowed size|Payload too large|413/i.test(m)) return `A file is too large. Keep each file under ${MAX_MB} MB.`;
  if (/row-level security|permission denied/i.test(m)) return 'You don’t have permission to do that.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Couldn’t reach the server. Check your connection and try again.';
  return m || 'Something went wrong. Try again.';
}
// Run an async action with the button disabled; returns true on success
async function busy(btn, label, fn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = label;
  try { await fn(); return true; } catch (e) { console.error(e); toast(friendly(e), true); return false; }
  finally { btn.disabled = false; btn.textContent = old; }
}
const must = ({ data, error }) => { if (error) throw error; return data; };
const signedUrls = new Map();
async function signed(path) {
  if (!path) return null;
  const hit = signedUrls.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error) return null;
  signedUrls.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60e3 });
  return data.signedUrl;
}
function summary(entries, requests) {
  const total = entries.reduce((a, e) => a + Number(e.amount), 0);
  const paid = -entries.filter((e) => e.kind === 'payout').reduce((a, e) => a + Number(e.amount), 0);
  const pending = requests.filter((r) => r.status === 'pending');
  const pendingAmt = pending.reduce((a, r) => a + Number(r.amount), 0);
  return { total, paid, pending, pendingAmt, available: Math.round((total - pendingAmt) * 100) / 100 };
}
function ledgerRow(e, onRemove) {
  const amt = Number(e.amount);
  return h('div', { class: 'item led' },
    h('span', { class: 'ttl', text: e.description || (KINDS[e.kind] || {}).label || 'Entry' }),
    h('span', { class: 'money' + (amt >= 0 ? ' pos' : ''), text: (amt >= 0 ? '+' : '−') + usd(Math.abs(amt)) }),
    h('span', { class: 'meta' }, `${(KINDS[e.kind] || {}).label || ''} · ${day(e.entry_date)}`,
      onRemove ? h('span', null, ' · ', h('button', { class: 'x', type: 'button', onclick: onRemove, text: 'Remove' })) : null));
}

/* ---------- shell and routing ---------- */
const ARTIST_TABS = [['balance', 'Balance'], ['submit', 'Submit music'], ['releases', 'My releases'], ['profile', 'Profile']];
const ADMIN_TABS = [['artists', 'Artists'], ['queue', 'Releases'], ['payouts', 'Payouts']];

function shell(tabs, current, counts = {}) {
  $('#top').hidden = false;
  $('#who').textContent = me.is_admin ? 'Label desk · ' + me.email : (me.artist_name || me.email);
  $('#tabs').replaceChildren(...tabs.map(([k, l]) => h('a', { href: '#' + k, 'aria-current': k === current ? 'page' : null }, l, counts[k] ? h('span', { class: 'count', text: counts[k] }) : null)));
}
function page(...nodes) { $('#main').replaceChildren(...nodes); window.scrollTo(0, 0); }

async function render() {
  const seq = ++renderSeq;
  const stale = () => seq !== renderSeq;
  const { data: { session } } = await sb.auth.getSession();
  if (recovering) return viewNewPassword();
  if (!session) { me = null; return viewAuth(location.hash === '#signup' ? 'signup' : 'signin'); }
  if (!me || me.id !== session.user.id) {
    const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
    if (error || !data) { $('#top').hidden = true; return page(h('div', { class: 'panel' }, h('h2', { text: 'We couldn’t load your account' }), h('p', { class: 'muted', text: error ? friendly(error) : 'Your profile is missing. Contact the label.' }), h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: signOut, text: 'Sign out' })))); }
    me = data;
  }
  if (stale()) return;
  let v = location.hash.slice(1);
  if (me.is_admin) {
    if (v.startsWith('a-')) return viewArtistDetail(v.slice(2), stale);
    if (!ADMIN_TABS.some((t) => t[0] === v)) v = 'artists';
    const counts = await adminCounts();
    if (stale()) return;
    shell(ADMIN_TABS, v, counts);
    return ({ artists: viewArtists, queue: viewQueue, payouts: viewPayouts })[v](stale);
  }
  if (me.status !== 'approved') return viewPending();
  if (!ARTIST_TABS.some((t) => t[0] === v)) v = 'balance';
  shell(ARTIST_TABS, v);
  return ({ balance: viewBalance, submit: viewSubmit, releases: viewMyReleases, profile: viewProfile })[v](stale);
}
window.addEventListener('hashchange', render);
sb.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') { recovering = true; render(); }
  else if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') { if (event === 'SIGNED_OUT') me = null; render(); }
});
async function signOut() { await sb.auth.signOut(); me = null; location.hash = ''; render(); }
$('#logout').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try { await signOut(); toast('Logged out'); } finally { btn.disabled = false; }
});

/* ---------- signed out ---------- */
function viewAuth(mode) {
  $('#top').hidden = true;
  const logo = h('div', { class: 'logo' }, h('img', { class: 'on-light', src: 'assets/ana-hill-music-group-stacked.svg', alt: 'Ana Hill Music Group' }), h('img', { class: 'on-dark', src: 'assets/ana-hill-music-group-stacked-white.svg', alt: '' }));
  const email = h('input', { id: 'au-email', type: 'email', autocomplete: 'email', required: true });
  const pass = h('input', { id: 'au-pass', type: 'password', autocomplete: mode === 'signup' ? 'new-password' : 'current-password', minlength: '8', required: true });
  const name = h('input', { id: 'au-name', autocomplete: 'nickname', maxlength: '80', required: true });
  const btn = h('button', { class: 'btn', type: 'submit', text: mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Sign in' });
  const form = h('form', { class: 'panel', novalidate: true },
    mode === 'signup' ? field('Artist name', name) : null,
    field('Email', email),
    mode !== 'forgot' ? field('Password', pass, mode === 'signup' ? 'At least 8 characters' : null) : null,
    btn,
    h('div', { class: 'links' },
      mode === 'signin' ? h('a', { href: '#signup', text: 'New artist? Create an account' }) : h('button', { class: 'linkbtn', type: 'button', onclick: () => viewAuth('signin'), text: 'Back to sign in' }),
      mode === 'signin' ? h('button', { class: 'linkbtn', type: 'button', onclick: () => viewAuth('forgot'), text: 'Forgot password?' }) : null));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const em = email.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(em)) return toast('Enter a valid email address.', true);
    if (mode === 'forgot') {
      await busy(btn, 'Sending…', async () => { must(await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin })); toast('Check your email for a reset link.'); });
      return;
    }
    if (pass.value.length < 8) return toast('Passwords need at least 8 characters.', true);
    if (mode === 'signup') {
      if (!name.value.trim()) return toast('Add your artist name.', true);
      const ok = await busy(btn, 'Creating…', async () => must(await sb.auth.signUp({ email: em, password: pass.value, options: { data: { artist_name: name.value.trim() }, emailRedirectTo: location.origin } })));
      if (ok) page(h('div', { class: 'auth' }, logo, h('div', { class: 'panel' }, h('h2', { text: 'Check your email' }), h('p', { text: `We sent a link to ${em}. Click it to verify your account. The label then approves new artists, usually within a day or two.` }))));
      return;
    }
    await busy(btn, 'Signing in…', async () => { must(await sb.auth.signInWithPassword({ email: em, password: pass.value })); location.hash = ''; });
  });
  page(h('div', { class: 'auth' }, logo,
    h('div', null, h('h1', { text: mode === 'signup' ? 'Join the label' : mode === 'forgot' ? 'Reset your password' : 'Artist portal' }),
      h('p', { class: 'muted', text: mode === 'forgot' ? 'We’ll email you a link to choose a new password.' : 'Submit your music and check your balance.' })),
    form));
}
function viewNewPassword() {
  $('#top').hidden = true;
  const pass = h('input', { id: 'np-pass', type: 'password', autocomplete: 'new-password', minlength: '8' });
  const btn = h('button', { class: 'btn', type: 'submit', text: 'Save new password' });
  const form = h('form', { class: 'panel', novalidate: true }, field('New password', pass, 'At least 8 characters'), btn);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (pass.value.length < 8) return toast('Passwords need at least 8 characters.', true);
    if (await busy(btn, 'Saving…', async () => must(await sb.auth.updateUser({ password: pass.value })))) { recovering = false; toast('Password saved'); location.hash = ''; render(); }
  });
  page(h('div', { class: 'auth' }, h('h1', { text: 'Choose a new password' }), form));
}
function viewPending() {
  $('#top').hidden = false; $('#tabs').replaceChildren(); $('#who').textContent = me.artist_name || me.email;
  const rejected = me.status === 'rejected';
  page(h('div', { class: 'panel' },
    h('h2', { text: rejected ? 'Your application wasn’t approved' : 'Thanks for signing up' }),
    h('p', { text: rejected ? 'The label isn’t taking you on right now. If you think this is a mistake, contact the label directly.' : 'The label reviews every new artist. You’ll be able to submit music and see your balance as soon as you’re approved.' }),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: () => { me = null; render(); }, text: 'Check again' }), h('button', { class: 'btn ghost', onclick: signOut, text: 'Sign out' }))));
}

/* ---------- artist: balance ---------- */
async function viewBalance(stale) {
  const [entries, reqs] = await Promise.all([
    sb.from('ledger_entries').select('*').eq('artist', me.id).order('entry_date', { ascending: false }).order('created_at', { ascending: false }).then(must),
    sb.from('payout_requests').select('*').eq('artist', me.id).order('created_at', { ascending: false }).then(must),
  ]).catch((e) => { toast(friendly(e), true); return [[], []]; });
  if (stale()) return;
  const sm = summary(entries, reqs);
  const amount = h('input', { id: 'pay-amount', type: 'number', min: '25', step: '0.01', inputmode: 'decimal', value: sm.available.toFixed(2) });
  const note = h('input', { id: 'pay-note', maxlength: '200' });
  const sendTo = me.payout_method ? me.payout_method + (me.payout_handle ? ' · ' + me.payout_handle : '') : '';
  const sendBtn = h('button', { class: 'btn', type: 'submit', text: 'Send request' });
  const payForm = h('form', { class: 'panel', hidden: true, novalidate: true },
    h('h3', { text: 'Request a payout' }),
    h('div', { class: 'grid2' }, field('Amount (USD)', amount), field('Send to', h('input', { id: 'pay-to', readonly: true, value: sendTo, placeholder: 'Add a payout method in Profile' }))),
    field('Note for the label', note, 'Optional'),
    h('p', { class: 'note', text: 'Minimum payout is $25. The label reviews requests and usually pays within 7 business days.' }),
    h('div', { class: 'row' }, sendBtn, h('button', { class: 'btn ghost', type: 'button', onclick: () => (payForm.hidden = true), text: 'Cancel' })));
  payForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const amt = Math.round(parseFloat(amount.value) * 100) / 100;
    if (!sendTo) return toast('Add a payout method in Profile first.', true);
    if (!(amt >= 25)) return toast('The minimum payout is $25.', true);
    if (amt > sm.available) return toast(`That’s more than your available balance of ${usd(sm.available)}.`, true);
    if (await busy(sendBtn, 'Sending…', async () => must(await sb.rpc('portal_request_payout', { p_amount: amt, p_note: note.value.trim() })))) { toast('Payout request sent'); render(); }
  });
  const openBtn = h('button', { class: 'btn light', disabled: sm.available < 25, onclick: () => { payForm.hidden = false; amount.focus(); }, text: 'Request payout' });
  page(
    !me.payout_method ? h('div', { class: 'banner' }, h('span', null, h('b', { text: 'Add how you want to be paid. ' }), 'You’ll need it to request a payout.'), h('a', { class: 'btn sm', href: '#profile', text: 'Set up payouts' })) : null,
    h('div', { class: 'hero' },
      h('div', { class: 'lbl', text: 'Available to withdraw' }),
      h('div', { class: 'amt', text: usd(sm.available) }),
      h('div', { class: 'sub' },
        h('span', null, 'Balance ', h('b', { text: usd(sm.total) })),
        sm.pendingAmt ? h('span', null, 'Requested ', h('b', { text: usd(sm.pendingAmt) })) : null,
        h('span', null, 'Paid out to date ', h('b', { text: usd(sm.paid) }))),
      h('div', { class: 'row' }, openBtn, sm.available < 25 ? h('span', { class: 'note', style: 'color:var(--hero-muted)', text: 'Payouts open at $25.' }) : null)),
    payForm,
    reqs.length ? h('div', { class: 'panel' }, h('h3', { text: 'Payout requests' }), h('div', { class: 'list' },
      reqs.slice(0, 10).map((r) => h('div', { class: 'item led' },
        h('span', { class: 'ttl', text: `${usd(r.amount)} to ${r.send_to}` }),
        pill(r.status, r.status === 'pending' ? 'Pending' : r.status === 'paid' ? 'Paid' : 'Declined'),
        h('span', { class: 'meta', text: 'Requested ' + day(r.created_at) + (r.closed_at ? ` · ${r.status} ${day(r.closed_at)}` : '') }))))) : null,
    h('div', { class: 'panel' }, h('h3', { text: 'Statement' }), h('div', { class: 'list' },
      entries.length ? entries.map((e) => ledgerRow(e)) : h('p', { class: 'empty', text: 'Nothing posted yet. The label adds royalties here after each statement period.' }))));
}

/* ---------- artist: submit ---------- */
function viewSubmit(stale) {
  const title = h('input', { id: 's-title', maxlength: '120', required: true });
  const artist = h('input', { id: 's-artist', maxlength: '120', value: me.artist_name || '', placeholder: 'e.g. Nova feat. Kid Rue' });
  const imprint = h('select', { id: 's-imprint' }, IMPRINTS.map((i) => h('option', { value: i.code, text: i.name })));
  const type = h('select', { id: 's-type' }, ['Single', 'EP', 'Album'].map((t) => h('option', { text: t })));
  const genre = h('input', { id: 's-genre', maxlength: '60', placeholder: 'e.g. Alt R&B' });
  const date = h('input', { id: 's-date', type: 'date', min: addDays(14), value: addDays(28) });
  const cover = h('input', { id: 's-cover', type: 'file', accept: 'image/jpeg,image/png' });
  const credits = h('textarea', { id: 's-credits', maxlength: '2000', placeholder: 'One per line, e.g.\nProducer: DJ Rue\nSongwriter: Ana Hill' });
  const rights = h('input', { id: 's-rights', type: 'checkbox' });
  const tracksBox = h('div', { class: 'tracklist' });
  let n = 0;
  function addTrack() {
    n++;
    const i = n;
    const t = h('div', { class: 'track' },
      h('div', { class: 'track-head' }, h('span', { class: 'tn' }), h('button', { class: 'x', type: 'button', onclick: () => { t.remove(); renumber(); }, text: 'Remove' })),
      field('Track title', h('input', { name: 'tt', maxlength: '120' })),
      field('ISRC', h('input', { name: 'isrc', maxlength: '15', placeholder: 'Leave blank if you need one' })),
      h('div', { class: 'full' }, field('Audio file', h('input', { name: 'file', type: 'file', accept: 'audio/wav,audio/x-wav,audio/flac,audio/mpeg,.wav,.flac,.mp3' }), `WAV preferred, up to ${MAX_MB} MB`)));
    t.dataset.i = i;
    tracksBox.append(t); renumber();
  }
  function renumber() { [...tracksBox.children].forEach((t, k) => (t.querySelector('.tn').textContent = 'Track ' + (k + 1))); }
  addTrack();
  const btn = h('button', { class: 'btn', type: 'submit', text: 'Submit to the label' });
  const form = h('form', { class: 'panel', novalidate: true },
    h('div', { class: 'grid2' }, field('Release title', title), field('Artist credit', artist)),
    h('div', { class: 'grid2' }, field('Imprint', imprint), field('Release type', type)),
    h('div', { class: 'grid2' }, field('Genre', genre), field('Release date', date, 'At least 2 weeks out; stores need time')),
    field('Cover art', cover, '3000 × 3000 px JPG or PNG, no logos or URLs'),
    h('h3', { text: 'Tracks' }), tracksBox,
    h('div', null, h('button', { class: 'btn ghost sm', type: 'button', onclick: addTrack, text: '+ Add another track' })),
    field('Credits', credits, 'Producers, songwriters, featured artists'),
    h('label', { class: 'check' }, rights, 'I own or control the rights to these recordings, and every sample is cleared or listed in the credits.'),
    btn);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const rows = [...tracksBox.children].map((t) => ({ title: t.querySelector('[name=tt]').value.trim(), isrc: t.querySelector('[name=isrc]').value.replace(/[\s-]/g, '').toUpperCase(), file: t.querySelector('[name=file]').files[0] }));
    if (!title.value.trim() || !artist.value.trim()) return toast('Add a release title and an artist credit.', true);
    if (!date.value || date.value < addDays(14)) return toast('Pick a release date at least 2 weeks from today.', true);
    if (!rows.length) return toast('Add at least one track.', true);
    for (const [k, r] of rows.entries()) {
      if (!r.title) return toast(`Track ${k + 1} needs a title.`, true);
      if (!r.file) return toast(`Track ${k + 1} needs an audio file.`, true);
      if (r.isrc && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(r.isrc)) return toast(`Track ${k + 1}: an ISRC looks like USABC2612345.`, true);
    }
    if (type.value === 'Single' && rows.length > 3) return toast('A single can have at most 3 tracks. Choose EP instead.', true);
    const files = [cover.files[0], ...rows.map((r) => r.file)].filter(Boolean);
    const big = files.find((f) => f.size > MAX_MB * 1048576);
    if (big) return toast(`“${big.name}” is over ${MAX_MB} MB. Export a smaller file or ask the label.`, true);
    if (!rights.checked) return toast('Confirm you control the rights before submitting.', true);
    const id = crypto.randomUUID();
    const base = `${me.id}/${id}/`;
    const up = async (file, name, k) => {
      btn.textContent = `Uploading ${k} of ${files.length}…`;
      must(await sb.storage.from(BUCKET).upload(base + name, file, { contentType: file.type || 'application/octet-stream' }));
      return base + name;
    };
    const ok = await busy(btn, 'Uploading…', async () => {
      let k = 0;
      const cover_path = cover.files[0] ? await up(cover.files[0], 'cover-' + safeName(cover.files[0].name), ++k) : null;
      const tracks = [];
      for (const [i, r] of rows.entries()) tracks.push({ title: r.title, isrc: r.isrc, path: await up(r.file, `${i + 1}-${safeName(r.file.name)}`, ++k) });
      btn.textContent = 'Saving…';
      must(await sb.from('releases').insert({ id, owner: me.id, title: title.value.trim(), artist: artist.value.trim(), type: type.value, genre: genre.value.trim() || null, release_date: date.value, imprint: imprint.value, credits: credits.value.split('\n').map((s) => s.trim()).filter(Boolean), tracks, cover_path }));
    });
    if (ok) { toast('Submitted. The label will review it soon.'); location.hash = '#releases'; }
  });
  page(h('div', null, h('h1', { text: 'Submit music' }), h('p', { class: 'muted', text: 'Upload your final masters. You can follow the status under My releases.' })), form);
}

/* ---------- releases (shared by artist and label views) ---------- */
function releaseCard(r, { admin, ownerName } = {}) {
  const coverImg = h('img', { class: 'cover', alt: '' });
  signed(r.cover_path).then((u) => { if (u) coverImg.src = u; });
  const head = h('div', { class: 'rel' }, coverImg, h('div', { style: 'display:grid;gap:3px;min-width:0' },
    h('div', { class: 'spread' }, h('span', { class: 'ttl', text: r.title }), pill(r.status, REL_STATUS[r.status] || r.status)),
    h('div', { class: 'note', text: [ownerName || r.artist, r.type, imprintName(r.imprint), 'out ' + day(r.release_date)].filter(Boolean).join(' · ') }),
    !admin && r.label_note ? h('div', { class: 'labelnote' }, h('b', { text: 'From the label: ' }), r.label_note) : null));
  const body = h('div', { class: 'body' });
  const det = h('details', { class: 'rev' }, h('summary', null, head), body);
  det.addEventListener('toggle', async () => {
    if (!det.open || body.childElementCount) return;
    const tracks = Array.isArray(r.tracks) ? r.tracks : [];
    const urls = await Promise.all(tracks.map((t) => signed(t.path)));
    body.append(
      h('div', { class: 'tracklist' }, tracks.map((t, i) => h('div', null,
        h('div', { class: 'spread' }, h('span', { class: 'ttl', text: `${i + 1}. ${t.title || 'Untitled'}` }), h('span', { class: 'ref', text: t.isrc || 'No ISRC' })),
        urls[i] ? h('audio', { controls: true, preload: 'none', src: urls[i] }) : h('p', { class: 'note', text: 'Audio unavailable.' })))),
      (r.credits || []).length ? h('div', null, h('h3', { text: 'Credits' }), h('p', { class: 'note', text: r.credits.join(' · ') })) : null,
      h('p', { class: 'note', text: `Submitted ${day(r.created_at)}${r.genre ? ' · ' + r.genre : ''} · ${r.artist}` }));
    if (admin) {
      const st = h('select', { 'aria-label': 'Status' }, Object.entries(REL_STATUS).map(([k, l]) => h('option', { value: k, selected: r.status === k, text: l })));
      const note = h('input', { 'aria-label': 'Note to the artist', maxlength: '400', placeholder: 'Note to the artist (they’ll see this)', value: r.label_note || '' });
      const save = h('button', { class: 'btn sm', type: 'button', text: 'Save' });
      save.onclick = async () => { if (await busy(save, 'Saving…', async () => must(await sb.from('releases').update({ status: st.value, label_note: note.value.trim() }).eq('id', r.id)))) { toast('Release updated'); render(); } };
      body.append(h('div', { class: 'revrow' }, st, note, save));
    }
  });
  return det;
}
async function viewMyReleases(stale) {
  const rels = await sb.from('releases').select('*').eq('owner', me.id).order('created_at', { ascending: false }).then(must).catch((e) => { toast(friendly(e), true); return []; });
  if (stale()) return;
  page(h('div', { class: 'spread' }, h('h1', { text: 'My releases' }), h('a', { class: 'btn sm', href: '#submit', text: 'Submit music' })),
    h('div', { class: 'panel' }, rels.length ? rels.map((r) => releaseCard(r)) : h('p', { class: 'empty' }, 'No releases yet. ', h('a', { href: '#submit', text: 'Submit your first one' }), '.')));
}

/* ---------- artist: profile ---------- */
function viewProfile() {
  const name = h('input', { id: 'p-name', maxlength: '80', value: me.artist_name || '' });
  const method = h('select', { id: 'p-method' }, h('option', { value: '', text: 'Choose…' }), METHODS.map((m) => h('option', { text: m, selected: me.payout_method === m })));
  const handle = h('input', { id: 'p-handle', maxlength: '120', value: me.payout_handle || '' });
  const btn = h('button', { class: 'btn', type: 'submit', text: 'Save profile' });
  const form = h('form', { class: 'panel', novalidate: true },
    field('Artist name', name),
    h('div', { class: 'grid2' }, field('Payout method', method), field('Payout handle', handle, 'PayPal email, $cashtag or Zelle phone')),
    h('p', { class: 'note', text: 'Never enter bank account, card or Social Security numbers here. The label collects tax forms separately.' }),
    btn);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!name.value.trim()) return toast('Add your artist name.', true);
    if (/\d{9,}/.test(handle.value.replace(/[\s-]/g, '')) && method.value !== 'Zelle') return toast('That looks like an account number. Use an email or handle instead.', true);
    if (await busy(btn, 'Saving…', async () => must(await sb.rpc('portal_update_profile', { p_artist_name: name.value.trim(), p_payout_method: method.value, p_payout_handle: handle.value.trim() })))) {
      me = { ...me, artist_name: name.value.trim(), payout_method: method.value, payout_handle: handle.value.trim() };
      toast('Profile saved'); $('#who').textContent = me.artist_name;
    }
  });
  page(h('h1', { text: 'Profile' }), form,
    h('div', { class: 'panel' }, h('h3', { text: 'Account' }), h('p', { text: me.email }), h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: signOut, text: 'Sign out' }))));
}

/* ---------- label desk ---------- */
async function adminCounts() {
  const [p, r, q] = await Promise.all([
    sb.from('profiles').select('id', { count: 'exact', head: true }).eq('status', 'pending').eq('is_admin', false),
    sb.from('releases').select('id', { count: 'exact', head: true }).in('status', ['submitted', 'in_review']),
    sb.from('payout_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ]);
  return { artists: p.count || 0, queue: r.count || 0, payouts: q.count || 0 };
}
async function viewArtists(stale) {
  const [profiles, entries, reqs] = await Promise.all([
    sb.from('profiles').select('*').eq('is_admin', false).order('created_at', { ascending: false }).then(must),
    sb.from('ledger_entries').select('artist,amount').then(must),
    sb.from('payout_requests').select('artist,amount,status').eq('status', 'pending').then(must),
  ]).catch((e) => { toast(friendly(e), true); return [[], [], []]; });
  if (stale()) return;
  const bal = {}; entries.forEach((e) => (bal[e.artist] = (bal[e.artist] || 0) + Number(e.amount)));
  const owed = Object.values(bal).reduce((a, b) => a + b, 0);
  const pend = profiles.filter((p) => p.status === 'pending');
  const approved = profiles.filter((p) => p.status !== 'pending');
  const setStatus = async (btn, p, status) => { if (await busy(btn, '…', async () => must(await sb.from('profiles').update({ status }).eq('id', p.id)))) { toast(`${p.artist_name || p.email} ${status}`); render(); } };
  const row = (p) => h('a', { class: 'arow', href: '#a-' + p.id },
    h('div', { style: 'min-width:0' }, h('div', { class: 'ttl', text: p.artist_name || 'No name yet' }), h('div', { class: 'note', text: p.email }),
      h('div', { class: 'chips' }, p.status !== 'approved' ? pill(p.status) : null, reqs.some((r) => r.artist === p.id) ? pill('pending', 'Payout requested') : null)),
    h('span', { class: 'money', text: usd(bal[p.id] || 0) }));
  page(
    h('div', { class: 'stats' }, [[profiles.filter((p) => p.status === 'approved').length, 'Approved artists'], [usd(owed), 'Owed to artists'], [pend.length, 'Waiting for approval'], [reqs.length, 'Payout requests']].map(([v, l]) => h('div', { class: 'stat' }, h('b', { text: v }), h('span', { text: l })))),
    pend.length ? h('div', { class: 'panel' }, h('h3', { text: 'New sign-ups' }), h('div', { class: 'list' }, pend.map((p) => {
      const a = h('button', { class: 'btn sm', type: 'button', text: 'Approve' }); a.onclick = () => setStatus(a, p, 'approved');
      const r = h('button', { class: 'btn sm ghost', type: 'button', text: 'Reject' }); r.onclick = () => setStatus(r, p, 'rejected');
      return h('div', { class: 'item' }, h('div', { class: 'spread' }, h('div', null, h('div', { class: 'ttl', text: p.artist_name || 'No name' }), h('div', { class: 'note', text: `${p.email} · signed up ${day(p.created_at)}` })), h('div', { class: 'row' }, a, r)));
    }))) : null,
    h('div', { class: 'panel' }, h('h3', { text: 'Artists' }), h('div', { class: 'list' }, approved.length ? approved.map(row) : h('p', { class: 'empty', text: 'No artists yet. Share your portal link with artists; their sign-ups show up here for approval.' }))));
}
async function viewArtistDetail(id, stale) {
  shell(ADMIN_TABS, 'artists');
  const [p, entries, reqs, rels] = await Promise.all([
    sb.from('profiles').select('*').eq('id', id).maybeSingle().then(must),
    sb.from('ledger_entries').select('*').eq('artist', id).order('entry_date', { ascending: false }).order('created_at', { ascending: false }).then(must),
    sb.from('payout_requests').select('*').eq('artist', id).order('created_at', { ascending: false }).then(must),
    sb.from('releases').select('*').eq('owner', id).order('created_at', { ascending: false }).then(must),
  ]).catch((e) => { toast(friendly(e), true); return [null, [], [], []]; });
  if (stale()) return;
  if (!p) return page(h('p', null, 'Artist not found. ', h('a', { href: '#artists', text: 'Back to artists' })));
  const sm = summary(entries, reqs);
  const kind = h('select', { id: 'l-kind' }, Object.entries(KINDS).filter(([k]) => k !== 'opening').map(([k, v]) => h('option', { value: k, text: v.label + (v.sign > 0 ? ' (+)' : v.sign < 0 ? ' (−)' : ' (±)') })));
  const amount = h('input', { id: 'l-amount', type: 'number', step: '0.01', inputmode: 'decimal' });
  const desc = h('input', { id: 'l-desc', maxlength: '120', placeholder: 'e.g. TooLost statement, Q3 2026' });
  const date = h('input', { id: 'l-date', type: 'date', value: today() });
  const post = h('button', { class: 'btn', type: 'submit', text: 'Post to statement' });
  const form = h('form', { class: 'panel', novalidate: true }, h('h3', { text: 'Add to statement' }),
    h('div', { class: 'grid2' }, field('Type', kind), field('Amount (USD)', amount, 'Adjustments: use a minus sign to subtract')),
    h('div', { class: 'grid2' }, field('Description', desc), field('Date', date)), post);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    let amt = Math.round(parseFloat(amount.value) * 100) / 100;
    if (!amt) return toast('Enter an amount.', true);
    const sign = KINDS[kind.value].sign; if (sign) amt = sign * Math.abs(amt);
    if (await busy(post, 'Posting…', async () => must(await sb.from('ledger_entries').insert({ artist: id, kind: kind.value, amount: amt, description: desc.value.trim() || KINDS[kind.value].label, entry_date: date.value || today() })))) { toast('Posted ' + usd(amt)); render(); }
  });
  const removeEntry = (e) => async (ev) => {
    const b = ev.currentTarget;
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to remove'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Remove'; }, 4000); return; }
    if (await busy(b, 'Removing…', async () => must(await sb.from('ledger_entries').delete().eq('id', e.id)))) { toast('Entry removed'); render(); }
  };
  const statusBtns = ['approved', 'rejected', 'pending'].filter((s) => s !== p.status).map((s) => {
    const b = h('button', { class: 'btn sm ghost', type: 'button', text: s === 'approved' ? 'Approve' : s === 'rejected' ? 'Reject' : 'Mark pending' });
    b.onclick = async () => { if (await busy(b, '…', async () => must(await sb.from('profiles').update({ status: s }).eq('id', id)))) { toast('Status updated'); render(); } };
    return b;
  });
  page(
    h('a', { href: '#artists', text: '← All artists' }),
    h('div', { class: 'panel' },
      h('div', { class: 'spread' }, h('h1', { text: p.artist_name || 'No name yet' }), h('span', { class: 'money', style: 'font-size:1.2rem', text: usd(sm.total) })),
      h('p', { class: 'note', text: [p.email, p.payout_method ? `Pays via ${p.payout_method}${p.payout_handle ? ' (' + p.payout_handle + ')' : ''}` : 'No payout method yet', 'joined ' + day(p.created_at)].join(' · ') }),
      h('div', { class: 'row' }, pill(p.status), ...statusBtns)),
    sm.pending.length ? h('div', { class: 'panel' }, h('h3', { text: 'Payout requests' }), payoutList(sm.pending)) : null,
    form,
    h('div', { class: 'panel' }, h('h3', { text: 'Statement' }), h('div', { class: 'list' }, entries.length ? entries.map((e) => ledgerRow(e, removeEntry(e))) : h('p', { class: 'empty', text: 'No entries yet.' }))),
    h('div', { class: 'panel' }, h('h3', { text: 'Releases' }), rels.length ? rels.map((r) => releaseCard(r, { admin: true })) : h('p', { class: 'empty', text: 'No releases yet.' })));
}
async function viewQueue(stale) {
  const [rels, profiles] = await Promise.all([
    sb.from('releases').select('*').order('created_at', { ascending: false }).limit(300).then(must),
    sb.from('profiles').select('id,artist_name').then(must),
  ]).catch((e) => { toast(friendly(e), true); return [[], []]; });
  if (stale()) return;
  const names = Object.fromEntries(profiles.map((p) => [p.id, p.artist_name]));
  const open = rels.filter((r) => r.status === 'submitted' || r.status === 'in_review');
  const done = rels.filter((r) => !open.includes(r));
  page(h('h1', { text: 'Releases' }),
    h('div', { class: 'panel' }, h('h3', { text: `To review (${open.length})` }), open.length ? open.map((r) => releaseCard(r, { admin: true, ownerName: names[r.owner] })) : h('p', { class: 'empty', text: 'Nothing waiting. New submissions show up here.' })),
    done.length ? h('div', { class: 'panel' }, h('h3', { text: 'Approved and delivered' }), done.map((r) => releaseCard(r, { admin: true, ownerName: names[r.owner] }))) : null);
}
function payoutList(list, names) {
  return h('div', { class: 'list' }, list.map((r) => {
    const paid = h('button', { class: 'btn sm', type: 'button', text: 'Mark as paid' });
    const dec = h('button', { class: 'btn sm ghost', type: 'button', text: 'Decline' });
    const act = (btn, status) => async () => { if (await busy(btn, '…', async () => must(await sb.rpc('portal_close_payout', { p_id: r.id, p_status: status })))) { toast(status === 'paid' ? 'Marked paid and added to their statement' : 'Request declined'); render(); } };
    paid.onclick = act(paid, 'paid'); dec.onclick = act(dec, 'declined');
    return h('div', { class: 'item' },
      h('div', { class: 'spread' }, h('span', { class: 'ttl', text: `${usd(r.amount)} to ${r.send_to}` }), h('span', { class: 'note', text: day(r.created_at) })),
      names ? h('a', { href: '#a-' + r.artist, text: names[r.artist] || 'Artist' }) : null,
      r.note ? h('p', { class: 'note', text: '“' + r.note + '”' }) : null,
      h('p', { class: 'note', text: 'Send the money first in your payout app, then mark it paid here.' }),
      h('div', { class: 'row' }, paid, dec));
  }));
}
async function viewPayouts(stale) {
  const [reqs, profiles] = await Promise.all([
    sb.from('payout_requests').select('*').order('created_at', { ascending: false }).limit(200).then(must),
    sb.from('profiles').select('id,artist_name').then(must),
  ]).catch((e) => { toast(friendly(e), true); return [[], []]; });
  if (stale()) return;
  const names = Object.fromEntries(profiles.map((p) => [p.id, p.artist_name]));
  const pending = reqs.filter((r) => r.status === 'pending');
  const closed = reqs.filter((r) => r.status !== 'pending');
  page(h('h1', { text: 'Payouts' }),
    h('div', { class: 'panel' }, h('h3', { text: `Waiting (${pending.length})` }), pending.length ? payoutList(pending, names) : h('p', { class: 'empty', text: 'No payout requests right now.' })),
    closed.length ? h('div', { class: 'panel' }, h('h3', { text: 'History' }), h('div', { class: 'list' }, closed.slice(0, 50).map((r) => h('div', { class: 'item led' },
      h('span', { class: 'ttl', text: `${names[r.artist] || 'Artist'} · ${usd(r.amount)}` }), pill(r.status),
      h('span', { class: 'meta', text: `${r.send_to} · ${day(r.closed_at || r.created_at)}` }))))) : null);
}

render();
