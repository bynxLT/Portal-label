import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s) => document.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safe = (n) => n.replace(/[^\w.\-]+/g, '_');
const ST = ['submitted', 'in_review', 'approved', 'delivered'];
const LBL = { submitted: 'Submitted', in_review: 'In review', approved: 'Approved', delivered: 'Delivered', failed: 'Delivery failed' };

let me = null, mode = 'in', sent = false, page = 'list', tab = 'artists', tracks = [], cover = null, calendarOffset = 0, selectedRelease = null;
let photo = null, bannerPhoto = null, selectedArtist = null, profileReturnPage = 'social', queue = [], qi = 0;
const Q = {}, RL = {};
// Short-lived in-memory caches prevent repeat Supabase and Storage requests on every navigation.
const DATA_CACHE = new Map(), URL_CACHE = new Map();
const CACHE_TTL = 30_000;
let renderVersion = 0, presenceTimer = null;
async function cachedData(key, fetcher, ttl = CACHE_TTL) {
  const hit = DATA_CACHE.get(key);
  if (hit && Date.now() - hit.time < ttl) return hit.value;
  const value = await fetcher();
  if (!value?.error) DATA_CACHE.set(key, { time: Date.now(), value });
  return value;
}
function invalidateData() { DATA_CACHE.clear(); }
function clearUserCaches() { DATA_CACHE.clear(); URL_CACHE.clear(); }


async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  await load(session);
  sb.auth.onAuthStateChange((_e, s) => { if (!s || s.user.id !== me?.id) load(s); });
}
async function load(session) {
  me = null; clearUserCaches();
  if (session) {
    const { data } = await sb.from('profiles').select('*').eq('id', session.user.id).single();
    me = data;
    if (me && !me.is_admin) { flexState = readFlexState(me.id); if (flexState.enabled && !flexState.amount) rerollFlex(); }
    else flexState = { enabled: false, amount: 0 };
    if (me?.is_admin) page = 'overview'; else if (me?.status === 'approved' && page === 'overview') page = 'list';
  }
  if (me && (me.is_admin || me.status === 'approved')) { listen(); refreshUnread(); sb.rpc('touch_active'); if (!presenceTimer) presenceTimer=setInterval(()=>{if(me&&!document.hidden){sb.rpc('touch_active');if(page==='social')render();}},90000); }
  render();
}

const nav = () => {
  if (!me) return `<header class="auth-brand"><div class="brand-mark">AH</div><div><b>Ana Hill</b><span> DISTRIBUTION</span></div></header>`;
  const admin = !!me.is_admin;
  const items = admin ? [['home','Overview','⌂'],['artists','Artists','♙'],['releases','Releases','♫'],['calendar','Calendar','▦'],['social','Social','◉'],['msgs','Messages','✉']] : [['list','Dashboard','⌂'],['people','People','♙'],['new','New release','＋'],['calendar','Calendar','▦'],['social','Social','◉'],['profile','Edit profile','◎'],['msgs','Messages','✉']];
  return `<div class="app-shell"><aside class="sidebar glass"><div class="brand"><div class="brand-mark">AH</div><div class="brand-copy"><b>Ana Hill</b><span>DISTRIBUTION</span></div></div><div class="side-label">WORKSPACE</div><nav class="side-nav">${items.map(([key,label,ico])=>`<button class="side-link ${(page===key || (admin && key==='home' && (page==='overview' || page==='list')) || (admin && key===tab && page==='list'))?'active':''}" data-a="${key==='msgs'?'msgs':key==='social'?'social':key==='new'?'new':key==='profile'?'profile':key==='artists'||key==='releases'?'tabpage':'page'}" ${key==='artists'||key==='releases'?`data-page="${key}"`:key==='calendar'||key==='home'||key==='list'||key==='people'?`data-page="${key}"`:''} ${key==='artists'||key==='releases'?`data-t="${key}"`:''}><span class="side-ico">${ico}</span>${label}${key==='msgs'&&unread?`<i>${unread}</i>`:''}</button>`).join('')}</nav><div class="sidebar-bottom"><div class="side-user"><div class="user-dot">${esc(initials(me.display_name || me.artist_name))}</div><div class="user-copy"><b>${esc(me.display_name || me.artist_name || 'Account')}</b><span>${admin?'Administrator':'Artist account'}</span></div></div><button class="side-link" data-a="settings"><span class="side-ico">⚙</span>Settings</button><button class="side-link" data-a="out"><span class="side-ico">↗</span>Sign out</button><div class="side-version">AHD-0.0.21</div></div></aside><main class="main-area"><header class="topbar"><div><div class="eyebrow">ANA HILL DISTRIBUTION</div><div class="top-date">${new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})}</div></div><div class="top-actions"><button class="g wx" id="wx" data-a="wx">${esc(wxText())}</button><button class="icon-btn" data-a="settings" aria-label="Settings">⚙</button><div class="top-avatar">${esc(initials(me.display_name || me.artist_name))}</div></div></header>`;
};

async function render() {
  const version = ++renderVersion;
  if (!app.firstElementChild) app.innerHTML = nav() + '<section class="page-content"><div class="sk"></div><div class="sk"></div></section>' + (me ? '</main></div>' : '');
  app.setAttribute('aria-busy', 'true');
  let body;
  try {
    body = !me ? authView() : page === 'msgs' && (me.is_admin || me.status === 'approved') ? await msgsView() : page === 'social' && (me.is_admin || me.status === 'approved') ? await socialView() : page === 'party' && (me.is_admin || me.status === 'approved') ? await partyView() : page === 'release' ? await releaseDetailView() : page === 'artist-profile' ? await artistProfileView() : page === 'people' && !me.is_admin && me.status === 'approved' ? await peopleView() : me.is_admin ? (page === 'calendar' ? await calendarView() : await adminView()) : me.status !== 'approved' ? pendingView() : page === 'new' ? newView() : page === 'profile' ? profileView() : page === 'calendar' ? await calendarView() : await listView();
  } catch (err) { body = `<p class="err">${esc(err.message)}</p>`; }
  if (version !== renderVersion) return;
  app.innerHTML = nav() + `<section class="page-content">${body}</section>` + (me ? '</main></div>' : '');
  app.removeAttribute('aria-busy');
  countUp();
  if (page === 'msgs' && chat) drawThread();
  if (page === 'new' && me && !me.is_admin) drawTracks();
}

function authView() {
  if (sent) return `<div class="c" style="padding:3rem 0"><h2>Check your email</h2><p class="mut">We sent a verification link. Open it, then come back and sign in.</p><button class="p" data-a="mode" data-m="in">Go to sign in</button></div>`;
  const up = mode === 'up';
  return `<div class="c" style="padding:2rem 0 .5rem"><h1>Deliver your music<br>to the world.</h1><p class="mut">${up ? 'Create your artist account. We’ll confirm you’re on the label before you can submit.' : 'Sign in to submit and track your releases.'}</p></div>
  <form id="auth" class="card" style="max-width:380px;margin:1rem auto">
    ${up ? '<label>Artist name</label><input name="name" required>' : ''}
    <label>Email</label><input name="email" type="email" required>
    <label>Password</label><input name="password" type="password" required minlength="8">
    <div class="err" id="msg"></div>
    <button class="p" style="width:100%" type="submit">${up ? 'Create account' : 'Sign in'}</button>
    <div class="c"><button type="button" class="g" data-a="mode" data-m="${up ? 'in' : 'up'}">${up ? 'I already have an account' : 'Create an account'}</button></div>
  </form>`;
}

function pendingView() {
  const rej = me.status === 'rejected';
  return `<div class="c" style="padding:3rem 0;max-width:420px;margin:0 auto"><h2>${rej ? 'Access not approved' : 'Waiting for approval'}</h2><p class="mut">${rej ? 'We couldn’t match this account to an artist on the label. If that’s a mistake, contact the label directly.' : `Your email is verified. We’re confirming that ${esc(me.artist_name)} is on the label. You can submit music once you’re approved.`}</p><button class="p" data-a="check">Check status</button></div>`;
}

async function urls(paths) {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return {};
  const now = Date.now(), out = {}, missing = [];
  for (const path of unique) {
    const hit = URL_CACHE.get(path);
    if (hit && hit.expires > now + 60_000) out[path] = hit.url;
    else missing.push(path);
  }
  if (missing.length) {
    const { data, error } = await sb.storage.from('releases').createSignedUrls(missing, 3600);
    if (error) throw error;
    for (const item of data || []) if (item.signedUrl) {
      URL_CACHE.set(item.path, { url: item.signedUrl, expires: now + 3_500_000 });
      out[item.path] = item.signedUrl;
    }
  }
  return out;
}

function card(r, u, admin) {
  RL[r.id] = r;
  Q[r.id] = (r.tracks || []).map((t) => ({ src: u[t.path], title: t.title, artist: r.artist, cover: u[r.cover_path] }));
  const k = ST.indexOf(r.status);
  const trk = r.status === 'failed' ? `<div class="fail">Delivery failed${r.failure_note ? ': ' + esc(r.failure_note) : ''}</div>` : `<div class="trk">${ST.map((s, i) => `<span class="ts ${i < k ? 'done' : i === k ? 'now' : ''}">${LBL[s]}</span>`).join('')}</div>`;
  const tl = (r.tracks || []).map((t, i) => `<div style="border-top:.5px solid var(--ln);padding:8px 0;font-size:14px">${i + 1}. ${esc(t.title)} <span class="mut" style="font-size:12px">${t.isrc ? 'ISRC ' + esc(t.isrc) : 'No ISRC'}</span>${u[t.path] ? `<button class="g" data-a="play" data-q="${r.id}" data-i="${i}">\u25B6\uFE0E Play</button>` : ''}${admin && t.lyrics ? `<details><summary class="mut">Lyrics</summary><div style="white-space:pre-wrap">${esc(t.lyrics)}</div></details>` : ''}</div>`).join('');
  const acts = admin ? `<div class="row" style="justify-content:flex-start;margin-top:10px">${k > 0 ? `<button class="g" data-a="rel" data-back="1" data-id="${r.id}" data-st="${ST[k - 1]}">← Back to ${LBL[ST[k - 1]].toLowerCase()}</button>` : ''}${k >= 0 && k < 3 ? `<button class="p s" data-a="rel" data-id="${r.id}" data-st="${ST[k + 1]}">Move to ${LBL[ST[k + 1]].toLowerCase()}</button>` : ''}${k >= 2 ? `<button class="g" style="color:var(--err)" data-a="fail" data-id="${r.id}">Delivery failed</button>` : ''}${r.status === 'failed' ? `<button class="p s" data-a="rel" data-id="${r.id}" data-st="approved">Retry delivery</button>` : ''}<button class="g" data-a="dl" data-id="${r.id}">Download files</button><button class="g" data-a="dlmeta" data-id="${r.id}">Download info</button><button class="g" style="color:var(--err)" data-a="del" data-id="${r.id}">Delete</button></div>` : '';
  return `<div class="card"><div class="row" style="justify-content:flex-start;align-items:flex-start"><img class="cov" alt="" src="${u[r.cover_path] || ''}"><div><b>${esc(r.title)}</b><div class="mut">${esc(r.artist)}</div><div class="mut" style="font-size:13px">${r.type} · ${esc(r.genre)} · Release ${esc(r.release_date)}</div></div></div>${trk}<div class="mut" style="font-size:13px;margin-top:10px">${(r.credits || []).map(esc).join(' · ')}</div>${tl}${acts}</div>`;
}

