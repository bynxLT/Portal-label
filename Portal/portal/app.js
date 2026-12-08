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

/* ---------- artist: release maker ---------- */
// A step-by-step release builder. Files upload as soon as they are added and the
// draft (text + uploaded file paths) is kept in localStorage, so a refresh loses nothing.
const REL_TYPES = [
  { key: 'Album', hint: '6+ tracks', need: 'at least 6 tracks', min: 6, max: 99, icon: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>' },
  { key: 'EP', hint: '4–6 tracks', need: '4 to 6 tracks', min: 4, max: 6, icon: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="1.5"/>' },
  { key: 'Single', hint: '1–3 tracks', need: '1 to 3 tracks', min: 1, max: 3, icon: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>' },
  { key: 'Compilation', hint: 'Various artists', need: 'at least 2 tracks', min: 2, max: 99, icon: '<rect x="4" y="7" width="12" height="13" rx="2"/><path d="M8 4h10a2 2 0 0 1 2 2v10"/>' },
];
const GENRES = ['Alternative', 'Blues', 'Children’s Music', 'Christian & Gospel', 'Classical', 'Country', 'Dance', 'Electronic', 'Folk', 'Hip-Hop/Rap', 'Indie', 'Jazz', 'K-Pop', 'Latin', 'Metal', 'Pop', 'Punk', 'R&B/Soul', 'Reggae', 'Rock', 'Singer/Songwriter', 'Soundtrack', 'World'];
const LANGUAGES = ['English', 'Spanish', 'French', 'Portuguese', 'German', 'Italian', 'Japanese', 'Korean', 'Instrumental (no lyrics)', 'Other'];
const ROLES = ['Songwriter', 'Composer', 'Lyricist', 'Producer', 'Co-producer', 'Mixing engineer', 'Mastering engineer', 'Recording engineer', 'Performer'];
const RM_STEPS = [['type', 'Release type'], ['basics', 'Release details'], ['art', 'Artwork'], ['tracks', 'Tracks'], ['review', 'Review & submit']];
const ART_MIN = 3000, ART_MAX = 6000;
const AUDIO_ACCEPT = '.wav,.flac,.aif,.aiff,.mp3,audio/wav,audio/x-wav,audio/flac,audio/aiff,audio/mpeg';
const RM = { draft: null, uploads: new Map(), files: new Map() }; // uploads: key -> {pct, xhr, err}

const svgIcon = (paths, size = 22) => { const s = h('span', { class: 'ico', 'aria-hidden': 'true' }); s.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`; return s; };
const fmtDur = (s) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');
const fmtMB = (b) => (b / 1048576).toFixed(1) + ' MB';
const draftKey = () => 'ahd-release-draft:' + me.id;
const typeInfo = (t) => REL_TYPES.find((x) => x.key === t);
const newKey = () => crypto.randomUUID().slice(0, 8);

function newDraft() {
  const y = new Date().getFullYear(), imp = IMPRINTS[0];
  return { v: 1, id: crypto.randomUUID(), step: 'type', type: '', title: '', version: '', artist: me.artist_name || '', featured: '', imprint: imp.code,
    genre: '', genre2: '', language: 'English', date: addDays(28), prev: false, origDate: '', cLine: `${y} ${imp.name}`, pLine: `${y} ${imp.name}`,
    cover: null, tracks: [], rights: false };
}
function loadDraft() {
  if (RM.draft && RM.draft.owner === me.id) return RM.draft;
  let d = null;
  try { d = JSON.parse(localStorage.getItem(draftKey()) || 'null'); } catch { d = null; }
  if (!d || d.v !== 1) d = newDraft();
  d.owner = me.id;
  d.tracks.forEach((t) => { if (!t.path && !RM.uploads.has(t.key)) t.lost = true; }); // upload interrupted by a reload
  return (RM.draft = d);
}
let saveT;
function saveDraft() { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(draftKey(), JSON.stringify(RM.draft)); } catch { /* storage full: draft only lives in memory */ } }, 250); }

// Upload straight to Supabase Storage with progress (supabase-js has no progress events).
async function uploadFile(path, file, onProgress) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw new Error('Please sign in again.');
  const xhr = new XMLHttpRequest();
  const done = new Promise((res, rej) => {
    xhr.open('POST', `${CFG.SUPABASE_URL}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`);
    xhr.setRequestHeader('Authorization', 'Bearer ' + session.access_token);
    xhr.setRequestHeader('apikey', CFG.SUPABASE_ANON_KEY);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => { if (xhr.status < 300) return res(path); let m = ''; try { m = JSON.parse(xhr.responseText).message; } catch { /* not JSON */ } rej(new Error(xhr.status === 413 ? 'Payload too large' : m || `Upload failed (${xhr.status})`)); };
    xhr.onerror = () => rej(new Error('Failed to fetch'));
    xhr.onabort = () => rej(new Error('cancelled'));
    xhr.send(file);
  });
  return { xhr, done };
}
function audioDuration(file) {
  return new Promise((res) => {
    const a = new Audio(); const url = URL.createObjectURL(file);
    const end = (v) => { URL.revokeObjectURL(url); res(v); };
    a.preload = 'metadata'; a.onloadedmetadata = () => end(isFinite(a.duration) ? a.duration : 0); a.onerror = () => end(0); a.src = url;
    setTimeout(() => end(0), 8000);
  });
}
function imageSize(file) {
  return new Promise((res) => { const url = URL.createObjectURL(file); const i = new Image(); i.onload = () => { res({ w: i.naturalWidth, h: i.naturalHeight, url }); }; i.onerror = () => res(null); i.src = url; });
}

// Everything that still blocks submission, grouped by step
function rmIssues(d) {
  const out = []; const add = (step, msg) => out.push({ step, msg });
  const ti = typeInfo(d.type);
  if (!ti) add('type', 'Choose a release type.');
  if (!d.title.trim()) add('basics', 'Add a release title.');
  if (!d.artist.trim()) add('basics', d.type === 'Compilation' ? 'Add the compilation artist (e.g. Various Artists).' : 'Add the primary artist.');
  if (!d.genre) add('basics', 'Pick a primary genre.');
  if (!d.date || d.date < addDays(14)) add('basics', 'Pick a release date at least 2 weeks from today.');
  if (d.prev && (!d.origDate || d.origDate > today())) add('basics', 'Add the original release date (in the past).');
  if (!d.cLine.trim() || !d.pLine.trim()) add('basics', 'Fill in the © and ℗ lines.');
  if (!d.cover) add('art', 'Upload cover artwork.');
  const n = d.tracks.length;
  if (!n) add('tracks', 'Add at least one track.');
  else if (ti && (n < ti.min || n > ti.max)) add('tracks', `${ti.key === 'Single' ? 'A single' : ti.key === 'EP' ? 'An EP' : ti.key === 'Album' ? 'An album' : 'A compilation'} needs ${ti.need}; you have ${n}. Add or remove tracks, or change the release type.`);
  d.tracks.forEach((t, i) => {
    const k = `Track ${i + 1}`;
    if (RM.uploads.has(t.key) && !RM.uploads.get(t.key).err) add('tracks', `${k} is still uploading.`);
    else if (!t.path) add('tracks', `${k} needs its audio uploaded again.`);
    if (!t.title.trim()) add('tracks', `${k} needs a title.`);
    if (d.type === 'Compilation' && !t.artists.trim()) add('tracks', `${k} needs a track artist.`);
    if (t.isrc && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(t.isrc)) add('tracks', `${k}: an ISRC looks like USABC2612345.`);
    if (!t.participants.some((p) => p.name.trim() && ['Songwriter', 'Composer', 'Lyricist'].includes(p.role))) add('tracks', `${k} needs at least one songwriter or composer.`);
  });
  if (!d.rights) add('review', 'Confirm you own or control the rights.');
  return out;
}

function viewSubmit() {
  const d = loadDraft();
  const root = h('div', { class: 'rm' });
  const go = (step) => { d.step = step; saveDraft(); draw(); window.scrollTo(0, 0); };
  const set = (k) => (e) => { d[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; saveDraft(); refreshSide(); };
  let side;

  function sideNav() {
    const iss = rmIssues(d);
    const cur = RM_STEPS.findIndex(([k]) => k === d.step);
    return h('aside', { class: 'rm-side' },
      h('ol', { class: 'rm-steps' }, RM_STEPS.map(([k, label], i) => {
        const bad = iss.some((x) => x.step === k);
        const state = k === d.step ? 'cur' : bad ? (i < cur ? 'bad' : '') : 'ok';
        return h('li', null, h('button', { type: 'button', class: 'rm-step ' + state, 'aria-current': k === d.step ? 'step' : null, onclick: () => go(k) },
          h('span', { class: 'dot', text: state === 'ok' ? '✓' : state === 'bad' ? '!' : String(i + 1) }), h('span', { class: 'lbl', text: label })));
      })),
      iss.length && d.step === 'review' ? null : iss.length ? h('div', { class: 'rm-iss' }, h('b', { text: `${iss.length} to fix before submitting` })) : h('div', { class: 'rm-iss ok' }, h('b', { text: 'Ready to submit' })),
      h('button', { type: 'button', class: 'x', onclick: (e) => {
        const b = e.currentTarget;
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to delete this draft'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Start over'; }, 4000); return; }
        RM.uploads.forEach((u) => u.xhr && u.xhr.abort()); RM.uploads.clear(); RM.files.clear();
        localStorage.removeItem(draftKey()); RM.draft = null; toast('Draft cleared'); viewSubmit();
      }, text: 'Start over' }));
  }
  function refreshSide() { const s = sideNav(); side.replaceWith(s); side = s; }
  function nav(canNext = true) {
    const i = RM_STEPS.findIndex(([k]) => k === d.step);
    return h('div', { class: 'rm-nav' },
      i > 0 ? h('button', { type: 'button', class: 'btn ghost', onclick: () => go(RM_STEPS[i - 1][0]), text: '← Back' }) : h('span'),
      i < RM_STEPS.length - 1 ? h('button', { type: 'button', class: 'btn', disabled: !canNext, onclick: () => go(RM_STEPS[i + 1][0]), text: 'Continue →' }) : null);
  }

  /* step 1 */
  function stepType() {
    const grid = h('div', { class: 'rm-types', role: 'radiogroup', 'aria-label': 'Release type' }, REL_TYPES.map((t) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': d.type === t.key ? 'true' : 'false', class: 'rm-type' + (d.type === t.key ? ' on' : ''),
      onclick: () => { d.type = t.key; if (t.key === 'Compilation' && d.artist === (me.artist_name || '')) d.artist = 'Various Artists'; saveDraft(); draw(); },
    }, svgIcon(t.icon, 24), h('b', { text: t.key }), h('small', { text: t.hint }))));
    return [h('div', { class: 'rm-kicker', text: 'Step 1' }), h('h2', { text: 'Select release type' }), grid, nav(!!d.type)];
  }

  /* step 2 */
  function stepBasics() {
    const inp = (k, props = {}) => h('input', { value: d[k], oninput: set(k), ...props });
    const sel = (k, opts, blank) => h('select', { onchange: set(k) }, blank ? h('option', { value: '', text: blank }) : null, opts.map((o) => (typeof o === 'string' ? h('option', { value: o, text: o, selected: d[k] === o }) : h('option', { value: o.code, text: o.name, selected: d[k] === o.code }))));
    const origWrap = h('div', { hidden: !d.prev }, field('Original release date', inp('origDate', { type: 'date', max: today() })));
    const prev = h('input', { type: 'checkbox', checked: d.prev, onchange: (e) => { set('prev')(e); origWrap.hidden = !d.prev; } });
    const imprintSel = sel('imprint', IMPRINTS);
    imprintSel.addEventListener('change', () => { const y = new Date().getFullYear(); const nm = imprintName(d.imprint); if (/^\d{4} /.test(d.cLine)) d.cLine = `${y} ${nm}`; if (/^\d{4} /.test(d.pLine)) d.pLine = `${y} ${nm}`; saveDraft(); draw(); });
    return [h('div', { class: 'rm-kicker', text: 'Step 2' }), h('h2', { text: 'Release details' }),
      h('div', { class: 'grid2' }, field('Release title', inp('title', { maxlength: '120', placeholder: 'Yesterday' })), field('Version', inp('version', { maxlength: '60', placeholder: 'e.g. Deluxe, Remix, Live' }), 'Optional')),
      h('div', { class: 'grid2' }, field(d.type === 'Compilation' ? 'Compilation artist' : 'Primary artist', inp('artist', { maxlength: '120' }), 'Exactly as it should appear in stores'), field('Featured artists', inp('featured', { maxlength: '200', placeholder: 'Comma separated' }), 'Optional')),
      h('div', { class: 'grid2' }, field('Imprint', imprintSel), field('Language', sel('language', LANGUAGES))),
      h('div', { class: 'grid2' }, field('Primary genre', sel('genre', GENRES, 'Choose…')), field('Secondary genre', sel('genre2', GENRES, 'None'), 'Optional')),
      h('div', { class: 'grid2' }, field('Release date', inp('date', { type: 'date', min: addDays(14) }), 'At least 2 weeks out; stores need time'), h('div', { class: 'f' }, h('label', { class: 'check' }, prev, 'This was released before'), origWrap)),
      h('div', { class: 'grid2' }, field('© Copyright line', inp('cLine', { maxlength: '120' }), 'Year and owner of the artwork and text'), field('℗ Recording line', inp('pLine', { maxlength: '120' }), 'Year and owner of the recordings')),
      nav()];
  }

  /* step 3 */
  function stepArt() {
    const fileIn = h('input', { type: 'file', accept: 'image/jpeg,image/png', hidden: true });
    const u = RM.uploads.get('cover');
    const preview = h('img', { class: 'rm-art-img', alt: 'Cover artwork preview' });
    if (RM.files.get('cover-url')) preview.src = RM.files.get('cover-url'); else if (d.cover) signed(d.cover.path).then((x) => { if (x) preview.src = x; });
    const pick = async (file) => {
      if (!file) return;
      if (!/^image\/(jpeg|png)$/.test(file.type)) return toast('Artwork must be a JPG or PNG.', true);
      const lim = Math.min(36, MAX_MB);
      if (file.size > lim * 1048576) return toast(`Artwork must be under ${lim} MB.`, true);
      const sz = await imageSize(file);
      if (!sz) return toast('That image couldn’t be read. Try exporting it again.', true);
      if (sz.w !== sz.h) { URL.revokeObjectURL(sz.url); return toast(`Artwork must be a perfect square. Yours is ${sz.w} × ${sz.h}.`, true); }
      if (sz.w < ART_MIN || sz.w > ART_MAX) { URL.revokeObjectURL(sz.url); return toast(`Artwork must be between ${ART_MIN} and ${ART_MAX} px wide. Yours is ${sz.w} px.`, true); }
      const path = `${me.id}/${d.id}/cover-${newKey()}-${safeName(file.name)}`;
      const up = { pct: 0 }; RM.uploads.set('cover', up); RM.files.set('cover-url', sz.url); draw();
      try {
        const { xhr, done } = await uploadFile(path, file, (p) => { up.pct = p; const bar = document.querySelector('.rm-art .bar i'); if (bar) bar.style.width = (p * 100).toFixed(0) + '%'; });
        up.xhr = xhr; await done;
        d.cover = { path, name: file.name, w: sz.w }; RM.uploads.delete('cover'); saveDraft(); toast('Artwork uploaded');
      } catch (e) { RM.uploads.delete('cover'); RM.files.delete('cover-url'); if (e.message !== 'cancelled') toast(friendly(e), true); }
      if (RM.draft === d && d.step === 'art') RM.redraw?.();
    };
    fileIn.onchange = () => pick(fileIn.files[0]);
    const drop = dropZone(h('div', { class: 'rm-drop-in' }, svgIcon('<path d="M12 16V4m0 0-4 4m4-4 4 4"/><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>', 26), h('b', { text: d.cover || u ? 'Replace artwork' : 'Upload artwork' }), h('small', { text: 'JPG or PNG · drag it here or tap to choose' })), () => fileIn.click(), (files) => pick(files[0]));
    const has = d.cover || u;
    return [h('div', { class: 'rm-kicker', text: 'Step 3' }), h('h2', { text: 'Artwork' }),
      h('div', { class: 'rm-art' + (has ? ' has' : '') },
        has ? h('div', { class: 'rm-art-prev' }, preview, u ? h('div', { class: 'bar' }, h('i', { style: `width:${(u.pct * 100).toFixed(0)}%` })) : h('div', { class: 'note', text: `${d.cover.name} · ${d.cover.w} × ${d.cover.w} px` })) : null,
        drop, fileIn),
      h('div', { class: 'rm-guide' }, h('h3', { text: 'Artwork guidelines' }), h('ul', null,
        [`Square, ${ART_MIN} × ${ART_MIN} px recommended (up to ${ART_MAX})`, `JPG or PNG under ${Math.min(36, MAX_MB)} MB`, 'RGB color, not CMYK', 'Sharp, no blur, borders or pixelation', 'No logos of stores, URLs, social handles or prices', 'The label reviews every cover before release'].map((t) => h('li', { text: t })))),
      nav(!u)];
  }

  /* step 4 */
  function addFiles(files) {
    const bad = files.find((f) => !/\.(wav|flac|aiff?|mp3)$/i.test(f.name));
    if (bad) toast(`“${bad.name}” isn’t a WAV, FLAC, AIFF or MP3 file.`, true);
    for (const file of files.filter((f) => f !== bad)) {
      if (file.size > MAX_MB * 1048576) { toast(`“${file.name}” is over ${MAX_MB} MB. Export a smaller file or ask the label.`, true); continue; }
      const t = { key: newKey(), title: file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim(), version: '', artists: '', featured: '', isrc: '',
        explicit: false, clean: false, lyrics: '', participants: [{ name: me.artist_name || '', role: 'Songwriter' }], path: '', name: file.name, size: file.size, duration: 0 };
      d.tracks.push(t); startTrackUpload(t, file);
    }
    saveDraft(); draw();
  }
  async function startTrackUpload(t, file) {
    const up = { pct: 0 }; RM.uploads.set(t.key, up); RM.files.set(t.key, file); t.lost = false;
    audioDuration(file).then((s) => { t.duration = s; saveDraft(); const el = document.querySelector(`[data-k="${t.key}"] .dur`); if (el) el.textContent = fmtDur(s); });
    const path = `${me.id}/${d.id}/t-${t.key}-${safeName(file.name)}`;
    try {
      const { xhr, done } = await uploadFile(path, file, (p) => { up.pct = p; const bar = document.querySelector(`[data-k="${t.key}"] .bar i`); if (bar) bar.style.width = (p * 100).toFixed(0) + '%'; });
      up.xhr = xhr; await done;
      t.path = path; t.name = file.name; t.size = file.size; RM.uploads.delete(t.key);
    } catch (e) { if (e.message === 'cancelled') { RM.uploads.delete(t.key); return; } up.err = friendly(e); toast(`${t.title}: ${up.err}`, true); }
    saveDraft();
    if (RM.draft !== d) return; if (d.step === 'tracks') RM.redraw?.(); else RM.refreshSide?.();
  }
  function stepTracks() {
    const ti = typeInfo(d.type);
    const fileIn = h('input', { type: 'file', accept: AUDIO_ACCEPT, multiple: true, hidden: true });
    fileIn.onchange = () => { addFiles([...fileIn.files]); fileIn.value = ''; };
    const move = (i, dir) => { const j = i + dir; if (j < 0 || j >= d.tracks.length) return; [d.tracks[i], d.tracks[j]] = [d.tracks[j], d.tracks[i]]; saveDraft(); draw(); };
    const remove = (t) => (e) => {
      const b = e.currentTarget;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Sure?'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Remove'; }, 3000); return; }
      const u = RM.uploads.get(t.key); if (u && u.xhr) u.xhr.abort();
      RM.uploads.delete(t.key); RM.files.delete(t.key); d.tracks = d.tracks.filter((x) => x !== t); saveDraft(); draw();
    };
    const rows = d.tracks.map((t, i) => {
      const u = RM.uploads.get(t.key);
      const replace = h('input', { type: 'file', accept: AUDIO_ACCEPT, hidden: true, onchange: (e) => { const f = e.target.files[0]; if (f) { RM.uploads.delete(t.key); startTrackUpload(t, f); draw(); } } });
      const status = u && !u.err ? h('div', { class: 'bar' }, h('i', { style: `width:${(u.pct * 100).toFixed(0)}%` }))
        : u && u.err ? h('span', { class: 'rm-err' }, 'Upload failed · ', h('button', { type: 'button', class: 'x', onclick: () => replace.click(), text: 'Try again' }))
          : t.lost || !t.path ? h('span', { class: 'rm-err' }, 'Upload interrupted · ', h('button', { type: 'button', class: 'x', onclick: () => replace.click(), text: 'Choose the file again' }))
            : null;
      return h('div', { class: 'rm-track', 'data-k': t.key },
        h('span', { class: 'num', text: String(i + 1) }),
        h('div', { class: 'meta' },
          h('div', { class: 'ttl' }, t.title || 'Untitled', t.version ? h('span', { class: 'muted', text: ` (${t.version})` }) : null, t.explicit ? h('span', { class: 'tag', title: 'Explicit', text: 'E' }) : null, t.clean ? h('span', { class: 'tag soft', text: 'Clean' }) : null),
          h('div', { class: 'note' }, [d.type === 'Compilation' ? t.artists || 'No track artist' : null, t.name].filter(Boolean).join(' · '), ' ', h('span', { class: 'dur', text: fmtDur(t.duration) })),
          status, replace),
        h('div', { class: 'acts' },
          h('button', { type: 'button', class: 'iconbtn', title: 'Move up', 'aria-label': `Move track ${i + 1} up`, disabled: i === 0, onclick: () => move(i, -1), text: '↑' }),
          h('button', { type: 'button', class: 'iconbtn', title: 'Move down', 'aria-label': `Move track ${i + 1} down`, disabled: i === d.tracks.length - 1, onclick: () => move(i, 1), text: '↓' }),
          h('button', { type: 'button', class: 'btn ghost sm', onclick: () => editTrack(t), text: 'Edit' }),
          h('button', { type: 'button', class: 'x', onclick: remove(t), text: 'Remove' })));
    });
    const busyUp = d.tracks.some((t) => RM.uploads.has(t.key) && !RM.uploads.get(t.key).err);
    return [h('div', { class: 'rm-kicker', text: 'Step 4' }), h('div', { class: 'spread' }, h('h2', { text: 'Tracks' }), ti ? h('span', { class: 'note', text: `${d.type} needs ${ti.need} · ${d.tracks.length} added` }) : null),
      d.tracks.length ? h('div', { class: 'rm-tracks' }, rows) : null,
      dropZone(h('div', { class: 'rm-drop-in' }, svgIcon('<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>', 26), h('b', { text: d.tracks.length ? 'Add more tracks' : 'Upload tracks' }), h('small', { text: `WAV preferred (FLAC, AIFF or MP3 also work) · up to ${MAX_MB} MB each · drop several at once` })), () => fileIn.click(), addFiles),
      fileIn,
      d.tracks.length ? h('p', { class: 'note', text: 'Tap Edit on each track to add songwriters, producers, lyrics and the explicit flag.' }) : null,
      nav(!busyUp)];
  }

  /* track editor (dialog) */
  function editTrack(t) {
    const dlg = h('dialog', { class: 'rm-dlg', 'aria-label': 'Edit track' });
    const tabs = [['info', 'Information'], ['people', 'Participants'], ['audio', 'Audio'], ['lyrics', 'Lyrics']];
    let tab = 'info';
    const body = h('div', { class: 'rm-dlg-body' });
    const tabBar = h('nav', { class: 'rm-dlg-tabs' });
    const tset = (k) => (e) => { t[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; if (k === 'isrc') t.isrc = t.isrc.replace(/[\s-]/g, '').toUpperCase(); saveDraft(); };
    const toggle = (k, label, hint) => h('label', { class: 'sw' }, h('input', { type: 'checkbox', checked: t[k], onchange: (e) => { tset(k)(e); if (k === 'explicit' && t.explicit) t.clean = false; if (k === 'clean' && t.clean) t.explicit = false; paint(); } }), h('span', { class: 'knob' }), h('span', null, h('b', { text: label }), hint ? h('small', { text: hint }) : null));
    function paint() {
      tabBar.replaceChildren(...tabs.map(([k, l]) => h('button', { type: 'button', 'aria-current': k === tab ? 'page' : null, onclick: () => { tab = k; paint(); }, text: l })));
      const i = d.tracks.indexOf(t);
      if (tab === 'info') body.replaceChildren(
        h('div', { class: 'grid2' }, field('Track title', h('input', { value: t.title, maxlength: '120', oninput: tset('title') })), field('Version', h('input', { value: t.version, maxlength: '60', placeholder: 'e.g. Radio Edit', oninput: tset('version') }), 'Optional')),
        h('div', { class: 'grid2' }, field(d.type === 'Compilation' ? 'Track artist' : 'Track artist (if different)', h('input', { value: t.artists, maxlength: '120', placeholder: d.type === 'Compilation' ? '' : d.artist, oninput: tset('artists') })), field('Featured artists', h('input', { value: t.featured, maxlength: '200', placeholder: 'Comma separated', oninput: tset('featured') }), 'Optional')),
        field('ISRC', h('input', { value: t.isrc, maxlength: '15', placeholder: 'Leave blank and the label assigns one', oninput: tset('isrc') }), 'Looks like USABC2612345'),
        toggle('explicit', 'Contains explicit content', 'Strong language, violence or sexual references'),
        toggle('clean', 'Clean version', 'This is the edited version of a track that also has an explicit version'));
      if (tab === 'people') {
        const list = h('div', { class: 'rm-people' });
        const drawPeople = () => list.replaceChildren(...t.participants.map((p, j) => h('div', { class: 'rm-person' },
          h('input', { value: p.name, maxlength: '100', placeholder: 'Full name', 'aria-label': 'Name', oninput: (e) => { p.name = e.target.value; saveDraft(); } }),
          h('select', { 'aria-label': 'Role', onchange: (e) => { p.role = e.target.value; saveDraft(); } }, ROLES.map((r) => h('option', { text: r, selected: p.role === r }))),
          h('button', { type: 'button', class: 'x', onclick: () => { t.participants.splice(j, 1); saveDraft(); drawPeople(); }, text: 'Remove' }))));
        drawPeople();
        body.replaceChildren(h('p', { class: 'note', text: 'Use legal names for songwriters and composers. Stores and publishers use them to pay songwriting royalties. At least one songwriter or composer is required.' }), list,
          h('div', null, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { t.participants.push({ name: '', role: t.participants.length ? 'Producer' : 'Songwriter' }); saveDraft(); drawPeople(); list.lastElementChild?.querySelector('input')?.focus(); }, text: '+ Add person' })));
      }
      if (tab === 'audio') {
        const player = h('audio', { controls: true, preload: 'metadata' });
        const f = RM.files.get(t.key);
        if (f) player.src = URL.createObjectURL(f); else signed(t.path).then((x) => { if (x) player.src = x; });
        body.replaceChildren(player, h('p', { class: 'note', text: [t.name, t.size ? fmtMB(t.size) : '', fmtDur(t.duration)].filter(Boolean).join(' · ') }),
          h('p', { class: 'note', text: 'To swap the audio, close this and use “Remove”, then add the new file. WAV at 44.1 kHz / 16-bit or higher is best.' }));
      }
      if (tab === 'lyrics') body.replaceChildren(h('textarea', { class: 'rm-lyrics', maxlength: '10000', placeholder: 'Paste the lyrics here (optional). Leave blank for instrumentals.', 'aria-label': 'Lyrics', oninput: tset('lyrics') }, t.lyrics));
      dlg.querySelector('.rm-dlg-head .ttl').textContent = `${t.title || 'Untitled'}  ·  Track ${i + 1} of ${d.tracks.length}`;
    }
    dlg.append(h('div', { class: 'rm-dlg-head' }, h('span', { class: 'ttl' }), h('button', { type: 'button', class: 'btn sm', onclick: () => dlg.close(), text: '✓ Done' })), tabBar, body);
    dlg.addEventListener('close', () => { dlg.remove(); draw(); });
    document.body.append(dlg); paint(); dlg.showModal();
  }

  /* step 5 */
  function stepReview() {
    const iss = rmIssues(d);
    const coverImg = h('img', { class: 'cover', alt: '' });
    if (RM.files.get('cover-url')) coverImg.src = RM.files.get('cover-url'); else if (d.cover) signed(d.cover.path).then((x) => { if (x) coverImg.src = x; });
    const rights = h('input', { type: 'checkbox', checked: d.rights, onchange: (e) => { set('rights')(e); draw(); } });
    const btn = h('button', { type: 'button', class: 'btn', disabled: iss.length > 0, text: 'Submit to the label' });
    btn.onclick = async () => {
      const ok = await busy(btn, 'Submitting…', async () => {
        const credits = [...new Set(d.tracks.flatMap((t) => t.participants.filter((p) => p.name.trim()).map((p) => `${p.role}: ${p.name.trim()}`)))];
        const tracks = d.tracks.map((t) => ({ title: t.title.trim(), version: t.version.trim(), artists: t.artists.trim(), featured: t.featured.trim(), isrc: t.isrc, explicit: !!t.explicit, clean: !!t.clean,
          lyrics: t.lyrics.trim(), participants: t.participants.filter((p) => p.name.trim()).map((p) => ({ name: p.name.trim(), role: p.role })), duration: Math.round(t.duration || 0), path: t.path }));
        const details = { version: d.version.trim(), featured: d.featured.trim(), genre2: d.genre2, language: d.language, c_line: d.cLine.trim(), p_line: d.pLine.trim(),
          original_release_date: d.prev ? d.origDate : null, explicit: tracks.some((t) => t.explicit) };
        const { error } = await sb.from('releases').insert({ id: d.id, owner: me.id, title: d.title.trim(), artist: d.artist.trim(), type: d.type, genre: d.genre, release_date: d.date, imprint: d.imprint, credits, tracks, cover_path: d.cover.path, details });
        if (error && /details|check constraint|releases_type_check/i.test(error.message)) throw new Error('The label needs to run the portal 1.1 database update before releases can be submitted. Your draft is saved.');
        if (error) throw error;
      });
      if (ok) { localStorage.removeItem(draftKey()); RM.draft = null; RM.files.clear(); toast('Submitted. The label will review it soon.'); location.hash = '#releases'; }
    };
    const totalDur = d.tracks.reduce((a, t) => a + (t.duration || 0), 0);
    return [h('div', { class: 'rm-kicker', text: 'Step 5' }), h('h2', { text: 'Review & submit' }),
      h('div', { class: 'rel' }, coverImg, h('div', { style: 'display:grid;gap:3px;min-width:0' },
        h('span', { class: 'ttl', text: d.title ? d.title + (d.version ? ` (${d.version})` : '') : 'Untitled release' }),
        h('span', { class: 'note', text: [d.artist + (d.featured ? ` feat. ${d.featured}` : ''), d.type, imprintName(d.imprint)].filter(Boolean).join(' · ') }),
        h('span', { class: 'note', text: [d.genre + (d.genre2 ? ' / ' + d.genre2 : ''), d.language, d.date ? 'out ' + day(d.date) : ''].filter(Boolean).join(' · ') }),
        h('span', { class: 'note', text: `© ${d.cLine} · ℗ ${d.pLine}` }))),
      h('div', { class: 'rm-tracks compact' }, d.tracks.map((t, i) => h('div', { class: 'rm-track' }, h('span', { class: 'num', text: String(i + 1) }),
        h('div', { class: 'meta' }, h('div', { class: 'ttl' }, t.title || 'Untitled', t.version ? h('span', { class: 'muted', text: ` (${t.version})` }) : null, t.explicit ? h('span', { class: 'tag', text: 'E' }) : null, t.clean ? h('span', { class: 'tag soft', text: 'Clean' }) : null), h('div', { class: 'note', text: t.participants.filter((p) => p.name.trim()).map((p) => `${p.role}: ${p.name}`).join(' · ') || 'No credits yet' })),
        h('span', { class: 'note', text: fmtDur(t.duration) })))),
      d.tracks.length ? h('p', { class: 'note', text: `${d.tracks.length} track${d.tracks.length === 1 ? '' : 's'}${totalDur ? ' · ' + fmtDur(totalDur) + ' total' : ''}` }) : null,
      iss.length ? h('div', { class: 'rm-issues' }, h('b', { text: iss.length === 1 ? '1 thing to fix' : `${iss.length} things to fix` }),
        h('ul', null, iss.map((x) => h('li', null, h('button', { type: 'button', class: 'linkbtn', onclick: () => go(x.step), text: x.msg }))))) : null,
      h('label', { class: 'check' }, rights, 'I own or control the rights to these recordings and artwork, and every sample is cleared or listed in the credits.'),
      h('div', { class: 'rm-nav' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => go('tracks'), text: '← Back' }), btn)];
  }

  function draw() {
    if (location.hash !== '#submit') return;
    const steps = { type: stepType, basics: stepBasics, art: stepArt, tracks: stepTracks, review: stepReview };
    if (!steps[d.step]) d.step = 'type';
    side = sideNav();
    root.replaceChildren(side, h('section', { class: 'panel rm-body' }, steps[d.step]()));
  }
  RM.redraw = draw; RM.refreshSide = () => { if (location.hash === '#submit' && side?.isConnected) refreshSide(); };
  page(h('div', { class: 'spread' }, h('div', null, h('h1', { text: 'New release' }), h('p', { class: 'muted', text: 'Your progress saves automatically, so you can come back any time.' }))), root);
  draw();
}

// Click or drag-and-drop file target
function dropZone(inner, onClick, onFiles) {
  const z = h('div', { class: 'rm-drop', role: 'button', tabindex: '0', onclick: onClick, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } }, inner);
  z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('over'); });
  z.addEventListener('dragleave', () => z.classList.remove('over'));
  z.addEventListener('drop', (e) => { e.preventDefault(); z.classList.remove('over'); const f = [...(e.dataTransfer?.files || [])]; if (f.length) onFiles(f); });
  return z;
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
    const dt = r.details || {};
    const urls = await Promise.all(tracks.map((t) => signed(t.path)));
    const facts = [
      dt.version && ['Version', dt.version], dt.featured && ['Featured', dt.featured],
      ['Genre', [r.genre, dt.genre2].filter(Boolean).join(' / ')], dt.language && ['Language', dt.language],
      dt.c_line && ['©', dt.c_line], dt.p_line && ['℗', dt.p_line], dt.original_release_date && ['First released', day(dt.original_release_date)],
    ].filter((x) => x && x[1]);
    body.append(...[
      facts.length ? h('p', { class: 'note' }, facts.flatMap(([k, v], i) => [i ? ' · ' : '', h('b', { text: k + ' ' }), v])) : null,
      h('div', { class: 'tracklist' }, tracks.map((t, i) => h('div', { style: 'display:grid;gap:6px' },
        h('div', { class: 'spread' },
          h('span', { class: 'ttl trk-meta' }, `${i + 1}. ${t.title || 'Untitled'}${t.version ? ` (${t.version})` : ''}`, t.explicit ? h('span', { class: 'tag', title: 'Explicit', text: 'E' }) : null, t.clean ? h('span', { class: 'tag soft', text: 'Clean' }) : null),
          h('span', { class: 'ref', text: [fmtDur(t.duration), t.isrc || 'No ISRC'].filter(Boolean).join(' · ') })),
        t.artists || t.featured ? h('p', { class: 'note', text: [t.artists, t.featured && 'feat. ' + t.featured].filter(Boolean).join(' ') }) : null,
        (t.participants || []).length ? h('p', { class: 'note', text: t.participants.map((p) => `${p.role}: ${p.name}`).join(' · ') }) : null,
        urls[i] ? h('audio', { controls: true, preload: 'none', src: urls[i] }) : h('p', { class: 'note', text: 'Audio unavailable.' }),
        t.lyrics ? h('details', null, h('summary', { class: 'note', style: 'cursor:pointer', text: 'Lyrics' }), h('p', { class: 'note', style: 'white-space:pre-wrap;margin-top:6px', text: t.lyrics })) : null))),
      !tracks.some((t) => (t.participants || []).length) && (r.credits || []).length ? h('div', null, h('h3', { text: 'Credits' }), h('p', { class: 'note', text: r.credits.join(' · ') })) : null,
      h('p', { class: 'note', text: `Submitted ${day(r.created_at)} · ${r.artist}` })].filter(Boolean));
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