const initials = (s) => (s || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const href = (s) => (/^https?:\/\//i.test(s) ? s : 'https://' + s);

function who(p, u) {
  const av = u[p.avatar_path] ? `<img class="av" alt="" src="${u[p.avatar_path]}">` : `<div class="av">${esc(initials(p.artist_name))}</div>`;
  const links = [
    p.instagram ? `<a href="https://instagram.com/${encodeURIComponent(p.instagram.replace(/^@/, ''))}" target="_blank" rel="noopener">Instagram</a>` : '',
    p.website ? `<a href="${esc(href(p.website))}" target="_blank" rel="noopener">Website</a>` : '',
  ].filter(Boolean).join(' · ');
  return `<div class="row" style="justify-content:flex-start;align-items:flex-start;flex-wrap:nowrap">${av}<div style="flex:1;min-width:0"><b>${esc(p.artist_name)}</b>${p.bio ? `<div class="mut" style="font-size:14px;white-space:pre-wrap">${esc(p.bio)}</div>` : ''}${links ? `<div style="font-size:13px;margin-top:4px">${links}</div>` : ''}</div></div>`;
}

const usd = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n || 0);
const stats = (list) => `<div class="stats">${list.map(([n, l, t, d]) => `<div class="stat glass"${t ? ` data-a="tab" data-t="${t}" style="cursor:pointer"` : ''}><div class="num" data-n="${n}"${d ? ' data-usd="1"' : ''}>0</div><div class="mut" style="font-size:12px">${l}</div></div>`).join('')}</div>`;

function countUp() {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches || !!S.performance;
  document.querySelectorAll('.num').forEach((el) => {
    const n = +el.dataset.n, fmt = (x) => (el.dataset.usd ? usd(x) : Math.round(x));
    if (!n || still) { el.textContent = fmt(n); return; }
    const t0 = performance.now();
    (function f(t) { const k = Math.min(1, (t - t0) / 800); el.textContent = fmt(n * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(f); })(t0);
  });
}

async function listView() {
  const { data, error } = await cachedData('releases:' + me.id, () => sb.from('releases').select('*').order('created_at', { ascending: false }));
  if (error) throw error;
  const visible = data.slice(0, 4);
  const u = await urls([me.avatar_path, ...visible.flatMap((r) => [r.cover_path, ...(r.tracks || []).map((t) => t.path)])]);
  const n = (f) => data.filter(f).length;
  const next = data.filter(r => r.release_date && r.release_date >= iso(new Date())).sort((a,b)=>a.release_date.localeCompare(b.release_date)).slice(0,3);
  const roles = Array.isArray(me.roles) ? me.roles : [];
  const flexOn = !!flexState.enabled;
  const shownEarnings = flexOn ? flexState.amount : (me.earnings || 0);
  const roleTags = roles.map(x=>`<span class="tag">${esc(x.charAt(0).toUpperCase()+x.slice(1))}</span>`).join('') || '<span class="tag">Artist</span>';
  const complete = [me.bio,me.avatar_path,me.instagram,me.website].filter(Boolean).length;
  const particles = Array.from({length:18},(_,i)=>`<i style="--x:${(i*37+7)%100}%;--y:${(i*53+11)%100}%;--size:${2+(i%4)}px;--dur:${9+(i%7)}s;--delay:-${i%13}s"></i>`).join('');
  const cashLayers = Math.min(18,Math.max(3,Math.ceil(Math.log10(Math.max(1,shownEarnings)+1)*3)));
  const cashBills = Array.from({length:cashLayers},(_,i)=>`<i style="--bill:${i}"></i>`).join('');
  return `<section class="welcome-row"><div><div class="eyebrow">YOUR CREATIVE WORKSPACE</div><h1>Welcome back, ${esc(me.display_name || me.artist_name)}.</h1><p class="mut">Your music journey, all in one place.</p></div><button class="p" data-a="new">＋ Submit a release</button></section>
  <div class="artist-hero glass"><div class="ps5-particle-field" aria-hidden="true">${particles}</div><div class="artist-identity">${u[me.avatar_path]?`<img class="hero-avatar" src="${u[me.avatar_path]}" alt="">`:`<div class="hero-avatar avatar-fallback">${esc(initials(me.artist_name))}</div>`}<div><div class="eyebrow">ARTIST PROFILE</div><h2>${esc(me.display_name || me.artist_name)}</h2><div class="role-tags">${roleTags}</div><p class="mut hero-bio">${esc(me.bio || 'Add a bio to introduce yourself to the AHD community.')}</p><div class="hero-links">${me.instagram?`<span>Instagram · @${esc(me.instagram.replace(/^@/,''))}</span>`:''}${me.website?`<span>Website · ${esc(me.website)}</span>`:''}</div></div></div><div class="profile-completion"><div class="completion-head"><span>Profile completion</span><b>${Math.round(complete/4*100)}%</b></div><div class="completion-track"><i style="width:${complete/4*100}%"></i></div><button class="g" data-a="profile">Edit profile ↗</button></div></div>
  ${stats([[data.length,'Total releases'],[n(r=>['submitted','in_review','approved'].includes(r.status)),'In progress'],[n(r=>r.status==='delivered'),'Delivered']]).replace('class="stats"','class="stats stats-three"')}
  <div class="cash-showcase glass"><div class="cash-copy"><div class="eyebrow">${flexOn?'FLEX MODE · SIMULATED':'YOUR EARNINGS'}</div><div class="cash-value num" data-n="${shownEarnings}" data-usd="1">0</div><div class="cash-caption">${flexOn?'Just for the flex · your real balance is unchanged':'Your current artist earnings'}</div>${flexOn?'<div class="cash-controls"><button class="g s" data-a="flex-reroll">↻ Reroll amount</button><span>Actual: '+usd(me.earnings||0)+'</span></div>':''}</div><div class="cash-art" aria-hidden="true"><div class="cash-stack cash-stack-a">${cashBills}</div><div class="cash-stack cash-stack-b">${cashBills}</div><div class="cash-stack cash-stack-c">${cashBills}</div><span class="cash-spark spark-one">✦</span><span class="cash-spark spark-two">✧</span></div></div>
  <div class="dashboard-grid"><div class="panel glass"><div class="section-head"><div><div class="eyebrow">YOUR CATALOG</div><h2>Recent releases</h2></div><button class="g" data-a="page" data-page="calendar">View calendar ↗</button></div>${data.length?data.slice(0,4).map(r=>card(r,u,false)).join(''):'<div class="empty-state"><div class="empty-icon">♫</div><b>Your catalog starts here</b><p class="mut">Submit your first release and track its journey.</p><button class="p" data-a="new">Create release</button></div>'}</div><div class="panel glass"><div class="section-head"><div><div class="eyebrow">COMING UP</div><h2>Release schedule</h2></div><span class="tag">${next.length} upcoming</span></div>${next.length?next.map(r=>`<div class="upcoming-item"><div class="date-tile"><b>${new Date(r.release_date+'T12:00:00').getDate()}</b><span>${new Date(r.release_date+'T12:00:00').toLocaleDateString('en-US',{month:'short'})}</span></div><div class="upcoming-copy"><b>${esc(r.title)}</b><span>${esc(r.artist)} · ${esc(r.type)}</span><small class="status-pill ${esc(r.status)}">${esc(LBL[r.status]||r.status)}</small></div></div>`).join(''):'<p class="mut">No upcoming release dates yet.</p>'}<button class="g full-link" data-a="page" data-page="calendar">Open release calendar →</button></div></div>`;
}

async function adminView() {
  const showArtists = page === 'artists' || (page === 'list' && tab === 'artists');
  const showReleases = page === 'releases' || (page === 'list' && tab === 'releases');
  const [ps, rs] = await Promise.all([
    showReleases ? Promise.resolve({ data: [], error: null }) : cachedData('admin-profiles', () => sb.from('profiles').select('id,email,artist_name,display_name,avatar_path,bio,instagram,website,roles,status,earnings,created_at').eq('is_admin', false).order('created_at', { ascending: false })),
    showArtists ? Promise.resolve({ data: [], error: null }) : cachedData('admin-releases', () => sb.from('releases').select('*').order('release_date')),
  ]);
  if (ps.error) throw ps.error;
  if (rs.error) throw rs.error;
  const P = ps.data, R = rs.data, now = new Date();
  const pending = P.filter(p=>p.status==='pending');
  const review = R.filter(r=>['submitted','in_review'].includes(r.status));
if (page === 'artists' || (page === 'list' && tab === 'artists')) {
    const u = await urls(P.map(p=>p.avatar_path));
    return `<div class="welcome-row"><div><div class="eyebrow">PEOPLE & COMMUNITY</div><h1>Artists</h1><p class="mut">Manage access and keep track of your roster.</p></div><div class="row"><span class="tag">${P.length} total</span><button class="p s" data-a="toolost-sync">↻ Sync Too Lost</button></div></div>${stats([[P.length,'Total artists'],[pending.length,'Pending approval'],[P.filter(p=>p.status==='approved').length,'Approved'],[P.filter(p=>p.status==='rejected').length,'Rejected']])}${P.length?P.map(p=>`<div class="artist-row glass">${u[p.avatar_path]?`<img class="av" src="${u[p.avatar_path]}" alt="">`:`<div class="av">${esc(initials(p.artist_name))}</div>`}<div class="artist-row-main"><button class="profile-name" data-a="artist-profile" data-id="${p.id}">${esc(p.display_name||p.artist_name)}</button><span>${esc(p.email)}</span><small>${Array.isArray(p.roles)?p.roles.map(x=>esc(x.charAt(0).toUpperCase()+x.slice(1))).join(' · '):'Artist'}</small></div><span class="status-pill ${esc(p.status)}">${esc(p.status)}</span><div class="artist-row-actions"><span class="mut">${usd(p.earnings)}</span><button class="g s" data-a="artist-profile" data-id="${p.id}">View profile</button><button class="g" data-a="earn" data-id="${p.id}" data-v="${p.earnings||0}">Edit earnings</button>${p.status!=='approved'?`<button class="p s" data-a="user" data-id="${p.id}" data-st="approved">Approve</button>`:''}${p.status!=='rejected'?`<button class="g danger" data-a="user" data-id="${p.id}" data-st="rejected">${p.status==='approved'?'Revoke':'Reject'}</button>`:''}</div></div>`).join(''):'<div class="panel glass">No artists yet.</div>'}`;
  if (page === 'releases' || (page === 'list' && tab === 'releases')) {
    const u = await urls(R.flatMap(r => [r.cover_path, ...(r.tracks || []).map(t => t.path)]));
    return `<div class="welcome-row"><div><div class="eyebrow">DISTRIBUTION WORKFLOW</div><h1>Releases</h1><p class="mut">Review submissions and manage delivery status.</p></div><span class="tag">${R.length} releases</span></div>${stats([[R.length,'All releases'],[review.length,'Need review'],[R.filter(r=>r.status==='approved').length,'Approved'],[R.filter(r=>r.status==='delivered').length,'Delivered']])}${R.length?R.map(r=>card(r,u,true)).join(''):'<div class="panel glass">No releases submitted yet.</div>'}`;
  const month = new Date(now.getFullYear(),now.getMonth(),1).toLocaleDateString('en-US',{month:'long',year:'numeric'});
  const recent = [...R].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,5);
  const u = await urls([...pending.slice(0,4).map(p=>p.avatar_path), ...recent.map(r=>r.cover_path)]);
  return `<div class="welcome-row"><div><div class="eyebrow">ADMINISTRATOR WORKSPACE</div><h1>Good ${now.getHours()<12?'morning':now.getHours()<18?'afternoon':'evening'}, ${esc(me.display_name||me.artist_name||'Admin')}.</h1><p class="mut">Here’s what’s happening across Ana Hill Distribution.</p></div><button class="p" data-a="page" data-page="calendar">▦ View calendar</button></div>${stats([[P.length,'Total artists','artists'],[pending.length,'Pending approvals','artists'],[review.length,'Releases to review','releases'],[R.filter(r=>r.status==='delivered').length,'Delivered','releases']])}<div class="dashboard-grid admin-grid"><div class="panel glass"><div class="section-head"><div><div class="eyebrow">ACTION REQUIRED</div><h2>Needs your attention</h2></div><span class="tag">${pending.length+review.length} tasks</span></div>${pending.slice(0,4).map(p=>`<div class="action-item"><div class="action-icon">♙</div><div class="action-copy"><b>${esc(p.artist_name)}</b><span>Artist approval request</span></div><button class="p s" data-a="user" data-id="${p.id}" data-st="approved">Approve</button></div>`).join('')}${review.slice(0,4).map(r=>`<div class="action-item"><div class="action-icon">♫</div><div class="action-copy"><b>${esc(r.title)}</b><span>${esc(r.artist)} · ${esc(LBL[r.status]||r.status)}</span></div><button class="g" data-a="page" data-page="releases">Review</button></div>`).join('')}${!pending.length&&!review.length?'<p class="mut">You’re all caught up.</p>':''}</div><div class="panel glass"><div class="section-head"><div><div class="eyebrow">RELEASE ACTIVITY</div><h2>Recent submissions</h2></div><span class="tag">${month}</span></div>${recent.length?recent.map(r=>`<div class="activity-item"><div class="activity-cover">${u[r.cover_path]?`<img src="${u[r.cover_path]}" alt="">`:'♫'}</div><div class="activity-copy"><b>${esc(r.title)}</b><span>${esc(r.artist)} · ${esc(r.release_date)}</span></div><span class="status-pill ${esc(r.status)}">${esc(LBL[r.status]||r.status)}</span></div>`).join(''):'<p class="mut">No submissions yet.</p>'}<button class="g full-link" data-a="page" data-page="releases">View all releases →</button></div></div>`;
}

async function calendarView() {
  const {data,error}=await cachedData('calendar-releases:' + me.id, () => sb.from('releases').select('id,title,artist,type,release_date,status,cover_path,created_at').order('release_date'));
  if(error) throw error;
  const today=new Date(); const first=new Date(today.getFullYear(),today.getMonth()+calendarOffset,1); const year=first.getFullYear(), month=first.getMonth();
  const start=new Date(year,month,1).getDay(), days=new Date(year,month+1,0).getDate();
  const byDay={}; data.forEach(r=>{if(!r.release_date)return;const d=new Date(r.release_date+'T12:00:00');if(d.getFullYear()===year&&d.getMonth()===month)(byDay[d.getDate()]??=[]).push(r);});
  const cells=Array.from({length:start},()=>'<div class="cal-cell cal-empty"></div>');
  for(let d=1;d<=days;d++){const list=byDay[d]||[];cells.push(`<div class="cal-cell ${year===today.getFullYear()&&month===today.getMonth()&&d===today.getDate()?'today':''}"><span class="cal-day">${d}</span>${list.slice(0,2).map(r=>`<button class="cal-event ${esc(r.status)}" title="${esc(r.title)} · ${esc(r.artist)}" data-a="calrelease" data-id="${r.id}">${esc(r.title)}</button>`).join('')}${list.length>2?`<small>+${list.length-2} more</small>`:''}</div>`);}
  const upcoming=data.filter(r=>r.release_date>=iso(today)).sort((a,b)=>a.release_date.localeCompare(b.release_date)).slice(0,8);
  return `<div class="welcome-row"><div><div class="eyebrow">PLAN YOUR NEXT DROP</div><h1>Release calendar</h1><p class="mut">A clear view of every scheduled release.</p></div>${me.is_admin?'': '<button class="p" data-a="new">＋ New release</button>'}</div><div class="calendar-layout"><div class="panel glass calendar-panel"><div class="calendar-toolbar"><button class="icon-btn" data-a="calmonth" data-delta="-1">‹</button><h2>${first.toLocaleDateString('en-US',{month:'long',year:'numeric'})}</h2><button class="icon-btn" data-a="calmonth" data-delta="1">›</button><button class="g" data-a="calmonth" data-delta="reset">Today</button></div><div class="cal-grid cal-weekdays">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(x=>`<span>${x}</span>`).join('')}</div><div class="cal-grid">${cells.join('')}</div><div class="cal-legend"><span><i class="submitted"></i>Submitted</span><span><i class="in_review"></i>In review</span><span><i class="approved"></i>Approved</span><span><i class="delivered"></i>Delivered</span><span><i class="failed"></i>Failed</span></div></div><aside class="panel glass upcoming-panel"><div class="eyebrow">ON THE HORIZON</div><h2>Upcoming releases</h2>${upcoming.length?upcoming.map(r=>`<div class="upcoming-item"><div class="date-tile"><b>${new Date(r.release_date+'T12:00:00').getDate()}</b><span>${new Date(r.release_date+'T12:00:00').toLocaleDateString('en-US',{month:'short'})}</span></div><div class="upcoming-copy"><b>${esc(r.title)}</b><span>${esc(r.artist)}</span><small class="status-pill ${esc(r.status)}">${esc(LBL[r.status]||r.status)}</small></div></div>`).join(''):'<p class="mut">Nothing scheduled yet.</p>'}</aside></div>`;
}

async function releaseDetailView() {
  const {data:r,error}=await cachedData('release:' + selectedRelease, () => sb.from('releases').select('*').eq('id',selectedRelease).single(), 10_000);
  if(error) throw error;
  const u=await urls([r.cover_path,...(r.tracks||[]).map(t=>t.path)]);
  return `<div class="welcome-row"><div><div class="eyebrow">RELEASE DETAILS</div><h1>${esc(r.title)}</h1><p class="mut">${esc(r.artist)} · ${esc(r.type)} · ${esc(r.release_date)}</p></div><button class="g" data-a="page" data-page="calendar">← Back to calendar</button></div>${card(r,u,!!me.is_admin)}`;
}

function profileView() {
  return `<form id="prof" class="card" style="margin-top:1.5rem"><button type="button" class="g" data-a="back" style="padding-left:0">Back</button><h2>Your profile</h2>
  <label>Display name</label><input name="display" maxlength="60" value="${esc(me.display_name || me.artist_name)}" placeholder="How your name appears to artists">
  <label>Artist roles</label><div class="role-picker"><label><input type="checkbox" name="roles" value="rapper" ${(me.roles||[]).includes('rapper')?'checked':''}> Rapper</label><label><input type="checkbox" name="roles" value="producer" ${(me.roles||[]).includes('producer')?'checked':''}> Producer</label></div>
  <label>Profile picture (GIF, PNG, JPG or WebP · max 5 MB)</label><input id="pho" type="file" accept="image/gif,image/png,image/jpeg,image/webp">
  <label>Profile banner (GIF, PNG, JPG or WebP · max 8 MB)</label><input id="ban" type="file" accept="image/gif,image/png,image/jpeg,image/webp">
  <p class="mut" style="font-size:11px">Animated GIFs stay animated on your artist profile. A wide image works best for the banner.</p>
  <label>Bio (up to 500 characters) <button type="button" class="g" data-a="aibio">Write with AI</button></label><textarea name="bio" rows="4" maxlength="500">${esc(me.bio)}</textarea>
  <label>Instagram handle</label><input name="instagram" maxlength="100" placeholder="@yourname" value="${esc(me.instagram)}">
  <label>Website or link</label><input name="website" maxlength="200" placeholder="yourname.com" value="${esc(me.website)}">
  <div class="err" id="msg"></div><button class="p" type="submit">Save profile</button></form>`;
}

async function saveProfile(f) {
  const fd = new FormData(f); const d = Object.fromEntries(fd); const roles = fd.getAll('roles');
  const btn = f.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const uploadProfileImage = async (file, kind, maxBytes) => {
      if (!file) return null;
      const allowed = ['image/gif','image/png','image/jpeg','image/webp'];
      if (!allowed.includes(file.type)) throw new Error('Use a GIF, PNG, JPG, or WebP image.');
      if (file.size > maxBytes) throw new Error(`${kind === 'avatar' ? 'Profile picture' : 'Banner'} must be ${kind === 'avatar' ? '5' : '8'} MB or smaller.`);
      const path = `${me.id}/${kind}-${Date.now()}-${safe(file.name)}`;
      const { error } = await sb.storage.from('releases').upload(path, file, { contentType: file.type, cacheControl: '3600' });
      if (error) throw error;
      return path;
    };
    const avatar = await uploadProfileImage(photo, 'avatar', 5 * 1024 * 1024);
    const banner = await uploadProfileImage(bannerPhoto, 'banner', 8 * 1024 * 1024);
    const { error } = await sb.rpc('update_my_profile_media', { p_display: d.display.trim(), p_bio: d.bio.trim(), p_instagram: d.instagram.trim(), p_website: d.website.trim(), p_avatar: avatar, p_banner: banner, p_roles: roles });
    if (error) throw error;
    const { data, error: readError } = await sb.from('profiles').select('*').eq('id', me.id).single();
    if (readError) throw readError;
    me = data; photo = null; bannerPhoto = null; invalidateData(); page = 'list'; toast('Profile saved'); render();
  } catch (err) { flash(err.message); btn.disabled = false; btn.textContent = 'Save profile'; }
}


async function artistProfileView() {
  if (!selectedArtist) { page = profileReturnPage || 'social'; return page === 'social' ? socialView() : msgsView(); }
  const { data:profileRows, error } = await sb.rpc('get_artist_profile', { p_artist_id: selectedArtist });
  if (error) throw error;
  const p = profileRows?.[0];
  if (!p) return `<div class="panel glass"><button class="g" data-a="artist-profile-back">← Back</button><h2>Profile unavailable</h2><p class="mut">This artist profile is unavailable or is no longer approved.</p></div>`;
  const u = await urls([p.avatar_path, p.banner_path]);
  const online = !!p.online;
  const roles = (p.roles || []).map(r=>`<span class="tag">${esc(r.charAt(0).toUpperCase()+r.slice(1))}</span>`).join('') || '<span class="tag">Artist</span>';
  const last = online ? 'Online now' : p.last_active ? `Last active ${new Date(p.last_active).toLocaleString()}` : 'Offline';
  const isSelf = p.id === me.id;
  const { data: contactRows } = await sb.rpc('my_contacts');
  const contact = (contactRows || []).find(c=>c.id===p.id);
  return `<div class="welcome-row"><div><div class="eyebrow">AHD ARTIST NETWORK</div><h1>Artist profile</h1><p class="mut">Get to know the artist.</p></div><button class="g" data-a="artist-profile-back">← Back</button></div>
  <section class="artist-public glass">
    <div class="artist-public-banner" ${u[p.banner_path]?`style="background-image:url('${u[p.banner_path]}')"`:''}></div>
    <div class="artist-public-main"><div class="artist-public-avatar">${u[p.avatar_path]?`<img src="${u[p.avatar_path]}" alt="${esc(socialName(p))}">`:`<div class="hero-avatar avatar-fallback">${esc(initials(socialName(p)))}</div>`}</div>
      <div class="artist-public-info"><div class="artist-presence"><span class="presence-dot ${online?'online':''}"></span><span>${last}</span></div><h2>${esc(socialName(p))}</h2><div class="role-tags">${roles}</div><p class="mut hero-bio">${esc(p.bio || 'This artist has not added a bio yet.')}</p><div class="hero-links">${p.instagram?`<a href="https://instagram.com/${encodeURIComponent(p.instagram.replace(/^@/,''))}" target="_blank" rel="noopener">Instagram · @${esc(p.instagram.replace(/^@/,''))}</a>`:''}${p.website?`<a href="${esc(href(p.website))}" target="_blank" rel="noopener">Website</a>`:''}</div>
      <div class="row artist-public-actions">${!isSelf && contact && ['friend','label'].includes(contact.relation)?`<button class="p" data-a="chat" data-id="${p.id}">Message artist</button>`:!isSelf && contact?.relation==='outgoing'?'<span class="tag">Friend request sent</span>':!isSelf && contact?.relation==='incoming'?`<button class="p" data-a="fr" data-id="${p.id}" data-yes="1">Accept friend request</button>`:!isSelf?`<button class="p" data-a="addf" data-id="${p.id}">＋ Add friend</button>`:''}${isSelf?'<button class="p" data-a="profile">Edit my profile</button>':''}</div></div>
    </div>
  </section>`;
}

function newView() {
  return `<form id="rel" class="card" style="margin-top:1.5rem"><button type="button" class="g" data-a="back" style="padding-left:0">Back to releases</button><h2>New release</h2>
  <label>Release type</label><select name="type"><option>Single</option><option>EP</option><option>Album</option></select>
  <label>Release title</label><input name="title" required>
  <label>Primary artist</label><input name="artist" required value="${esc(me.artist_name)}">
  <div class="two"><div><label>Genre</label><select name="genre"><option>Indie</option><option>Electronic</option><option>Hip hop</option><option>R&amp;B</option><option>Rock</option><option>Pop</option><option>Other</option></select></div><div><label>Release date</label><input name="date" type="date" required min="${limits().min}" max="${limits().max}"></div></div>
  <label>Tracks (WAV, FLAC or MP3)</label><input id="aud" type="file" accept="audio/*,.wav,.flac,.mp3,.m4a" multiple><div id="tl"></div>
  <label>Credits (one per line, like “Songwriter: Name”)</label><textarea name="credits" rows="3" required></textarea>
  <label>Cover art (square JPG or PNG)</label><input id="cov" type="file" accept="image/*">
  <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" name="own" style="margin-top:4px">I confirm I own or control the rights to everything in this release.</label>
  <button type="button" class="g" data-a="aicheck">AI check</button><div id="aiout" class="mut" style="white-space:pre-wrap;font-size:14px"></div><div class="err" id="msg"></div><button class="p" type="submit">Submit release</button></form>`;
}

function drawTracks() {
  const el = $('#tl'); if (!el) return;
  el.innerHTML = tracks.map((t, i) => `<div class="card" style="padding:1rem;margin:8px 0"><div class="row"><span class="mut" style="font-size:12px">Track ${i + 1} · ${esc(t.file.name)}</span><button type="button" class="g" data-a="rm" data-i="${i}">Remove</button></div><div class="two" style="gap:8px"><input data-i="${i}" data-f="title" value="${esc(t.title)}" placeholder="Track title"><input data-i="${i}" data-f="isrc" value="${esc(t.isrc)}" placeholder="ISRC (optional)"></div><textarea data-i="${i}" data-f="lyrics" rows="2" style="margin-top:8px" placeholder="Lyrics (optional)">${esc(t.lyrics)}</textarea></div>`).join('');
}

const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function limits() { const t = new Date(), m = new Date(); m.setFullYear(m.getFullYear() + 3); return { min: iso(t), max: iso(m) }; }
const flash = (m) => { const el = $('#msg'); if (el) el.textContent = m; };

async function doAuth(f) {
  const d = Object.fromEntries(new FormData(f));
  if (mode === 'in') {
    const { error } = await sb.auth.signInWithPassword({ email: d.email, password: d.password });
    if (error) return flash(error.message);
  } else {
    if (!d.name.trim()) return flash('Enter your artist name.');
    const { error } = await sb.auth.signUp({ email: d.email, password: d.password, options: { data: { artist_name: d.name.trim() }, emailRedirectTo: location.origin } });
    if (error) return flash(error.message);
    sent = true; render();
  }
}

async function doRelease(f) {
  const d = Object.fromEntries(new FormData(f));
  const lim = limits();
  if (d.date < lim.min || d.date > lim.max) return flash(`Choose a release date between ${lim.min} and ${lim.max}.`);
  if (!tracks.length) return flash('Add at least one audio file.');
  if (d.type === 'Single' && tracks.length > 1) return flash('A single has one track. Remove extras or choose EP or Album.');
  for (const [i, t] of tracks.entries()) {
    if (!t.title.trim()) return flash(`Enter a title for track ${i + 1}.`);
    if (t.isrc.trim() && !/^[A-Z]{2}-?[A-Z0-9]{3}-?\d{2}-?\d{5}$/i.test(t.isrc.trim())) return flash(`Track ${i + 1} has an invalid ISRC. Use a format like US-ABC-26-00001.`);
  }
  if (!cover) return flash('Add cover art.');
  if (!d.own) return flash('Confirm that you own the rights.');
  const btn = f.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Uploading…';
  try {
    const id = crypto.randomUUID(), base = `${me.id}/${id}/`;
    const up = async (file, name) => { const { error } = await sb.storage.from('releases').upload(base + name, file, { contentType: file.type }); if (error) throw error; return base + name; };
    const cover_path = await up(cover, 'cover-' + safe(cover.name));
    const list = [];
    for (const [i, t] of tracks.entries()) list.push({ title: t.title.trim(), isrc: t.isrc.trim().toUpperCase(), lyrics: t.lyrics.trim(), path: await up(t.file, `${i + 1}-${safe(t.file.name)}`) });
    const { error } = await sb.from('releases').insert({ id, owner: me.id, title: d.title.trim(), artist: d.artist.trim(), type: d.type, genre: d.genre, release_date: d.date, credits: d.credits.split('\n').map((s) => s.trim()).filter(Boolean), tracks: list, cover_path });
    if (error) throw error;
    tracks = []; cover = null; invalidateData(); page = 'list'; toast('Release submitted'); render();
  } catch (err) { flash(err.message); btn.disabled = false; btn.textContent = 'Submit release'; }
}

app.addEventListener('submit', async (e) => { e.preventDefault(); if (e.target.id === 'auth') await doAuth(e.target); if (e.target.id === 'rel') await doRelease(e.target); if (e.target.id === 'prof') await saveProfile(e.target); if (e.target.id === 'dm') await sendDm(e.target); if (e.target.id === 'partymsg') await sendPartyMessage(e.target); });
app.addEventListener('input', (e) => { if (e.target.id === 'fs') { clearTimeout(ft); ft = setTimeout(findArtists, 300, e.target.value); } if (e.target.id === 'people-search') { clearTimeout(peopleSearchTimer); peopleSearchTimer=setTimeout(findPeople,250,e.target.value); }
  const i = e.target.dataset.i; if (i !== undefined) tracks[i][e.target.dataset.f] = e.target.value; });
app.addEventListener('change', (e) => {
  if (e.target.id === 'aud') { for (const file of e.target.files) { if (file.type.startsWith('audio/') || /\.(wav|flac|mp3|m4a)$/i.test(file.name)) tracks.push({ file, title: file.name.replace(/\.[^.]+$/, '').replace(/^\d+[-_. ]+/, '').replace(/[-_]/g, ' '), isrc: '', lyrics: '' }); } e.target.value = ''; drawTracks(); }
  if (e.target.id === 'cov') cover = e.target.files[0] || null;
  if (e.target.id === 'pho') photo = e.target.files[0] || null;
  if (e.target.id === 'ban') bannerPhoto = e.target.files[0] || null;
});
app.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const { a, id, st, m, t, i, back, q } = b.dataset;
  if (a === 'out') { await stopPartyVoice(); if (partyRealtime) { sb.removeChannel(partyRealtime); partyRealtime=null; } if (ch) { sb.removeChannel(ch); ch = null; } chat = null; unread = 0; au.pause(); np.hidden = true; document.body.classList.remove('np-on'); await sb.auth.signOut(); sent = false; mode = 'in'; }
  else if (a === 'play') play(q, +i);
  else if (a === 'flex-reroll') { rerollFlex(); render(); }
  else if (a === 'profile') { photo = null; bannerPhoto = null; page = 'profile'; render(); }
  else if (a === 'artist-profile') { selectedArtist = id; profileReturnPage = page; page = 'artist-profile'; render(); }
  else if (a === 'artist-profile-back') { page = profileReturnPage || 'social'; selectedArtist = null; render(); }
  else if (a === 'page') { page = b.dataset.page === 'home' ? 'overview' : b.dataset.page; if (page === 'list') tab = 'artists'; render(); }
  else if (a === 'tabpage') { page = 'list'; tab = t; render(); }
  else if (a === 'calmonth') { calendarOffset = b.dataset.delta === 'reset' ? 0 : calendarOffset + Number(b.dataset.delta); render(); }
  else if (a === 'calrelease') { selectedRelease = id; page = 'release'; render(); }
  else if (a === 'settings') { set.hidden = !set.hidden; drawSet(); }
  else if (a === 'wx') { if (!S.wx) askWx(); }
  else if (a === 'msgs') { chat = null; page = 'msgs'; render(); }
  else if (a === 'social') { page = 'social'; render(); }
  else if (a === 'party-open') { activeParty = id; page = 'party'; render(); }
  else if (a === 'party-create') await createParty()
  else if (a === 'party-join') await joinParty(id)
  else if (a === 'party-leave') await leaveParty()
  else if (a === 'party-voice') await togglePartyVoice()
  else if (a === 'party-share') await sharePartyTrack()
  else if (a === 'party-code') await joinPartyByCode()
  else if (a === 'party-copy-code') { try { await navigator.clipboard.writeText(b.dataset.code); toast('Invite code copied'); } catch { toast('Copy this invite code: '+b.dataset.code); } }
  else if (a === 'party-play') await playPartyTrack(id, i)
  else if (a === 'feed-like') await toggleFeedLike(id)
  else if (a === 'chat') { chat = id; page = 'msgs'; render(); }
  else if (a === 'chatx') { chat = null; render(); }
  else if (a === 'fr') { await sb.rpc('respond_friend', { p_from: id, p_accept: !!b.dataset.yes }); render(); }
  else if (a === 'addf') { const { error } = await sb.rpc('request_friend', { p_to: id }); if (error) return toast(error.message); b.disabled = true; b.textContent = 'Sent'; toast('Friend request sent'); }
  else if (a === 'dl') dlFiles(id);
  else if (a === 'dlmeta') dlMeta(id);
    else if (a === 'toolost-sync') {
  if (!confirm('Sync approved AHD artists with your Too Lost label roster?')) return;

  b.disabled = true;
  b.textContent = 'Syncing...';

  try {
    const { data, error } = await sb.functions.invoke('toolost-artist-sync', {
      body: {}
    });

    if (error) throw error;
    if (!data?.success) throw new Error(data?.error || 'Artist sync failed.');

    const s = data.summary;

    const report = [
      'TOO LOST ARTIST SYNC',
      '',
      `Approved AHD artists: ${s.approvedAhdArtists}`,
      `Too Lost artists: ${s.tooLostArtists}`,
      `New matches: ${s.newlyMatched}`,
      `Already linked: ${s.alreadyLinked}`,
      `Unmatched: ${s.unmatched}`,
      `Ambiguous: ${s.ambiguous}`,
      '',
      'UNMATCHED ARTISTS:',
      ...(data.unmatched || []).map(x => `• ${x.artistName || 'Unnamed artist'}`),
      '',
      'AMBIGUOUS MATCHES:',
      ...(data.ambiguous || []).map(x => `• ${x.artistName || 'Unnamed artist'} — ${x.reason || 'Multiple possible matches'}`)
    ];

    alert(report.join('\n'));
    invalidateData();
    render();

  } catch (err) {
    console.error('Too Lost sync:', err);
    toast(err.message || 'Too Lost sync failed.');
    b.disabled = false;
    b.textContent = '↻ Sync Too Lost';
  }
}
  else if (a === 'earn') { const v = prompt('Earnings for this artist (USD)', b.dataset.v); if (v === null) return; const n = parseFloat(v.replace(/[$,\s]/g, '')); if (!isFinite(n) || n < 0) return toast('Enter a number like 1250.50'); const { error } = await sb.from('profiles').update({ earnings: n }).eq('id', id); if (error) return toast(error.message); toast('Earnings updated'); invalidateData(); render(); }
  else if (a === 'aibio') { const f = $('#prof'), d = Object.fromEntries(new FormData(f)); b.disabled = true; try { f.elements.bio.value = await ai('bio', { name: me.artist_name, notes: d.bio, instagram: d.instagram }); } catch (err) { flash(err.message); } b.disabled = false; }
  else if (a === 'aicheck') { const f = $('#rel'), d = Object.fromEntries(new FormData(f)), out = $('#aiout'); b.disabled = true; out.textContent = 'Checking…'; try { out.textContent = await ai('check', { release: { title: d.title, artist: d.artist, type: d.type, genre: d.genre, date: d.date, credits: d.credits, tracks: tracks.map((t) => ({ title: t.title, isrc: t.isrc, hasLyrics: !!t.lyrics.trim() })) } }); } catch (err) { out.textContent = err.message; } b.disabled = false; }
  else if (a === 'mode') { mode = m; sent = false; render(); }
  else if (a === 'check') { const { data: { session } } = await sb.auth.getSession(); load(session); }
  else if (a === 'new') { tracks = []; cover = null; page = 'new'; render(); }
  else if (a === 'back') { page = 'list'; render(); }
  else if (a === 'rm') { tracks.splice(+i, 1); drawTracks(); }
  else if (a === 'tab') { tab = t; page = 'list'; render(); }
  else if (a === 'user') { await sb.from('profiles').update({ status: st }).eq('id', id); invalidateData(); render(); }
  else if (a === 'rel') { if (back && !confirm(`Move this release back to “${LBL[st]}”?`)) return; await sb.from('releases').update({ status: st, failure_note: null }).eq('id', id); invalidateData(); render(); }
  else if (a === 'fail') { const why = prompt('What went wrong? The artist will see this note.'); if (why === null) return; await sb.from('releases').update({ status: 'failed', failure_note: why.trim() || null }).eq('id', id); invalidateData(); render(); }
  else if (a === 'del' && confirm('Delete this release?')) { await sb.from('releases').delete().eq('id', id); invalidateData(); render(); }
});

// ===== AHD-0.0.15 features =====
const lsGet = () => { try { return JSON.parse(localStorage.getItem('ahd') || '{}'); } catch { return {}; } };
const S = Object.assign({ accent: 'blue', mode: 'auto', music: true, vol: 0.35, units: 'F', wx: null, performance: true }, lsGet());
const keep = () => { try { localStorage.setItem('ahd', JSON.stringify(S)); } catch { } };
// One-time upgrade default: enable ambient music on existing installs, then respect the user's future toggle.
try { if (!localStorage.getItem('ahd-v021-music-default')) { S.music = true; localStorage.setItem('ahd-v021-music-default','1'); keep(); } } catch { S.music = true; }
function theme() { document.documentElement.dataset.accent = S.accent; document.documentElement.dataset.mode = S.mode; document.documentElement.classList.toggle('performance-mode', !!S.performance); }
theme();

function toast(m) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = m; document.body.appendChild(d); setTimeout(() => d.remove(), 2700); }

// Date and weather (Open-Meteo, no key needed)
let wx = '';
const WC = (c) => (c === 0 ? 'Clear' : c < 4 ? 'Cloudy' : c < 50 ? 'Fog' : c < 60 ? 'Drizzle' : c < 70 ? 'Rain' : c < 80 ? 'Snow' : c < 90 ? 'Showers' : 'Storms');
function wxText() { return new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + (wx || 'Add weather'); }
async function loadWx() {
  if (!S.wx || document.hidden) return;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${S.wx.lat}&longitude=${S.wx.lon}&current=temperature_2m,weather_code&temperature_unit=${S.units === 'F' ? 'fahrenheit' : 'celsius'}`);
    const j = await r.json();
    wx = `${Math.round(j.current.temperature_2m)}°${S.units} ${WC(j.current.weather_code)}`;
    const el = $('#wx'); if (el) el.textContent = wxText();
  } catch { }
}
function askWx() {
  if (!navigator.geolocation) return toast('This browser can’t share location.');
  navigator.geolocation.getCurrentPosition((p) => { S.wx = { lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2) }; keep(); loadWx(); }, () => toast('Location is blocked. Allow it in your browser to see weather.'));
}
setInterval(loadWx, 900000); document.addEventListener('visibilitychange', () => { if (!document.hidden) loadWx(); }); loadWx();

// Background music: soft generated ambient pads and water drops (no audio file needed)
const CH = [[220, 261.63, 329.63, 392], [174.61, 220, 261.63, 329.63], [196, 246.94, 293.66, 392], [164.81, 207.65, 246.94, 329.63]];
let ac, bus, bgTimer = null, bgOn = false, ducked = false, ci = 0;
function bgInit() {
  ac = new (window.AudioContext || window.webkitAudioContext)();
  bus = ac.createGain(); bus.gain.value = 0;
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
  const dl = ac.createDelay(1); dl.delayTime.value = 0.45; const fb = ac.createGain(); fb.gain.value = 0.4;
  dl.connect(fb); fb.connect(dl); bus.connect(lp); lp.connect(ac.destination); lp.connect(dl); dl.connect(ac.destination);
}
function pad(freqs, t0, dur) {
  freqs.forEach((f, k) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = f; o.detune.value = k % 2 ? 6 : -6; g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.12, t0 + dur * 0.45); g.gain.linearRampToValueAtTime(0, t0 + dur); o.connect(g); g.connect(bus); o.start(t0); o.stop(t0 + dur + 0.1); });
}
function drop(t0) {
  const P = [523.25, 587.33, 659.25, 783.99, 880], o = ac.createOscillator(), g = ac.createGain();
  o.type = 'sine'; o.frequency.value = P[Math.floor(Math.random() * P.length)];
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.1, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.4);
  o.connect(g); g.connect(bus); o.start(t0); o.stop(t0 + 1.5);
}
function bgTick() {
  const t = ac.currentTime; pad(CH[ci++ % CH.length], t, 10);
  for (let k = 0; k < 3; k++) if (Math.random() < 0.6) drop(t + 1 + Math.random() * 7);
  bgTimer = setTimeout(bgTick, 8000);
}
function bgFade() { if (!ac) return; const v = bgOn && !ducked ? S.vol : 0; bus.gain.cancelScheduledValues(ac.currentTime); bus.gain.linearRampToValueAtTime(v, ac.currentTime + 1.2); }
function bgSet(on) {
  bgOn = on;
  if (on) {
    try { if (!ac) bgInit(); const resumed=ac.resume(); Promise.resolve(resumed).then(()=>{if(bgOn){bgFade();if(!bgTimer)bgTick();}}).catch(()=>{}); bgFade(); if (!bgTimer) bgTick(); }
    catch (err) { console.warn('Background audio is unavailable in this browser',err); }
  } else { bgFade(); setTimeout(() => { if (!bgOn) { clearTimeout(bgTimer); bgTimer = null; } }, 1500); }
}
const resumeDefaultMusic = () => { if (S.music && (!bgOn || (ac && ac.state !== 'running'))) bgSet(true); };
document.addEventListener('pointerdown', resumeDefaultMusic);
document.addEventListener('keydown', resumeDefaultMusic);
document.addEventListener('touchstart', resumeDefaultMusic,{passive:true});
if (S.music) bgSet(true);

// Settings panel: colors, appearance, music, weather
const set = $('#set');
const ACC = { blue: '#0071e3', violet: '#7c5cff', teal: '#0aa5a5', pink: '#e0489b', orange: '#f08a1c', green: '#22a55b' };
let flexState = { enabled: false, amount: 0 };
const flexKey = (id) => `ahd-flex-${id}`;
function readFlexState(id) {
  try { const saved = JSON.parse(localStorage.getItem(flexKey(id)) || '{}'); return { enabled: !!saved.enabled, amount: Number.isFinite(+saved.amount) && +saved.amount >= 1000 && +saved.amount <= 9999 ? Math.round(+saved.amount) : 0 }; }
  catch { return { enabled: false, amount: 0 }; }
}
function saveFlexState() { if (!me?.id || me.is_admin) return; try { localStorage.setItem(flexKey(me.id), JSON.stringify(flexState)); } catch { } }
function rerollFlex() { flexState.amount = Math.floor(1000 + Math.random() * 9000); saveFlexState(); }
function drawSet() {
  set.innerHTML = `<b>Settings</b>
  <label>Accent color</label><div class="sws">${Object.entries(ACC).map(([k, c]) => `<button class="sw ${S.accent === k ? 'on' : ''}" style="background:${c}" data-s="accent" data-v="${k}" aria-label="${k}"></button>`).join('')}</div>
  <label>Appearance</label><div class="tabs glass">${['auto', 'light', 'dark'].map((m) => `<button class="${S.mode === m ? 'on' : ''}" data-s="mode" data-v="${m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div>
  <label>Performance</label><div class="row"><span class="mut">Performance Mode · smoother effects</span><button class="g s" data-s="performance">${S.performance ? 'On' : 'Off'}</button></div>
  ${me && !me.is_admin ? `<label>Flex mode</label><div class="flex-settings"><div class="mut">Simulated earnings between $1,000 and $9,999. Your real balance never changes.</div><div class="row"><button class="g s" data-s="flex-toggle">${flexState.enabled ? 'Turn off' : 'Turn on'}</button><button class="g s" data-s="flex-reroll" ${flexState.enabled ? '' : 'disabled'}>↻ Reroll</button></div><small class="mut">${flexState.enabled ? `Current display: ${usd(flexState.amount)} · Actual: ${usd(me.earnings || 0)}` : 'Currently showing your actual earnings.'}</small></div>` : ''}
  ${me && !me.is_admin ? `<label>Social presence</label><div class="row"><span class="mut">Appear offline to other artists</span><button class="g s" data-s="offline">${me.appear_offline?'On':'Off'}</button></div>` : ''}
  <label>Background music · on by default</label><div class="row" style="flex-wrap:nowrap"><button class="p s" data-s="music">${S.music ? 'Turn off' : 'Turn on'}</button><input type="range" min="0" max="100" value="${Math.round(S.vol * 100)}" data-s="vol" aria-label="Music volume"></div>
  <label>Weather</label><div class="row" style="justify-content:flex-start"><button class="g" data-s="units" data-v="${S.units === 'F' ? 'C' : 'F'}">Use °${S.units === 'F' ? 'C' : 'F'}</button><button class="g" data-s="loc">Update location</button></div>
  <div class="mut" style="font-size:11px;margin-top:10px">AHD-0.0.21 · Community + Dashboard</div>`;
}
set.addEventListener('click', (e) => {
  const b = e.target.closest('[data-s]'); if (!b) return;
  const k = b.dataset.s, v = b.dataset.v;
  if (k === 'accent' || k === 'mode' || k === 'units') { S[k] = v; keep(); theme(); if (k === 'units') loadWx(); }
  if (k === 'music') { S.music = !S.music; keep(); bgSet(S.music); }
  if (k === 'performance') { S.performance = !S.performance; keep(); theme(); }
  if (k === 'offline') { const next=!me.appear_offline; sb.rpc('set_appear_offline',{p_off:next}).then(({error})=>{if(error)return toast(error.message);me.appear_offline=next;drawSet();toast(next?'You appear offline':'You appear online');}); }
  if (k === 'flex-toggle') { flexState.enabled = !flexState.enabled; if (flexState.enabled && !flexState.amount) rerollFlex(); saveFlexState(); render(); }
  if (k === 'flex-reroll') { rerollFlex(); if (page === 'list') render(); }
  if (k === 'loc') askWx();
  if (k !== 'vol') drawSet();
});
set.addEventListener('input', (e) => { if (e.target.dataset.s === 'vol') { S.vol = e.target.value / 100; keep(); bgFade(); } });
document.addEventListener('click', (e) => { if (!set.hidden && !e.target.closest('#set,[data-a=settings]')) set.hidden = true; });

// Admin downloads
const cell = (v) => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
function dlMeta(id) {
  const r = RL[id];
  const rows = [['Release', 'Artist', 'Type', 'Genre', 'Release date', 'Status', 'Credits', 'Track', 'Title', 'ISRC', 'Lyrics'], ...(r.tracks || []).map((t, i) => [r.title, r.artist, r.type, r.genre, r.release_date, LBL[r.status], (r.credits || []).join('; '), i + 1, t.title, t.isrc, t.lyrics])];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((x) => x.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = safe(r.title) + '-info.csv'; a.click(); URL.revokeObjectURL(a.href);
}
async function dlFiles(id) {
  const r = RL[id];
  const files = [[r.cover_path, 'cover'], ...(r.tracks || []).map((t, i) => [t.path, `${i + 1}-${t.title}`])].filter((f) => f[0]);
  toast('Starting downloads. Allow multiple downloads if your browser asks.');
  for (const [p, n] of files) {
    const { data } = await sb.storage.from('releases').createSignedUrl(p, 120, { download: `${safe(r.artist)}-${safe(n)}.${p.split('.').pop()}` });
    if (data) { const a = document.createElement('a'); a.href = data.signedUrl; document.body.appendChild(a); a.click(); a.remove(); }
    await new Promise((res) => setTimeout(res, 800));
  }
}

// AI assist (runs through a secure server function)
async function ai(task, fields) {
  const { data, error } = await sb.functions.invoke('assist', { body: { task, ...fields } });
  if (error) { let m = 'AI assist is unavailable right now.'; try { m = (await error.context.json()).error || m; } catch { } throw new Error(m); }
  return data.text;
}

// Friends and direct messages
let chat = null, thread = [], contacts = [], unread = 0, ch = null, ft;
const cname = (c) => (c.is_admin ? 'Ana Hill Distribution' : c.artist_name);
const bubbles = () => thread.map((m) => `<div class="bub ${m.sender === me.id ? 'me' : 'them'}">${esc(m.body)}</div>`).join('') || '<p class="mut c">Say hello.</p>';
function drawThread() { const el = $('#th'); if (el) { el.innerHTML = bubbles(); el.scrollTop = el.scrollHeight; } }
async function refreshUnread() {
  if (!me) return;
  const { count } = await sb.from('messages').select('id', { count: 'exact', head: true }).eq('recipient', me.id).is('read_at', null);
  unread = count || 0; const el = $('#mb'); if (el) el.textContent = 'Messages' + (unread ? ` (${unread})` : '');
}
function listen() {
  if (ch || !me) return;
  ch = sb.channel('dm').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, ({ new: m }) => {
    if (m.recipient !== me?.id) return;
    if (page === 'msgs' && chat === m.sender) { thread.push(m); drawThread(); sb.rpc('mark_read', { p_from: chat }); }
    else { unread++; const el = $('#mb'); if (el) el.textContent = `Messages (${unread})`; toast('New message'); }
  }).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'social_feed' }, () => { if (page === 'social') render(); }).subscribe();
}
async function msgsView() {
  const { data, error } = await sb.rpc('my_contacts'); if (error) throw error;
  contacts = data || [];
  const u = await urls(contacts.map((c) => c.avatar_path));
  const av = (c) => (u[c.avatar_path] ? `<img class="av sm" alt="" src="${u[c.avatar_path]}">` : `<div class="av sm">${esc(initials(cname(c)))}</div>`);
  if (chat) {
    const c = contacts.find((x) => x.id === chat);
    if (!c) { chat = null; return msgsView(); }
    const r = await sb.from('messages').select('*').or(`and(sender.eq.${me.id},recipient.eq.${chat}),and(sender.eq.${chat},recipient.eq.${me.id})`).order('created_at').limit(200);
    if (r.error) throw r.error;
    thread = r.data; await sb.rpc('mark_read', { p_from: chat }); refreshUnread();
    return `<div class="card" style="margin-top:1.5rem"><div class="row" style="justify-content:flex-start"><button class="g" data-a="chatx">‹ Back</button>${av(c)}<button class="profile-name" data-a="artist-profile" data-id="${c.id}">${esc(cname(c))}</button></div><div id="th" class="th"></div><form id="dm" class="row" style="flex-wrap:nowrap"><input name="body" placeholder="Message" maxlength="2000" autocomplete="off" required><button class="p s" type="submit">Send</button></form></div>`;
  }
  const inc = contacts.filter((c) => c.relation === 'incoming'), fr = contacts.filter((c) => c.relation === 'friend' || c.relation === 'label'), out = contacts.filter((c) => c.relation === 'outgoing');
  return `<div class="row" style="margin:1.5rem 0 1rem"><h2>Messages</h2><button class="g" data-a="back">Back</button></div>
  ${inc.length ? `<div class="card"><b>Friend requests</b>${inc.map((c) => `<div class="row" style="margin-top:8px"><span class="row" style="flex-wrap:nowrap"><button class="profile-open" data-a="artist-profile" data-id="${c.id}">${av(c)}</button><button class="profile-name" data-a="artist-profile" data-id="${c.id}">${esc(cname(c))}</button></span><span><button class="p s" data-a="fr" data-id="${c.id}" data-yes="1">Accept</button><button class="g" data-a="fr" data-id="${c.id}">Decline</button></span></div>`).join('')}</div>` : ''}
  <div class="card"><b>${me.is_admin ? 'Artists' : 'Chats'}</b>${fr.length ? fr.map((c) => `<div class="row cr" data-a="chat" data-id="${c.id}" style="margin-top:8px"><span class="row" style="flex-wrap:nowrap"><button class="profile-open" data-a="artist-profile" data-id="${c.id}">${av(c)}</button><button class="profile-name" data-a="artist-profile" data-id="${c.id}">${esc(cname(c))}</button></span><span class="mut" style="font-size:12px">${c.relation === 'label' ? 'Label' : ''}</span></div>`).join('') : '<p class="mut">No chats yet.</p>'}</div>
  ${me.is_admin ? '' : `<div class="card"><b>Find artists</b><input id="fs" placeholder="Search by artist name" autocomplete="off" style="margin-top:8px"><div id="fr"></div>${out.length ? `<div class="mut" style="font-size:13px;margin-top:8px">Waiting for: ${out.map((c) => esc(cname(c))).join(', ')}</div>` : ''}</div>`}`;
}
async function findArtists(q) {
  const el = $('#fr'); if (!el) return;
  if (q.trim().length < 2) { el.innerHTML = ''; return; }
  const { data } = await sb.rpc('find_artists', { q: q.trim() });
  const have = new Set(contacts.map((c) => c.id));
  el.innerHTML = (data || []).filter((c) => !have.has(c.id)).map((c) => `<div class="row" style="margin-top:8px"><button class="profile-name" data-a="artist-profile" data-id="${c.id}">${esc(c.display_name||c.artist_name)}</button><button class="g s" data-a="artist-profile" data-id="${c.id}">View profile</button><button class="p s" data-a="addf" data-id="${c.id}">Add friend</button></div>`).join('') || '<p class="mut" style="font-size:13px">No artists found.</p>';
}
async function sendDm(f) {
  const body = f.elements.body.value.trim(); if (!body) return;
  f.elements.body.value = '';
  const { data, error } = await sb.from('messages').insert({ sender: me.id, recipient: chat, body }).select().single();
  if (error) return toast(error.message);
  thread.push(data); drawThread();
}

// ===== AHD-0.0.21 Artist directory =====
let peopleRows = [], peopleContacts = [], peopleSearchTimer = null;
function peopleCards(rows) {
  const rel = new Map(peopleContacts.map(c=>[c.id,c]));
  return rows.map(p=>{
    const c=rel.get(p.id), online=!!p.online;
    const status=online?'Online now':p.last_active?`Last active ${new Date(p.last_active).toLocaleString()}`:'Offline';
    const relation=c?.relation;
    const action=relation==='friend'||relation==='label' ? '<span class="tag">Connected</span>' : relation==='outgoing' ? '<span class="tag">Request sent</span>' : relation==='incoming' ? `<button class="p s" data-a="fr" data-id="${p.id}" data-yes="1">Accept request</button>` : `<button class="p s" data-a="addf" data-id="${p.id}">＋ Add friend</button>`;
    return `<article class="people-card glass"><button class="people-card-open" data-a="artist-profile" data-id="${p.id}" aria-label="Open ${esc(socialName(p))}'s profile">${p.avatar_url?`<img src="${p.avatar_url}" alt="">`:`<span>${esc(initials(socialName(p)))}</span>`}</button><div class="people-card-info"><button class="profile-name" data-a="artist-profile" data-id="${p.id}">${esc(socialName(p))}</button><div class="people-presence"><i class="presence-dot ${online?'online':''}"></i>${esc(status)}</div><div class="people-roles">${(p.roles||[]).map(r=>`<span class="tag">${esc(r)}</span>`).join('')||'<span class="tag">Artist</span>'}</div></div><div class="people-card-action">${action}<button class="g s" data-a="artist-profile" data-id="${p.id}">View profile</button></div></article>`;
  }).join('') || '<div class="panel glass"><b>No artists found</b><p class="mut">Try another name or check back later.</p></div>';
}
async function peopleView() {
  const [directory, contacts] = await Promise.all([
    sb.rpc('get_artist_directory',{p_search:''}),
    sb.rpc('my_contacts')
  ]);
  if(directory.error) throw directory.error;
  if(contacts.error) throw contacts.error;
  peopleContacts=contacts.data||[];
  const paths=(directory.data||[]).map(p=>p.avatar_path);
  const u=await urls(paths);
  peopleRows=(directory.data||[]).map(p=>({...p,avatar_url:u[p.avatar_path]||null}));
  return `<div class="welcome-row"><div><div class="eyebrow">ANA HILL COMMUNITY</div><h1>People</h1><p class="mut">Discover artists, check who's online, and grow your network.</p></div><span class="tag">${peopleRows.length} artists</span></div><div class="people-toolbar glass"><div><b>Artist directory</b><span class="mut">Find artists on Ana Hill Distribution</span></div><input id="people-search" type="search" placeholder="Search artists by name…" autocomplete="off"></div><div id="people-results" class="people-grid">${peopleCards(peopleRows)}</div>`;
}
async function findPeople(q) {
  const target=$('#people-results'); if(!target) return;
  const {data,error}=await sb.rpc('get_artist_directory',{p_search:(q||'').trim()});
  if(error){target.innerHTML=`<p class="err">${esc(error.message)}</p>`;return;}
  const u=await urls((data||[]).map(p=>p.avatar_path));
  const rows=(data||[]).map(p=>({...p,avatar_url:u[p.avatar_path]||null}));
  target.innerHTML=peopleCards(rows);
}

// ===== AHD-0.0.19 Social Hub =====
let activeParty = null, partyRows = [], partyMembers = [], partyMessages = [], partyRealtime = null;
let voiceStream = null, voicePeers = new Map(), voiceAudio = new Map(), voiceSignals = null, voiceOn = false;
const socialName = (p) => p?.display_name || p?.artist_name || 'Artist';
function avatarMarkup(p, cls='social-avatar') { return p?.avatar_url ? `<img class="${cls}" src="${p.avatar_url}" alt="">` : `<div class="${cls}">${esc(initials(socialName(p)))}</div>`; }
async function socialView() {
  const [cr, fr, pr] = await Promise.all([
    sb.rpc('my_contacts'),
    sb.from('social_feed').select('*').order('created_at',{ascending:false}).limit(30),
    sb.from('parties').select('id,name,visibility,host_id,created_at').eq('status','active').order('created_at',{ascending:false}).limit(20)
  ]);
  if (cr.error) throw cr.error;
  if (fr.error) throw new Error('Social feed is not ready. Run the AHD-0.0.19 SQL migration first.');
  if (pr.error) throw new Error('Artist parties are not ready. Run the AHD-0.0.19 SQL migration first.');
  const people=cr.data||[], friends=people.filter(x=>['friend','label'].includes(x.relation));
  partyRows=pr.data||[];
  const likesRes=fr.data?.length ? await sb.from('social_feed_likes').select('feed_id,user_id').in('feed_id',fr.data.map(x=>x.id)) : {data:[],error:null};
  if(likesRes.error) throw likesRes.error;
  const liked=new Set((likesRes.data||[]).filter(x=>x.user_id===me.id).map(x=>x.feed_id));
  const counts={}; (likesRes.data||[]).forEach(x=>counts[x.feed_id]=(counts[x.feed_id]||0)+1);
  const feed=(fr.data||[]).map(x=>`<article class="social-feed-item"><div class="feed-icon">♫</div><div class="feed-body"><div class="feed-title"><b>${x.actor_id?`<button class="profile-name" data-a="artist-profile" data-id="${x.actor_id}">${esc(x.actor_name||'An AHD artist')}</button>`:esc(x.actor_name||'An AHD artist')}</b> ${esc(x.action_text||'shared music')}</div><div class="feed-release"><b>${esc(x.release_title||'New release')}</b><span>${esc(x.release_artist||'')} · ${esc(x.release_type||'')}</span></div><div class="feed-meta">${new Date(x.created_at).toLocaleString()}</div><button class="g s" data-a="feed-like" data-id="${x.id}">${liked.has(x.id)?'♥ Liked':'♡ Like'} · ${counts[x.id]||0}</button></div></article>`).join('');
  const friendUrls=await urls(friends.map(f=>f.avatar_path));
  const friendRows=friends.map(f=>`<div class="social-friend"><button class="profile-open" data-a="artist-profile" data-id="${f.id}" aria-label="View ${esc(socialName(f))}'s profile">${f.avatar_path&&friendUrls[f.avatar_path]?`<img class="social-avatar" src="${friendUrls[f.avatar_path]}" alt="">`:avatarMarkup(f)}</button><div class="social-friend-info"><button class="profile-name" data-a="artist-profile" data-id="${f.id}">${esc(socialName(f))}</button><span>${f.online?'Online':'Offline'} · ${f.relation==='label'?'AHD label':'Friend'}</span></div><span class="presence-dot ${f.online?'online':''}" title="${f.online?'Online':'Offline'}"></span><button class="g s" data-a="chat" data-id="${f.id}">Message</button></div>`).join('');
  const partyCards=partyRows.map(p=>`<div class="party-card"><div class="party-art">◉</div><div class="party-info"><b>${esc(p.name)}</b><span>${p.visibility==='private'?'Private party':'Public party'} · Hosted by ${p.host_id===me.id?'you':'an artist'}</span></div><button class="p s" data-a="party-join" data-id="${p.id}">Join</button></div>`).join('');
  return `<div class="welcome-row"><div><div class="eyebrow">AHD NETWORK</div><h1>Social</h1><p class="mut">Your artists. Your music. Your people.</p></div><div class="row">${activeParty?`<button class="g" data-a="party-open" data-id="${activeParty}">Return to active party</button>`:''}<button class="g" data-a="party-code">Join with invite code</button><button class="p" data-a="party-create">＋ Start a party</button></div></div>
  <div class="social-grid"><section class="social-main"><div class="panel glass"><div class="section-head"><div><div class="eyebrow">WHAT'S HAPPENING</div><h2>Music activity</h2></div><span class="tag">Latest 30</span></div>${feed||'<p class="mut">No music activity yet. New releases will appear here.</p>'}</div><div class="panel glass"><div class="section-head"><div><div class="eyebrow">HANG OUT</div><h2>Artist parties</h2></div><span class="tag">Live rooms</span></div>${partyCards||'<p class="mut">No active parties. Start the first one.</p>'}</div></section>
  <aside class="social-side"><div class="panel glass"><div class="section-head"><div><div class="eyebrow">YOUR NETWORK</div><h2>Friends</h2></div><span class="tag">${friends.length}</span></div>${friendRows||'<p class="mut">Add artists from Messages to build your friends list.</p>'}<button class="g full-link" data-a="msgs">Find artists & manage requests →</button></div><div class="panel glass"><div class="eyebrow">PLAYER PROFILE</div><h2>${esc(me.display_name||me.artist_name||'Artist')}</h2><p class="mut">${Array.isArray(me.roles)?me.roles.map(esc).join(' · '):'AHD artist'}</p><button class="g" data-a="profile">Edit profile</button></div></aside></div>`;
}
async function createParty(){
  const name=prompt('Name your artist party','Studio Session'); if(name===null)return; if(!name.trim())return toast('Give your party a name.');
  const visibility=confirm('Make this party private?\nOK = Private · Cancel = Public')?'private':'public';
  const {data,error}=await sb.rpc('create_artist_party',{p_name:name.trim().slice(0,60),p_visibility:visibility});
  if(error)return toast(error.message); activeParty=data; page='party'; await render();
}
async function joinParty(id){const {error}=await sb.rpc('join_artist_party',{p_party:id});if(error)return toast(error.message);activeParty=id;page='party';render();}
async function joinPartyByCode(){const code=prompt('Enter the private party invite code');if(code===null||!code.trim())return;const {data,error}=await sb.rpc('join_artist_party_by_code',{p_code:code.trim()});if(error)return toast(error.message);activeParty=data;page='party';render();}
async function leaveParty(){if(!activeParty)return;for(const peerId of voicePeers.keys())await sendPartySignal(peerId,{type:'bye'});await stopPartyVoice();await sb.rpc('leave_artist_party',{p_party:activeParty});if(partyRealtime){sb.removeChannel(partyRealtime);partyRealtime=null;}activeParty=null;page='social';render();}
async function partyView(){
  if(!activeParty){page='social';return socialView();}
  const [pr,mr,ms]=await Promise.all([
    sb.from('parties').select('*').eq('id',activeParty).single(),
    sb.from('party_members').select('user_id,display_name,joined_at').eq('party_id',activeParty).is('left_at',null),
    sb.from('party_messages').select('*').eq('party_id',activeParty).order('created_at',{ascending:true}).limit(100)
  ]);
  if(pr.error)throw pr.error;if(mr.error)throw mr.error;if(ms.error)throw ms.error;
  if(!(mr.data||[]).some(x=>x.user_id===me.id)){activeParty=null;page='social';return socialView();}
  if(pr.data.status==='closed'){await sb.rpc('leave_artist_party',{p_party:activeParty});activeParty=null;page='social';toast('The host closed this party.');return socialView();}
  partyMembers=mr.data||[];partyMessages=ms.data||[];
  if(voiceOn){for(const member of partyMembers){if(member.user_id!==me.id&&me.id.localeCompare(member.user_id)<0&&!voicePeers.has(member.user_id)){(async()=>{try{const pc=makePartyPeer(member.user_id);const offer=await pc.createOffer();await pc.setLocalDescription(offer);await sendPartySignal(member.user_id,{type:offer.type,sdp:offer.sdp});}catch(err){console.warn('Could not connect new party member',err);}})();}}}
  if(partyRealtime)sb.removeChannel(partyRealtime);
  partyRealtime=sb.channel('party-'+activeParty).on('postgres_changes',{event:'INSERT',schema:'public',table:'party_messages',filter:'party_id=eq.'+activeParty},({new:m})=>{if(!partyMessages.some(x=>x.id===m.id)){partyMessages.push(m);drawPartyMessages();}}).on('postgres_changes',{event:'INSERT',schema:'public',table:'party_members',filter:'party_id=eq.'+activeParty},()=>{if(page==='party')render();}).on('postgres_changes',{event:'UPDATE',schema:'public',table:'parties',filter:'id=eq.'+activeParty},({new:room})=>{if(room.status==='closed'){stopPartyVoice();activeParty=null;page='social';toast('The host closed this party.');render();}}).subscribe();
  const msgs=partyMessages.map(m=>`<div class="party-message ${m.sender_id===me.id?'mine':''}"><b>${esc(m.sender_name||'Artist')}</b>${m.kind==='track'?`<div class="shared-track"><span>♫ ${esc(m.track_title||m.body)}</span><button class="g s" data-a="party-play" data-id="${m.id}">Play track</button></div>`:`<p>${esc(m.body)}</p>`}<small>${new Date(m.created_at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</small></div>`).join('');
  const members=partyMembers.map(m=>`<div class="party-member"><span class="presence-dot online"></span>${esc(m.display_name||'Artist')}${m.user_id===pr.data.host_id?'<small>HOST</small>':''}</div>`).join('');
  return `<div class="welcome-row"><div><div class="eyebrow">AHD PARTY ROOM</div><h1>${esc(pr.data.name)}</h1><p class="mut">${partyMembers.length} member${partyMembers.length===1?'':'s'} · ${pr.data.visibility} · Text and voice</p></div><button class="g" data-a="party-leave">Leave party</button></div>
  <div class="party-layout"><section class="panel glass party-chat-panel"><div class="section-head"><div><div class="eyebrow">LIVE ROOM</div><h2>Party chat</h2></div><span class="tag">Realtime</span></div><div class="party-chat-log" id="partylog">${msgs||'<p class="mut">Say hello or share a track with the room.</p>'}</div><form id="partymsg" class="party-send"><input name="body" maxlength="1000" placeholder="Message the party…" autocomplete="off" required><button class="p s" type="submit">Send</button></form><div class="party-tools"><button class="g" data-a="party-share">♫ Share a track</button><button class="p s" data-a="party-voice">${voiceOn?'Disconnect voice':'🎙 Join voice'}</button><span class="mut" id="voice-status">${voiceOn?'Voice connected':'Voice not connected'}</span></div><div id="voice-audio" class="voice-audio"></div></section><aside class="panel glass party-members"><div class="eyebrow">IN THIS PARTY</div><h2>Members</h2>${members}<div class="party-note">Voice uses peer-to-peer WebRTC. Allow microphone access when prompted. A TURN server may be needed for some network combinations.</div>${`<div class="party-invite">Invite code <code>${esc(pr.data.invite_code)}</code><button class="g s" data-a="party-copy-code" data-code="${esc(pr.data.invite_code)}">Copy</button></div>`}</aside></div>`;
}
function drawPartyMessages(){const el=$('#partylog');if(!el)return;el.innerHTML=partyMessages.map(m=>`<div class="party-message ${m.sender_id===me.id?'mine':''}"><b>${esc(m.sender_name||'Artist')}</b>${m.kind==='track'?`<div class="shared-track"><span>♫ ${esc(m.track_title||m.body)}</span><button class="g s" data-a="party-play" data-id="${m.id}">Play track</button></div>`:`<p>${esc(m.body)}</p>`}<small>${new Date(m.created_at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</small></div>`).join('');el.scrollTop=el.scrollHeight;}
async function sendPartyMessage(f){const body=f.elements.body.value.trim();if(!body)return;f.elements.body.value='';const {error}=await sb.from('party_messages').insert({party_id:activeParty,sender_id:me.id,sender_name:me.display_name||me.artist_name||'Artist',body,kind:'text'});if(error)toast(error.message);}
async function sharePartyTrack(){const {data,error}=await sb.from('releases').select('id,title,artist,tracks').eq('owner',me.id).order('created_at',{ascending:false}).limit(30);if(error)return toast(error.message);const rs=data||[];if(!rs.length)return toast('Submit a release before sharing a track.');const pick=prompt('Choose a release number:\n'+rs.map((r,i)=>`${i+1}. ${r.title}`).join('\n'));if(pick===null)return;const r=rs[Number(pick)-1];if(!r)return toast('That release number was not found.');const ts=r.tracks||[];const ti=ts.length>1?prompt('Choose a track number:\n'+ts.map((t,i)=>`${i+1}. ${t.title}`).join('\n')):'1';if(ti===null)return;const t=ts[Number(ti)-1];if(!t)return toast('That track number was not found.');const {data:signed,error:se}=await sb.storage.from('releases').createSignedUrl(t.path,3600);if(se||!signed?.signedUrl)return toast(se?.message||'Could not create a private track link.');const {error:ie}=await sb.from('party_messages').insert({party_id:activeParty,sender_id:me.id,sender_name:me.display_name||me.artist_name||'Artist',body:`Shared ${t.title}`,kind:'track',release_id:r.id,track_index:Number(ti)-1,track_title:t.title,track_artist:r.artist,track_url:signed.signedUrl});if(ie)toast(ie.message);}
async function playPartyTrack(messageId){const m=partyMessages.find(x=>String(x.id)===String(messageId));if(!m?.track_url)return toast('This shared link may have expired. Ask the artist to share it again.');queue=[{src:m.track_url,title:m.track_title||'Shared track',artist:m.track_artist||m.sender_name,cover:''}];qi=0;loadTrack();}
async function toggleFeedLike(id){const {data:existing,error:qerr}=await sb.from('social_feed_likes').select('feed_id').eq('feed_id',id).eq('user_id',me.id).maybeSingle();if(qerr)return toast(qerr.message);const res=existing?await sb.from('social_feed_likes').delete().eq('feed_id',id).eq('user_id',me.id):await sb.from('social_feed_likes').insert({feed_id:id,user_id:me.id});if(res.error)return toast(res.error.message);render();}
async function sendPartySignal(to,payload){const {error}=await sb.from('party_signals').insert({party_id:activeParty,from_user:me.id,to_user:to,payload});if(error)console.warn('Voice signaling failed',error.message);}
async function handlePartySignal(sig){try{if(sig.payload.type==='bye'){const old=voicePeers.get(sig.from_user);old?.close();voicePeers.delete(sig.from_user);voiceAudio.get(sig.from_user)?.remove();voiceAudio.delete(sig.from_user);if(sig.id)await sb.from('party_signals').delete().eq('id',sig.id).eq('to_user',me.id);return;}const pc=voicePeers.get(sig.from_user)||makePartyPeer(sig.from_user);if(sig.payload.type==='offer'){await pc.setRemoteDescription(sig.payload);const answer=await pc.createAnswer();await pc.setLocalDescription(answer);await sendPartySignal(sig.from_user,{type:answer.type,sdp:answer.sdp});}else if(sig.payload.type==='answer'){await pc.setRemoteDescription(sig.payload);}else if(sig.payload.type==='candidate'&&sig.payload.candidate){await pc.addIceCandidate(sig.payload.candidate);}if(sig.id)await sb.from('party_signals').delete().eq('id',sig.id).eq('to_user',me.id);}catch(err){console.warn('Voice signal error',err);}}
function makePartyPeer(peerId){const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]});voicePeers.set(peerId,pc);voiceStream?.getTracks().forEach(t=>pc.addTrack(t,voiceStream));pc.onicecandidate=e=>{if(e.candidate)sendPartySignal(peerId,{type:'candidate',candidate:e.candidate.toJSON()});};pc.ontrack=e=>{let audio=voiceAudio.get(peerId);if(!audio){audio=document.createElement('audio');audio.autoplay=true;audio.playsInline=true;document.body.appendChild(audio);voiceAudio.set(peerId,audio);}audio.srcObject=e.streams[0];audio.play().catch(()=>{});};pc.onconnectionstatechange=()=>{if(['failed','closed','disconnected'].includes(pc.connectionState)){voiceAudio.get(peerId)?.remove();voiceAudio.delete(peerId);}};return pc;}
async function togglePartyVoice(){if(!voiceOn&&partyMembers.length>6)return toast('Voice chat currently supports up to 6 people per party.');if(voiceOn){await stopPartyVoice();const s=$('#voice-status');if(s)s.textContent='Voice disconnected';const b=document.querySelector('[data-a="party-voice"]');if(b)b.textContent='🎙 Join voice';return;}try{voiceStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});voiceOn=true;voiceSignals=sb.channel('party-voice-'+activeParty+'-'+me.id).on('postgres_changes',{event:'INSERT',schema:'public',table:'party_signals',filter:'party_id=eq.'+activeParty},({new:sig})=>{if(sig.to_user===me.id)handlePartySignal(sig);}).subscribe();await new Promise(resolve=>setTimeout(resolve,900));const pendingSignals=await sb.from('party_signals').select('*').eq('party_id',activeParty).eq('to_user',me.id).order('created_at');for(const sig of pendingSignals.data||[])await handlePartySignal(sig);for(const m of partyMembers){if(m.user_id===me.id)continue;if(me.id.localeCompare(m.user_id)<0){const pc=makePartyPeer(m.user_id);const offer=await pc.createOffer();await pc.setLocalDescription(offer);await sendPartySignal(m.user_id,{type:offer.type,sdp:offer.sdp});}}const s=$('#voice-status');if(s)s.textContent='Microphone connected';const b=document.querySelector('[data-a="party-voice"]');if(b)b.textContent='Disconnect voice';}catch(err){await stopPartyVoice();toast(err.name==='NotAllowedError'?'Microphone permission was blocked. Allow it in your browser.':`Voice chat could not start: ${err.message}`);}}
async function stopPartyVoice(){voiceOn=false;voiceStream?.getTracks().forEach(t=>t.stop());voiceStream=null;voicePeers.forEach(pc=>pc.close());voicePeers.clear();voiceAudio.forEach(a=>a.remove());voiceAudio.clear();if(voiceSignals){sb.removeChannel(voiceSignals);voiceSignals=null;}}

// Now playing bar: lives outside the page content so music keeps playing while you browse
const au = $('#au'), np = $('#np'), seek = $('#nps');
const fmt = (s) => (isFinite(s) ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '0:00');
function play(q, i) { queue = Q[q] || []; qi = i; loadTrack(); }
function loadTrack() {
  const t = queue[qi]; if (!t || !t.src) return;
  au.src = t.src; au.play().catch(() => {});
  $('#npt').textContent = t.title; $('#npa').textContent = t.artist; $('#npc').src = t.cover || '';
  np.hidden = false; document.body.classList.add('np-on');
}
au.addEventListener('timeupdate', () => { seek.value = au.duration ? (au.currentTime / au.duration) * 1000 : 0; $('#npm').textContent = fmt(au.currentTime) + ' / ' + fmt(au.duration); });
au.addEventListener('play', () => { $('#npp').textContent = '❚❚'; ducked = true; bgFade(); });
au.addEventListener('pause', () => { $('#npp').textContent = '\u25B6\uFE0E'; ducked = false; bgFade(); });
au.addEventListener('ended', () => { if (qi < queue.length - 1) { qi++; loadTrack(); } });
au.addEventListener('error', () => { $('#npm').textContent = 'This link expired. Reload the page.'; });
seek.addEventListener('input', () => { if (au.duration) au.currentTime = (seek.value / 1000) * au.duration; });
np.addEventListener('click', (e) => {
  const b = e.target.closest('[data-p]'); if (!b) return;
  const p = b.dataset.p;
  if (p === 'toggle') { if (au.paused) au.play(); else au.pause(); }
  if (p === 'next' && qi < queue.length - 1) { qi++; loadTrack(); }
  if (p === 'prev' && qi > 0) { qi--; loadTrack(); }
  if (p === 'close') { au.pause(); np.hidden = true; document.body.classList.remove('np-on'); }
});

boot();
