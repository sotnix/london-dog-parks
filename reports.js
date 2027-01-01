// Sign-in, visit reviews, fact checks, warnings and "Report" / "Hide this person" in each place's details.
// Needs vendor/supabase.js and reports-config.js with
// window.REPORTS = {url: 'https://xxxx.supabase.co', key: '<publishable key>'}.
// The review parts need setup/supabase-visits.sql; without it the page shows the older comment form.
// Anyone can read. Posting a report or comment, adding a photo or adding a place needs
// sign-in with an email code (Supabase passwordless email; the code is {{ .Token }} in the
// Magic Link email template). window.LDP_AUTH is shared with community.js.
(() => {
const C = window.REPORTS;
if (!C || !C.url || !C.key || !window.supabase) return;
// back from Google or an email link? (read before the client tidies the address)
const RETURNED = /[#&?](access_token|error_description|code)=/.test(location.hash + location.search);
const sb = window.supabase.createClient(C.url, C.key, {
  // on the website the email's sign-in link also works; the app uses the code
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: !window.IS_APP, storageKey: 'ldp-auth' }
});
window.REPORTS_CLIENT = sb;

const ST = {
  still_there: ['Still there', 'ok'], fenced: ['Fully fenced', 'ok'], gate_broken: ['Gate or fence broken', 'warn'],
  not_fenced: ['Not fenced', 'bad'], closed: ['Closed or gone', 'bad'], fixed: ['Fixed', 'ok'], other: ['Other', ''], comment: ['Comment', ''], visit: ['Visit', '']
};
const TAGS = { secure: 'Secure', fence_gap: 'Gap in fence', gate_broken: 'Gate broken', muddy: 'Muddy', busy: 'Busy', quiet: 'Quiet', bin: 'Bins', water: 'Water', lit: 'Lit at night', seating: 'Seating' };
const jget = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (_) { return null; } };
const jset = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = window.AGO = t => {
  const s = (Date.now() - new Date(t)) / 1000;
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 86400 * 30) return Math.round(s / 86400) + ' days ago';
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
const NICK = 'ldp-nickname';
const nice = e => {
  const m = (e && e.message) || '';
  return m && !/violates|permission|JWT|row-level|fetch/i.test(m) ? m : '';
};

// ---------- sign-in with an emailed code ----------
// me = current user id (also an old invisible anonymous account, so its owner can still delete
// what it posted); signed-in means a real email account, which posting needs.
let me = null, user = null;
const SITE = 'https://sotnix.github.io/london-dog-parks/';
function setUser(s) {
  const u = s?.user || null, was = me + '|' + !!user;
  me = u?.id || null;
  user = u && !u.is_anonymous ? u : null;
  if (me + '|' + !!user !== was) dispatchEvent(new Event('ldpauth'));
}
sb.auth.getSession().then(({ data }) => setUser(data.session));
sb.auth.onAuthStateChange((_e, s) => setTimeout(() => setUser(s)));

const authErr = e => {
  const c = e?.code || '', m = e?.message || '';
  if (c === 'email_address_not_authorized' || /not authorized/i.test(m)) return "Sign-in emails can't be sent to this address yet. Please try again later.";
  if (c === 'over_email_send_rate_limit' || /rate limit|security purposes|seconds/i.test(m)) return 'Too many sign-in emails just now. Please wait a minute and try again.';
  if (c === 'otp_expired' || /expired|invalid/i.test(m)) return 'That code is wrong or has expired. Check the newest email, or send a new code.';
  if (c === 'email_address_invalid' || /invalid.*email|email.*invalid/i.test(m)) return 'Please check the email address.';
  return 'Could not sign in. Check your connection and try again.';
};
const LAST = 'ldp-email';
let dialog = null, oauthDone = null;

// ---------- Google sign-in ----------
// Website: Supabase sends the person to Google and back to this page, and the client picks up the session.
// App: Google refuses sign-in inside an app's web view, so it opens in a browser tab (@capacitor/browser)
// and comes back to the app through the io.github.sotnix.londondogparks://auth link (AndroidManifest.xml).
const BACK = 'ldp-return';
const APP_BACK = 'io.github.sotnix.londondogparks://auth';
const Cap = window.Capacitor, native = !!Cap?.isNativePlatform?.();
async function google(st) {
  st.textContent = 'Opening Google…';
  if (!native) {
    // Supabase may send people back to the map even when they started on another page
    jset(BACK, /\/$|index\.html$/.test(location.pathname) ? null : { to: location.pathname, at: Date.now() });
    const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
    if (error) st.textContent = 'Google sign-in is not available right now. Use your email instead.';
    return; // the page moves to Google
  }
  const { data, error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: APP_BACK, skipBrowserRedirect: true } });
  if (error || !data?.url) { st.textContent = 'Google sign-in is not available right now. Use your email instead.'; return; }
  await Cap.Plugins.Browser.open({ url: data.url, presentationStyle: 'popover' });
  st.textContent = 'Finish signing in with Google in the browser.';
}
if (native && Cap.Plugins?.App) Cap.Plugins.App.addListener('appUrlOpen', async ({ url }) => {
  if (!url || !url.startsWith(APP_BACK)) return;
  try { await Cap.Plugins.Browser?.close(); } catch (_) {}
  const u = new URL(url.replace(/^[^:]+:\/\//, 'https://x/')), p = new URLSearchParams(u.hash.slice(1) || u.search.slice(1));
  let r = { error: { message: p.get('error_description') || 'no tokens' } };
  if (p.get('access_token')) r = await sb.auth.setSession({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token') });
  else if (p.get('code')) r = await sb.auth.exchangeCodeForSession(p.get('code'));
  if (r.error) { window.DOGMAP?.toast('Google sign-in did not finish. Please try again.'); return; }
  setUser(r.data.session);
  window.DOGMAP?.toast('Signed in as ' + (r.data.session?.user?.email || 'you'));
  oauthDone?.(true);
});
// back on the website after Google
if (!native && /[#&?](access_token|error_description)=/.test(location.hash + location.search)) {
  // Supabase puts errors in the query (?error_description=...) or the hash
  const err = /error_description=([^&#]+)/.exec(location.search + location.hash);
  if (err) {
    const why = decodeURIComponent(err[1].replace(/\+/g, ' '));
    setTimeout(() => window.DOGMAP?.toast(/state has expired/i.test(why) ? 'Google sign-in took too long. Please try again.' : 'Google sign-in did not finish: ' + why, 6000), 800);
    history.replaceState(null, '', location.pathname);
  }
  else sb.auth.getSession().then(({ data }) => {
    const b = jget(BACK); jset(BACK, null);
    if (b && b.to !== location.pathname && Date.now() - b.at < 15 * 6e4 && /^\/[\w./-]*$/.test(b.to) && !b.to.startsWith('//')) { location.replace(b.to); return; }
    if (getDraft()?.pending) return; // the reopened review says it instead
    if (data.session?.user?.email) setTimeout(() => window.DOGMAP?.toast('Signed in as ' + data.session.user.email), 800);
  });
}
// show the Google button only once Google is switched on in Supabase (Authentication -> Sign In / Providers)
let GOOGLE = false;
fetch(C.url.replace(/\/$/, '') + '/auth/v1/settings', { headers: { apikey: C.key } })
  .then(r => r.ok ? r.json() : null).then(j => { GOOGLE = !!j?.external?.google; }).catch(() => {});
const GLOGO = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C1 16.5 0 20.1 0 24s1 7.5 2.6 10.8l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.2C6.6 42.6 14.6 48 24 48z"/></svg>';
function signIn(why) {
  if (user) return Promise.resolve(true);
  if (dialog) return dialog;
  return (dialog = new Promise(done => {
    const EMAIL = !GOOGLE || !!C.emailCode; // email codes need custom SMTP in Supabase; set emailCode: true in reports-config.js once that works
    const w = document.createElement('div'); w.className = 'au';
    w.innerHTML = `<form class="au-box" role="dialog" aria-modal="true" aria-labelledby="au_t" novalidate>
      <h2 id="au_t">Sign in ${esc(why || 'to post')}</h2>
      <div class="msg">Anyone can look at the map. To post, sign in${GOOGLE ? ' with your Google account' : ' with your email'}. Your email is never shown to others.</div>
      <div class="s1">${GOOGLE ? `<button type="button" class="au-g">${GLOGO}Continue with Google</button>` : ''}
        <div class="em"${EMAIL ? '' : ' hidden'}>${GOOGLE ? '<div class="au-or"><span>or get a code by email</span></div>' : '<div class="msg">We email you a code, so there is no password.</div>'}<label for="au_e">Email</label><input id="au_e" type="email" autocomplete="email" inputmode="email" maxlength="200" required value="${esc(localStorage.getItem(LAST) || '')}"></div>
        <div class="row">${EMAIL ? '<button type="submit" class="au-go">Email me a code</button>' : ''}<button type="button" class="linkbtn cx">Cancel</button></div></div>
      <div class="s2" hidden><div class="sent"></div><label for="au_c">Code</label><input id="au_c" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10" pattern="[0-9]*">
        <div class="row"><button type="button" class="au-go ok">Sign in</button><button type="button" class="linkbtn again">Send a new code</button><button type="button" class="linkbtn other">Use a different email</button><button type="button" class="linkbtn cx">Cancel</button></div></div>
      <div class="msg st" role="status"></div></form>`;
    document.body.append(w);
    const f = w.querySelector('form'), st = f.querySelector('.st'), $e = f.querySelector('#au_e'), $c = f.querySelector('#au_c');
    let email = '', step = 1;
    const finish = ok => { if (!w.isConnected) return; w.remove(); dialog = null; oauthDone = null; window.DOGMAP?.overlayClosed('signin'); done(ok); };
    oauthDone = finish;
    f.querySelector('.au-g')?.addEventListener('click', () => google(st));
    window.DOGMAP?.overlay('signin', () => finish(false));
    f.querySelectorAll('.cx').forEach(b => b.addEventListener('click', () => finish(false)));
    w.addEventListener('click', e => { if (e.target === w) finish(false); });
    const show = n => { step = n; f.querySelector('.s1').hidden = n !== 1; f.querySelector('.s2').hidden = n !== 2; setTimeout(() => (n === 1 ? (EMAIL ? $e : f.querySelector('.au-g')) : $c)?.focus(), 30); };
    async function send() {
      email = $e.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { st.textContent = 'Please enter your email address.'; $e.focus(); return; }
      st.textContent = 'Sending…';
      const web = !window.IS_APP && location.protocol === 'https:';
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: web ? location.origin + location.pathname : SITE } });
      if (error) { st.textContent = authErr(error); return; }
      localStorage.setItem(LAST, email);
      f.querySelector('.sent').innerHTML = `<div class="msg">We sent a code to <b>${esc(email)}</b>. Type it here${window.IS_APP ? '' : ', or tap the link in the email'}. It can take a minute; check spam too.</div>`;
      st.textContent = ''; $c.value = ''; show(2);
    }
    async function verify() {
      const token = $c.value.replace(/\D/g, '');
      if (token.length < 6) { st.textContent = 'Type the code from the email.'; $c.focus(); return; }
      st.textContent = 'Checking…';
      const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
      if (error || !data?.session) { st.textContent = authErr(error); return; }
      setUser(data.session);
      window.DOGMAP?.toast('Signed in as ' + email);
      finish(true);
    }
    f.addEventListener('submit', e => { e.preventDefault(); step === 1 ? send() : verify(); });
    f.querySelector('.ok').addEventListener('click', verify);
    $c.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); verify(); } });
    f.querySelector('.again').addEventListener('click', send);
    f.querySelector('.other').addEventListener('click', () => { st.textContent = ''; show(1); });
    show(1);
  }));
}
async function signOut() {
  await sb.auth.signOut({ scope: 'local' });
  setUser(null);
  window.DOGMAP?.toast('Signed out');
}
const AUTH = window.LDP_AUTH = { signedIn: () => !!user, email: () => user?.email || '', id: () => me, signIn, signOut };

const ast = document.createElement('style');
ast.textContent = `.au{position:fixed;inset:0;z-index:7000;background:#0008;display:flex;align-items:center;justify-content:center;padding:12px}
.au-box{background:var(--panel,#fff);color:var(--ink,#111);width:min(440px,100%);border-radius:16px;padding:16px;box-shadow:0 10px 40px #0006;font:14px Inter,sans-serif}
.au-box h2{margin:0 0 6px;font:700 18px Inter,sans-serif}.au-box label{display:block;font-weight:600;font-size:13px;margin:12px 0 4px}
.au-box input{width:100%;box-sizing:border-box;font:16px Inter,sans-serif;border:1px solid var(--line,#ccc);border-radius:8px;padding:10px;background:var(--bg,#fff);color:var(--ink,#111)}
.au-box #au_c{letter-spacing:4px;font-size:20px}.au-box .row{display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-top:12px}
.au-box .msg{font-size:13px;color:var(--mute,#555)}.au-box .st{margin-top:8px;color:var(--ink,#111)}
.au-box .linkbtn{background:none;border:0;padding:0;min-height:40px;color:var(--link,var(--green));font:600 13px Inter,sans-serif;text-decoration:underline;cursor:pointer}
.au-g{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:48px;margin-top:12px;background:#fff!important;color:#1f1f1f!important;border:1px solid #747775;border-radius:999px;font:600 15px Inter,sans-serif;cursor:pointer}
.au-or{display:flex;align-items:center;gap:10px;margin:14px 0 0;color:var(--mute,#555);font-size:12px}.au-or:before,.au-or:after{content:"";flex:1;border-top:1px solid var(--line,#ccc)}
.au-go{min-height:44px;padding:6px 18px;background:var(--green,#2e7d4f)!important;color:#fff!important;border:0;border-radius:999px;font:600 14px Inter,sans-serif;cursor:pointer}`;
document.head.append(ast);

// ---------- small dialogs used here and in community.js ----------
function modal(name, html) {
  const w = document.createElement('div'); w.className = 'au';
  w.innerHTML = `<div class="au-box scroll" role="dialog" aria-modal="true">${html}</div>`;
  const was = document.activeElement;
  document.body.append(w);
  const close = () => { if (!w.isConnected) return; w.remove(); window.DOGMAP?.overlayClosed(name); if (was?.isConnected) was.focus?.({ preventScroll: true }); };
  window.DOGMAP?.overlay(name, close);
  w.addEventListener('click', e => { if (e.target === w || e.target.closest('.cx')) close(); });
  if (!window.DOGMAP) w.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  return { el: w.firstElementChild, close };
}

// ---------- drafts: a half-written review survives signing in, closing the details and the trip to Google ----------
const DRAFT = 'ldp-draft', FACT = 'ldp-fact', DAY = 864e5;
function getDraft() { const d = jget(DRAFT); return d && d.id && Date.now() - d.at < 7 * DAY ? d : null; }

// ---------- is setup/supabase-visits.sql in place? place_stats() tells, and brings the numbers for every place ----------
let NEW = false, STATS = {}, settle;
const READY = new Promise(r => { settle = r; });
const PUB = C.url.replace(/\/$/, '') + '/storage/v1/object/public/photos/';
const NONE = { reviews: 0, stars: null, secure: null, confirms: 0, last_confirmed: null, warning: null, warning_at: null, photo: null };
const placeOf = id => window.DOGMAP?.data().find(x => x.id === id);
const isOpen = d => d?.kind === 'open_off_lead_space';
// redrawing the pins closes an open map popup, so wait until it is closed
function whenNoPopup(fn) {
  const m = window.DOGMAP?.map, p = m?._popup;
  if (p && p.isOpen?.()) m.once('popupclose', () => setTimeout(() => whenNoPopup(fn), 60)); else fn();
}
async function loadStats() {
  if (!window.DOGMAP) { settle(false); return; }
  let res; try { res = await sb.rpc('place_stats'); } catch (e) { res = { error: e }; }
  if (res.error || !Array.isArray(res.data)) { settle(NEW); return; }
  NEW = true;
  const next = {};
  for (const id of Object.keys(STATS)) next[id] = { ...NONE }; // a warning may have gone since
  for (const r of res.data) {
    const d = placeOf(r.place_id), s = next[r.place_id] = { ...NONE };
    for (const k of Object.keys(NONE)) if (r[k] != null) s[k] = r[k];
    for (const k of ['stars', 'secure']) if (s[k] != null) s[k] = +s[k];
    if (s.photo) s.photo = PUB + s.photo.replace(/\.jpg$/, '.t.jpg');
    // "not fenced" is no news where no full fence is recorded in the first place
    if (s.warning === 'not_fenced' && (isOpen(d) || d?.enclosed === 'no')) s.warning = s.warning_at = null;
  }
  STATS = next;
  settle(true);
  window.DOGMAP.setStats?.(STATS);
  dispatchEvent(new CustomEvent('ldpstats', { detail: STATS }));
}
setTimeout(() => settle(NEW), 7000); // very slow connection: show the plain form rather than nothing
loadStats();

// ---------- terms: the first post needs a tick, remembered for the account ----------
const TERMS = (() => {
  const V = '2027-01', KEY = 'ldp-terms';
  let okFor = null; // account known to have agreed
  const local = () => { const t = jget(KEY); return t?.v === V ? t : null; };
  const need = () => NEW && (user ? okFor !== me && local()?.uid !== me : !local());
  async function accepted() {
    if (!NEW || (user && okFor === me)) return true;
    if (!user) return false;
    const { data, error } = await sb.from('terms_accepted').select('version').eq('user_id', me).limit(1);
    if (error) return local()?.uid === me;
    if (data?.[0]?.version === V) { okFor = me; jset(KEY, { v: V, uid: me }); return true; }
    return false;
  }
  const row = () => `<label class="terms"${need() ? '' : ' hidden'}><input type="checkbox"><span>I agree to the <a href="terms.html" target="_blank" rel="noopener">terms</a></span></label>`;
  const refresh = () => document.querySelectorAll('.terms').forEach(e => { e.hidden = !need(); });
  const ticked = f => !!f.querySelector('.terms input')?.checked;
  const ask = f => { const r = f.querySelector('.terms'); if (r) { r.hidden = false; r.classList.add('miss'); r.querySelector('input').focus(); } throw new Error('Please tick that you agree to the terms.'); };
  return {
    row, refresh, ticked,
    check: f => { if (need() && !ticked(f)) ask(f); }, // before signing in
    async record(f) { // after signing in, before posting
      if (await accepted()) return;
      if (!ticked(f)) ask(f);
      const { error } = await sb.from('terms_accepted').upsert({ user_id: me, version: V }, { onConflict: 'user_id' });
      if (error) throw error;
      okFor = me; jset(KEY, { v: V, uid: me });
    },
    async load() { if (user) await accepted(); refresh(); }
  };
})();

// ---------- hidden people: a list on this device; community.js keeps it in step with the account ----------
const HKEY = 'ldp-hidden';
const HIDDEN = {
  all: () => jget(HKEY) || {},
  has: id => !!id && id !== me && !!HIDDEN.all()[id],
  put(o) { jset(HKEY, o); dispatchEvent(new Event('ldphidden')); },
  add(id, name) { HIDDEN.put({ ...HIDDEN.all(), [id]: name || '' }); window.DOGMAP?.toast('Their posts are hidden. Undo this in Your account, below the results.', 5000); },
  remove(id) { const o = HIDDEN.all(); delete o[id]; HIDDEN.put(o); }
};

// ---------- "Report" on any post, signed in or not ----------
const WHY = [['spam', 'Spam or advertising'], ['offensive', 'Rude or offensive'], ['wrong', 'Wrong or out of date'], ['unsafe', 'Unsafe for dogs or people'], ['privacy', 'Shows a person or private details'], ['other', 'Something else']];
function flag(kind, id) {
  const m = modal('flag', `<form novalidate><h2>Report this ${kind === 'report' ? 'post' : kind}</h2><div class="msg">An admin will look at it. The person who posted it is not told who reported it.</div>
    <div class="why" role="radiogroup" aria-label="Reason">${WHY.map(([v, l]) => `<label><input type="radio" name="why" value="${v}"><span>${l}</span></label>`).join('')}</div>
    <label for="fl_n">Anything to add? (optional)</label><textarea id="fl_n" maxlength="300"></textarea>
    <div class="row"><button type="submit" class="au-go">Send report</button><button type="button" class="linkbtn cx">Cancel</button></div><div class="msg st" role="status"></div></form>`);
  const f = m.el.querySelector('form'), s = f.querySelector('.st'), b = f.querySelector('[type=submit]');
  f.querySelector('input').focus();
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const reason = f.querySelector('input:checked')?.value;
    if (!reason) { s.textContent = 'Please pick a reason.'; return; }
    b.disabled = true; s.textContent = 'Sending…';
    const { error } = await sb.from('content_flags').insert({ kind, item_id: String(id), reason, note: f.querySelector('textarea').value.trim() || null });
    b.disabled = false;
    if (error) { s.textContent = nice(error) || 'Could not send it. Check your connection and try again.'; return; }
    m.close(); window.DOGMAP?.toast('Thanks. An admin will take a look.');
  });
}

// ---------- delete my account (also used by delete-account.html) ----------
async function deleteAccount(say = () => {}) {
  if (!user) throw new Error('Please sign in first.');
  const uid = me, box = sb.storage.from('photos');
  const adm = await sb.rpc('is_admin');
  if (adm.error) throw new Error('Could not reach the server. Nothing was deleted. Please try again.');
  if (adm.data) throw new Error('Admin accounts cannot be deleted here.'); // before any file is removed
  say('Deleting your photos…');
  for (let n = 0; ; n++) {
    const { data, error } = await box.list(uid, { limit: 100 });
    if (error || n > 60) throw new Error('Your photos could not be deleted, so your account is still here. Please try again.');
    if (!data.length) break;
    const r = await box.remove(data.map(x => uid + '/' + x.name));
    if (r.error) throw new Error('Your photos could not be deleted, so your account is still here. Please try again.');
  }
  say('Deleting your account…');
  const { error } = await sb.rpc('delete_my_account');
  if (error) throw new Error(nice(error) || 'Could not delete your account. Please try again.');
  ['ldp-draft', 'ldp-fact', 'ldp-nickname', 'ldp-email', 'ldp-terms', 'ldp-saved-sync', 'ldp-hidden-sync'].forEach(k => localStorage.removeItem(k));
  try { await sb.auth.signOut({ scope: 'local' }); } catch (_) {}
  setUser(null);
}
AUTH.deleteAccount = deleteAccount;
window.LDP_POSTS = { ready: READY, isNew: () => NEW, stats: () => STATS, loadStats, whenNoPopup, modal, terms: TERMS, hidden: HIDDEN, flag, esc, jget, jset, credit: ids => credits(ids) };

// ---------- styles ----------
const st = document.createElement('style');
st.textContent = `
.rep,.facts:not(:empty){border-top:1px solid var(--line);margin-top:10px;padding-top:10px}
.facts:empty{display:none}
.rep h4,.facts h4{margin:0 0 4px;font:600 15px/1.3 Inter,sans-serif}
.rep [hidden],.facts [hidden],.terms[hidden],.au-box [hidden]{display:none!important}
.rep .msg,.facts .msg{font-size:13px;color:var(--mute)}
.rep .linkbtn,.rep .acts button,.facts .linkbtn{background:none;border:0;border-radius:4px;padding:0 2px;margin:0;min-height:36px;color:var(--link,var(--green));font:600 13px Inter,sans-serif;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.rep .acts{display:flex;flex-wrap:wrap;gap:0 16px;align-items:center}.rep .acts button.del{color:var(--no)}.rep .acts .quiet{color:var(--mute);font-weight:500;text-decoration:none}
.avg{display:flex;flex-wrap:wrap;gap:2px 14px;align-items:center;font-size:14px;margin-bottom:6px}.avg b{font:700 20px Rubik,sans-serif;margin-right:4px}
.sr{display:inline-flex;gap:1px;vertical-align:-2px;color:var(--star)}.sr svg{width:15px;height:15px}.sr .off{opacity:.28}
.rep,.facts,.au-box{--star:light-dark(#c77f00,#ffc24d);--shield:light-dark(#1f8a4c,#6fd197)}
/* the review form: stars first, the rest after a tap */
.visit{scroll-margin-top:96px;background:var(--green2);border-radius:14px;padding:10px 12px 12px;margin:4px 0 8px}
.visit .vq{font:600 15px/1.3 Inter,sans-serif}
.visit .vr{display:flex;align-items:center;margin:0 0 0 -8px;min-height:46px}
.visit .vr label{position:relative;width:44px;height:44px;display:grid;place-items:center;cursor:pointer;color:var(--mute);border-radius:10px;-webkit-tap-highlight-color:transparent}
.visit .vr input{position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:pointer}
.visit .vr svg{width:32px;height:32px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linejoin:round;transition:transform .12s}
.visit .vr.shd svg{width:27px;height:27px}
.visit .vr label.on{color:var(--star)}.visit .vr.shd label.on{color:var(--shield)}.visit .vr label.on svg{fill:currentColor}
.visit .vr label:active svg{transform:scale(1.15)}
.visit .vr label:focus-within{outline:3px solid var(--ball);outline-offset:-3px}.visit .vr label:focus-within:not(:has(:focus-visible)){outline:0}
.visit .word{font-size:13px;font-weight:600;color:var(--mute);margin-left:6px}
.vmore{display:grid;gap:10px;margin-top:4px}.vmore .lab{font-weight:600;font-size:13px}
.vtags{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.vtags label,.rep .opts label{position:relative;border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer;min-height:38px;display:inline-flex;align-items:center}
.vtags input,.rep .opts input{position:absolute;opacity:0;width:1px;height:1px}
.vtags label:has(input:checked),.rep .opts label:has(input:checked){background:var(--green);color:#fff;border-color:var(--green)}
.vtags label:has(input:focus-visible),.rep .opts label:has(input:focus-visible){outline:3px solid var(--ball);outline-offset:1px}
@media(pointer:coarse){.vtags label,.rep .opts label{min-height:44px;padding:6px 14px}.rep .linkbtn,.rep .acts button,.facts .linkbtn{min-height:44px}}
.rep textarea,.rep input[type=text],.au-box textarea{width:100%;box-sizing:border-box;font:16px/1.4 Inter,sans-serif;border:1px solid var(--line,#ccc);border-radius:10px;padding:9px 10px;background:var(--bg,#fff);color:var(--ink,#111);min-height:0}
.rep textarea,.au-box textarea{min-height:64px;resize:vertical}.rep input.nick{min-height:44px}
.rep .hp{position:absolute!important;left:-9999px}
.vph{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.vph label{position:relative;display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:6px 14px;border-radius:999px;border:1px dashed var(--mute);font:600 13px Inter,sans-serif;cursor:pointer}.vph input{position:absolute;opacity:0;width:1px;height:1px}.vph img{width:44px;height:44px;object-fit:cover;border-radius:8px}
.vgo{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center}
.rep button[type=submit]{min-height:44px;padding:6px 20px;background:var(--green);color:#fff;border:0;border-radius:999px;font:600 15px Inter,sans-serif;cursor:pointer}.rep button[type=submit]:disabled{opacity:.6}
.rep .as{font-size:12px;color:var(--mute);overflow-wrap:anywhere}
.terms{display:flex!important;align-items:center;gap:8px;min-height:44px;font-size:14px;font-weight:400!important;margin:0!important;cursor:pointer}.terms input{width:22px!important;height:22px;flex:none;margin:0;accent-color:var(--green)}.terms a{color:var(--link,var(--green))}.terms.miss:not(:has(:checked)){color:var(--no)}
/* posts */
.ri{padding:10px 0 4px;border-top:1px solid var(--line);font-size:14px;overflow-wrap:anywhere}.rl .ri:first-child{border-top:0}
.ri .top{display:flex;flex-wrap:wrap;gap:0 8px;align-items:center}.ri b.ok{color:var(--yes)}.ri b.warn{color:light-dark(#a85d00,#f0a445)}.ri b.bad{color:var(--no)}
.ri .who{font-size:13px;color:var(--mute)}.ri .who b{color:var(--ink);font-weight:600}
.ri .txt{margin-top:3px;white-space:pre-wrap}
.ri .tg{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px}.ri .tg span,.cred{font-size:12px;border-radius:6px;padding:1px 7px;background:var(--green2);color:var(--ink)}.ri .tg .w{background:color-mix(in srgb,var(--part) 24%,transparent)}
.cred{display:inline-block;margin-right:4px}
.ri .rp{display:flex;gap:6px;margin-top:6px}.ri .rp button{width:64px;height:64px;min-height:0;padding:0;border:0;border-radius:8px;overflow:hidden;background:var(--line);flex:none}.ri .rp img{width:100%;height:100%;object-fit:cover;display:block}
.ri.mine{background:color-mix(in srgb,var(--yes) 7%,transparent);border-radius:10px;padding-left:10px;padding-right:10px}
.rep details{font-size:14px}.rep summary{min-height:44px;display:flex;align-items:center;font-weight:600;color:var(--link,var(--green));cursor:pointer}
.rep details form{display:grid;gap:8px;padding-bottom:8px}.rep .opts{display:flex;flex-wrap:wrap;gap:6px}
/* fence facts */
.warnb{display:flex;gap:10px;background:color-mix(in srgb,var(--part) 16%,transparent);border-left:4px solid var(--part);border-radius:8px;padding:9px 11px;font-size:14px;margin-bottom:8px}.warnb svg{flex:none;width:20px;height:20px;color:light-dark(#a85d00,#f0a445);margin-top:1px}.warnb .linkbtn{display:block}
.conf{display:flex;gap:6px;align-items:flex-start;font-size:14px;margin-bottom:6px}.conf svg{flex:none;width:18px;height:18px;color:var(--yes);margin-top:2px}
.fq{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center}.fq .q{font:600 14px Inter,sans-serif;margin-right:auto}
.fa{display:flex;gap:6px}.fa button{min-height:44px;padding:6px 14px;border:1px solid var(--line);border-radius:999px;background:var(--panel);color:var(--ink);font:600 14px Inter,sans-serif;cursor:pointer}.fa button[aria-pressed=true]{background:var(--green);border-color:var(--green);color:#fff}
.au-box.scroll{max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow:auto;box-sizing:border-box}
.why{display:grid;margin-top:8px}.au-box .why label{display:flex;align-items:center;gap:10px;min-height:44px;margin:0;font-weight:400;font-size:15px;border-bottom:1px solid var(--line,#ddd);cursor:pointer}.au-box .why input{width:20px;height:20px;margin:0;accent-color:var(--green)}
`;
document.head.append(st);
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.9 6 6.5.9-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.1 1.1-6.5L2.6 9.5l6.5-.9z"/></svg>';
const SHIELD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l8 3v6c0 5-3.4 8.7-8 10-4.6-1.3-8-5-8-10v-6z"/></svg>';
const WARN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg>';
const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>';
const starRow = n => `<span class="sr" role="img" aria-label="${n} out of 5 stars">${[1, 2, 3, 4, 5].map(i => STAR.replace('<svg', `<svg fill="currentColor"${i > n ? ' class="off"' : ''}`)).join('')}</span>`;
const day = t => { const d = new Date(t); return d.toLocaleDateString('en-GB', d.getFullYear() === new Date().getFullYear() || Date.now() - d < 300 * DAY ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }); };
const uniq = () => 'n' + Math.random().toString(36).slice(2, 9);

// ---------- credit beside names ----------
const CRED = {};
async function credits(ids) {
  const want = [...new Set(ids)].filter(x => x && !(x in CRED));
  if (NEW && want.length) {
    const { data } = await sb.rpc('contributor_stats', { ids: want });
    for (const r of data || []) CRED[r.user_id] = r;
  }
  return CRED;
}
const credHtml = c => !c ? '' : (c.places_checked ? `<span class="cred">${c.places_checked} place${c.places_checked === 1 ? '' : 's'} checked</span>` : '') + (c.first_confirms ? `<span class="cred" title="First to confirm the fence at ${c.first_confirms} place${c.first_confirms === 1 ? '' : 's'}">First to confirm</span>` : '');

// ---------- the review form ----------
const WORD = ['', 'Poor', 'Not great', 'OK', 'Good', 'Great'];
const SWORD = ['', 'Not secure', 'Some gaps', 'OK', 'Secure', 'Very secure'];
const rating = (cls, name, label, icon, unit) => `<div class="vr ${cls}" role="radiogroup" aria-label="${label}">${[1, 2, 3, 4, 5].map(i => `<label><input type="radio" name="${name}" value="${i}" aria-label="${i} ${i === 1 ? unit : unit + 's'}">${icon}</label>`).join('')}<span class="word" aria-hidden="true"></span></div>`;
function visitHtml(open, edit) {
  const a = uniq(), b = uniq(), skip = open ? ['secure', 'fence_gap', 'gate_broken'] : [];
  return `<form class="visit" novalidate>${edit ? '' : '<div class="vq">Been here? Rate it</div>'}${rating('stars', a, 'Your star rating', STAR, 'star')}
    <div class="vmore" hidden>
      ${open ? '' : `<div><div class="lab">How secure is it for your dog?</div>${rating('shd', b, 'Secure rating', SHIELD, 'shield')}</div>`}
      <div><div class="lab">Anything to mention?</div><div class="vtags">${Object.entries(TAGS).filter(([k]) => !skip.includes(k)).map(([k, l]) => `<label><input type="checkbox" value="${k}">${l}</label>`).join('')}</div></div>
      <textarea maxlength="500" placeholder="Say more (optional, no links)" aria-label="Your review"></textarea>
      ${edit ? '' : '<div class="vph"><label><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h3l2-3h6l2 3h3v13H4z"/><circle cx="12" cy="13" r="4"/></svg>Add photos<input type="file" accept="image/*" multiple></label><span class="prev"></span></div>'}
      <input type="text" class="nick" maxlength="40" placeholder="Your name (optional)" aria-label="Your name">
      <input class="hp" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">
      ${edit ? '' : TERMS.row()}
      <div class="vgo"><button type="submit">${edit ? 'Save changes' : 'Post'}</button>${edit ? '<button type="button" class="linkbtn cancel">Cancel</button>' : '<button type="button" class="linkbtn clear">Clear</button>'}<span class="msg" role="status"></span></div>
      ${edit ? '' : '<div class="as"></div>'}
    </div></form>`;
}
const val = (f, sel) => { const x = f.querySelector(sel + ' input:checked'); return x ? +x.value : null; };
const readVisit = f => ({
  stars: val(f, '.stars'), secure: val(f, '.shd'),
  tags: [...f.querySelectorAll('.vtags input:checked')].map(x => x.value),
  comment: f.querySelector('textarea').value.trim() || null, nickname: f.querySelector('.nick').value.trim() || null
});
function paint(f) {
  for (const [sel, words] of [['.stars', WORD], ['.shd', SWORD]]) {
    const g = f.querySelector(sel); if (!g) continue;
    const n = val(f, sel) || 0;
    g.querySelectorAll('label').forEach((l, i) => l.classList.toggle('on', i < n));
    g.querySelector('.word').textContent = words[n];
  }
  const more = f.querySelector('.vmore'), show = !!val(f, '.stars');
  if (show && more.hidden) { more.hidden = false; upd(); }
}
function fillVisit(f, v) {
  for (const [sel, n] of [['.stars', v.stars], ['.shd', v.secure]]) { const x = n && f.querySelector(`${sel} input[value="${+n}"]`); if (x) x.checked = true; }
  f.querySelectorAll('.vtags input').forEach(x => { x.checked = (v.tags || []).includes(x.value); });
  f.querySelector('textarea').value = v.comment || '';
  f.querySelector('.nick').value = v.nickname || '';
  paint(f);
}
function wireVisit(f) {
  f.addEventListener('change', () => setTimeout(() => paint(f)));
  // tapping the chosen shield again takes the optional secure rating back
  f.querySelector('.shd')?.addEventListener('pointerdown', e => { const x = e.target.closest('label')?.querySelector('input'); f._was = x?.checked ? x : null; });
  f.querySelector('.shd')?.addEventListener('click', e => { if (e.target === f._was) { e.target.checked = false; f._was = null; e.target.dispatchEvent(new Event('change', { bubbles: true })); } });
}

function mountVisit(el, id) {
  const box = el.querySelector('.vbox'), open = isOpen(placeOf(id));
  box.innerHTML = visitHtml(open);
  const f = box.querySelector('form'), m = f.querySelector('.vgo .msg'), inp = f.querySelector('input[type=file]');
  let files = [];
  wireVisit(f);
  f.querySelector('.nick').value = localStorage.getItem(NICK) || '';
  const save = more => {
    const v = readVisit(f);
    if (!v.stars) return;
    jset(DRAFT, { id, ...v, agreed: TERMS.ticked(f), photos: files.length, at: Date.now(), ...more });
  };
  const d = getDraft();
  if (d && d.id === id) {
    fillVisit(f, d);
    if (d.agreed) f.querySelector('.terms input').checked = true;
    if (d.photos) m.textContent = 'Your review is as you left it. Please choose the photos again.';
  }
  f.addEventListener('input', () => save());
  f.addEventListener('change', () => save());
  inp.addEventListener('change', () => {
    files = [...inp.files].filter(x => /^image\//.test(x.type) || !x.type).slice(0, 6); inp.value = '';
    f.querySelector('.prev').innerHTML = files.map(x => `<img alt="" src="${URL.createObjectURL(x)}">`).join(' ');
    save(); upd();
  });
  f.querySelector('.clear').addEventListener('click', () => setTimeout(() => { jset(DRAFT, null); mountVisit(el, id); }));
  const as = el._as = () => { const a = f.querySelector('.as'); if (a) a.innerHTML = user ? `Posting as ${esc(AUTH.email())}. Your email is not shown. <button type="button" class="linkbtn so">Sign out</button>` : 'You sign in when you post. Your review is kept.'; a?.querySelector('.so')?.addEventListener('click', () => setTimeout(() => AUTH.signOut())); };
  as();
  f.addEventListener('submit', async e => {
    e.preventDefault();
    if (f._busy) return;
    const v = readVisit(f), b = f.querySelector('[type=submit]');
    if (!v.stars) { m.textContent = 'Tap a star first.'; return; }
    if (f.querySelector('.hp').value) { m.textContent = 'Thanks!'; return; }
    f._busy = b.disabled = true; m.textContent = '';
    try {
      TERMS.check(f);
      if (!user) {
        save({ pending: true });
        const ok = await AUTH.signIn('to post your review');
        save({ pending: false });
        if (!ok) { m.textContent = 'Sign in to post. Your review is kept.'; return; }
      }
      await TERMS.record(f);
      m.textContent = 'Posting…';
      const { error } = await sb.from('reports').insert({ place_id: id, status: 'visit', ...v });
      if (error) throw error;
      if (v.nickname) localStorage.setItem(NICK, v.nickname);
      jset(DRAFT, null); delete CRED[me];
      let note = '';
      if (files.length && window.LDP_UPLOAD) {
        try {
          const r = await window.LDP_UPLOAD(id, files, null, v.nickname, t => { m.textContent = t; });
          note = r.errs[0] || (r.pending ? ' Others see your photos once they are approved.' : '');
        } catch (x) { note = ' Your photos could not be added.'; }
      }
      files = [];
      box.innerHTML = `<div class="visit done" role="status"><b>Thanks for your review.</b> ${esc(note)}<br><button type="button" class="linkbtn again">Write another</button></div>`;
      box.querySelector('.again').addEventListener('click', () => setTimeout(() => { mountVisit(el, id); upd(); }));
      await Promise.all([load(el, id), loadStats()]);
    } catch (err) { m.textContent = nice(err) || 'Could not post it. Check your connection and try again. Your review is kept.'; }
    finally { f._busy = b.disabled = false; upd(); }
  });
}

// ---------- the plain form: a problem or a comment without stars (and the only form before the database is updated) ----------
function formHtml(n, edit, open) {
  const keys = (NEW ? ['gate_broken', 'not_fenced', 'closed', 'fixed', 'fenced', 'still_there', 'other'] : ['still_there', 'fenced', 'gate_broken', 'not_fenced', 'closed', 'other']).filter(k => !open || !/fenced|gate/.test(k));
  return `<div class="opts">${keys.map(k => `<label><input type="radio" name="${n}" value="${k}">${esc(ST[k][0])}</label>`).join('')}</div><textarea maxlength="500" placeholder="Your comment, or what you found (no links)" aria-label="Comment"></textarea><input type="text" class="nick" maxlength="40" placeholder="Your name (optional)" aria-label="Your name"><input class="hp" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">${edit ? '' : TERMS.row()}<div class="vgo"><button type="submit">Post</button><span class="msg" role="status"></span></div>`;
}
const readForm = f => ({
  status: f.querySelector('input[type=radio]:checked')?.value || (f.querySelector('textarea').value.trim() ? 'comment' : ''),
  comment: f.querySelector('textarea').value.trim() || null,
  nickname: f.querySelector('input.nick').value.trim() || null
});

// ---------- the list of posts ----------
const COLS = 'id,status,comment,nickname,created_at,updated_at,user_id';
const FIRST = 3; // posts shown before "Show all"
async function load(el, id) {
  const l = el.querySelector('.rl');
  if (!l) return;
  const { data: { session } } = await sb.auth.getSession();
  setUser(session);
  const { data, error } = await sb.from('reports')
    .select(NEW ? COLS + ',stars,secure,tags' : COLS)
    .eq('place_id', id).order('created_at', { ascending: false }).limit(50);
  if (error) { l.innerHTML = '<div class="msg">Reviews could not be loaded. Check your connection. <button type="button" class="linkbtn retry">Try again</button></div>'; l.querySelector('.retry').addEventListener('click', () => setTimeout(() => { l.innerHTML = '<div class="msg">Loading…</div>'; load(el, id); })); upd(); return; }
  el._rows = data;
  drawRows(el);
  if (NEW) { await credits(data.map(r => r.user_id)); if (el.isConnected && !el.querySelector('.rl form, .rl .sure')) drawRows(el); }
}
function drawRows(el) {
  const l = el.querySelector('.rl'), all = el._rows || [], rows = all.filter(r => !HIDDEN.has(r.user_id)), off = all.length - rows.length;
  const show = el._all ? rows : rows.slice(0, FIRST);
  l.innerHTML = (show.map(x => {
    const s = ST[x.status] || ST.other, mine = !!me && x.user_id === me, plain = x.status === 'comment' || x.status === 'visit';
    const head = (x.stars ? starRow(x.stars) : '') + (plain ? '' : `<b class="${s[1]}">${esc(s[0])}</b>`) + (x.secure ? `<span class="msg">Secure ${+x.secure}/5</span>` : '');
    return `<div class="ri${mine ? ' mine' : ''}" data-rid="${+x.id}">${head ? `<div class="top">${head}</div>` : ''}
      <div class="who">${x.nickname ? `<b>${esc(x.nickname)}</b> · ` : ''}${esc(ago(x.created_at))}${x.updated_at ? ' · edited' : ''}${mine ? ' · yours' : ''}</div>${x.user_id && CRED[x.user_id] ? `<div>${credHtml(CRED[x.user_id])}</div>` : ''}
      ${x.comment ? `<div class="txt">${esc(x.comment)}</div>` : ''}${x.tags?.length ? `<div class="tg">${x.tags.filter(t => TAGS[t]).map(t => `<span${/gap|broken/.test(t) ? ' class="w"' : ''}>${TAGS[t]}</span>`).join('')}</div>` : ''}<div class="rp" hidden></div>
      <div class="acts">${mine ? `${user ? '<button type="button" class="ed">Edit</button>' : ''}<button type="button" class="del">Delete</button>` : NEW ? `<button type="button" class="quiet flag">Report</button>${x.user_id ? `<button type="button" class="quiet hideu">Hide this person's posts</button>` : ''}` : ''}</div></div>`;
  }).join('') || `<div class="msg">${NEW ? 'No reviews yet. Been here recently? Tell others what you found.' : 'No comments yet. Been here recently? Tell others what you found.'}</div>`)
    + (rows.length > show.length ? `<button type="button" class="linkbtn all">Show all ${rows.length}</button>` : '')
    + (off ? `<div class="msg">${off} post${off > 1 ? 's' : ''} by people you've hidden.</div>` : '');
  drawPhotos(el); upd();
}
// photos someone added within half an hour of their review sit beside it
function drawPhotos(el) {
  const ph = window.LDP_PHOTOS?.(el.dataset.id) || [], rows = el._rows || [];
  el.querySelectorAll('.ri[data-rid] .rp').forEach(b => { b.innerHTML = ''; b.hidden = true; });
  for (const p of ph) {
    const t = +new Date(p.created_at);
    const r = p.user_id && rows.filter(x => x.user_id === p.user_id).map(x => [x, t - new Date(x.created_at)]).filter(([, dt]) => dt > -6e4 && dt < 18e5).sort((a, b) => a[1] - b[1])[0]?.[0];
    const b = r && el.querySelector(`.ri[data-rid="${+r.id}"] .rp`);
    if (!b || b.children.length >= 4) continue;
    b.hidden = false;
    b.insertAdjacentHTML('beforeend', `<button type="button" class="ph1" data-pid="${+p.id}" aria-label="Open photo"><img src="${PUB + esc(p.path.replace(/\.jpg$/, '.t.jpg'))}" alt="" loading="lazy"></button>`);
  }
}
addEventListener('ldpphotos', e => { for (const el of LIVE) if (el.isConnected && el.dataset.id === e.detail.id && el._rows) { drawPhotos(el); upd(); } });

function avgHtml(id) {
  const s = STATS[id] || NONE, n = s.reviews, open = isOpen(placeOf(id));
  if (!n) return '';
  if (s.stars == null) return `<div class="msg">${n} rating${n === 1 ? '' : 's'} so far. The average shows from 3.</div>`;
  return `<div class="avg"><span><b>${s.stars.toFixed(1)}</b>${starRow(Math.round(s.stars))} <span class="msg">${n} ratings</span></span>${s.secure != null && !open ? `<span>Secure <strong>${s.secure.toFixed(1)}</strong>/5</span>` : ''}</div>`;
}

function editRow(el, id, row) {
  const box = el.querySelector(`.ri[data-rid="${row.id}"]`), visit = NEW && (row.status === 'visit' || row.stars);
  box.innerHTML = visit ? visitHtml(isOpen(placeOf(id)), true) : `<form class="ef">${formHtml(uniq(), true, isOpen(placeOf(id)))}</form>`;
  const f = box.querySelector('form'), m = f.querySelector('.vgo .msg'), b = f.querySelector('button[type=submit]');
  if (visit) { wireVisit(f); fillVisit(f, row); }
  else {
    const r = f.querySelector(`input[value="${row.status}"]`); if (r) r.checked = true;
    f.querySelector('textarea').value = row.comment || ''; f.querySelector('input.nick').value = row.nickname || '';
    b.textContent = 'Save changes'; b.insertAdjacentHTML('afterend', '<button type="button" class="linkbtn cancel">Cancel</button>');
  }
  f.querySelector('.cancel').addEventListener('click', () => setTimeout(() => drawRows(el)));
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const v = visit ? readVisit(f) : readForm(f);
    if (!visit && !v.status) { m.textContent = 'Write a comment or pick what you found.'; return; }
    b.disabled = true; m.textContent = 'Saving…';
    const { data, error } = await sb.from('reports').update(v).eq('id', row.id).select('id');
    b.disabled = false;
    if (error || !data?.length) { m.textContent = nice(error) || 'Could not save. You can only edit your own reports.'; return; }
    load(el, id); if (NEW) loadStats();
  });
  upd();
}

function askDelete(el, id, row) {
  const acts = el.querySelector(`.ri[data-rid="${row.id}"] .acts`);
  acts.innerHTML = '<span class="msg sure">Delete this?</span><button type="button" class="del yes">Delete</button><button type="button" class="no">Keep</button>';
  acts.querySelector('.no').addEventListener('click', () => setTimeout(() => drawRows(el)));
  acts.querySelector('.yes').addEventListener('click', async () => {
    await new Promise(r => setTimeout(r));
    acts.innerHTML = '<span class="msg sure">Deleting…</span>';
    const { data, error } = await sb.from('reports').delete().eq('id', row.id).select('id');
    if (error || !data?.length) { acts.innerHTML = '<span class="msg">Could not delete it. Try again later.</span>'; return; }
    delete CRED[me]; load(el, id); if (NEW) loadStats();
  });
}

async function mount(el) {
  const id = el.dataset.id;
  if (el.dataset.ready) return;
  el.dataset.ready = 1;
  el.innerHTML = '<h4>Reviews and reports</h4><div class="msg">Loading…</div>';
  await READY;
  if (!el.isConnected) { delete el.dataset.ready; return; }
  const open = isOpen(placeOf(id));
  el.innerHTML = `<h4>${NEW ? 'Reviews and reports' : 'Comments and reports'}</h4>${NEW ? `<div class="av">${avgHtml(id)}</div><div class="vbox"></div>` : ''}<div class="rl"><div class="msg">Loading…</div></div><details class="plain"><summary>${NEW ? 'Report a problem, or just comment' : 'Add a comment or report'}</summary><div class="gate msg"></div><form>${formHtml(uniq(), false, open)}</form></details>`;
  if (NEW) { mountVisit(el, id); TERMS.load(); }
  el.querySelector('details').addEventListener('toggle', () => upd());
  const gate = () => {
    const g = el.querySelector('.gate');
    g.innerHTML = user ? `Posting as ${esc(AUTH.email())}. <button type="button" class="linkbtn so">Sign out</button>` : 'You sign in when you post. Anyone can read without signing in.';
    // change the popup after the click finishes, or Leaflet closes it
    g.querySelector('.so')?.addEventListener('click', () => setTimeout(() => AUTH.signOut()));
    el._as?.(); upd();
  };
  el._gate = gate; gate(); LIVE.add(el);
  const f = el.querySelector('details form'), m = f.querySelector('.vgo .msg');
  f.querySelector('input.nick').value = localStorage.getItem(NICK) || '';
  el.querySelector('.rl').addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    // change the DOM after the click finishes, or Leaflet treats it as a map click and closes the popup
    if (btn.classList.contains('all')) { setTimeout(() => { el._all = true; drawRows(el); }); return; }
    if (btn.classList.contains('ph1')) { setTimeout(() => window.LDP_OPENPHOTO?.(id, +btn.dataset.pid)); return; }
    const row = (el._rows || []).find(r => String(r.id) === btn.closest('.ri')?.dataset.rid); if (!row) return;
    if (btn.classList.contains('ed')) setTimeout(() => editRow(el, id, row));
    else if (btn.classList.contains('flag')) setTimeout(() => flag('report', row.id));
    else if (btn.classList.contains('hideu')) setTimeout(() => HIDDEN.add(row.user_id, row.nickname));
    else if (btn.classList.contains('del') && !btn.classList.contains('yes')) setTimeout(() => askDelete(el, id, row));
  });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const v = readForm(f);
    if (!v.status) { m.textContent = 'Write a comment or pick what you found.'; return; }
    if (f.querySelector('.hp').value) { m.textContent = 'Thanks!'; return; }
    const b = f.querySelector('button[type=submit]');
    b.disabled = true; m.textContent = '';
    try {
      TERMS.check(f);
      if (!(await AUTH.signIn('to post a comment or report'))) { m.textContent = 'Sign in to post.'; return; }
      await TERMS.record(f);
      m.textContent = 'Posting…';
      const { error } = await sb.from('reports').insert({ place_id: id, ...v });
      if (error) throw error;
      if (v.nickname) localStorage.setItem(NICK, v.nickname);
      f.reset(); f.querySelector('input.nick').value = localStorage.getItem(NICK) || '';
      f.closest('details').open = false; m.textContent = ''; delete CRED[me];
      await Promise.all([load(el, id), NEW && loadStats()]);
    } catch (err) { m.textContent = nice(err) || 'Could not post your report.'; }
    finally { b.disabled = false; upd(); }
  });
  load(el, id);
}

// ---------- fence facts: live warning, who confirmed, and the question ----------
const SAID = { gate_broken: 'a broken gate or fence', fence_gap: 'a gap in the fence', not_fenced: 'that it is not fully fenced', closed: 'that it is closed' };
const answers = {}; // my own answers this visit: {uid|place: 'yes'}
async function mountFacts(el) {
  const id = el.dataset.id;
  if (el.dataset.ready) return;
  el.dataset.ready = 1;
  await READY;
  if (!NEW || !el.isConnected) return;
  LIVEF.add(el);
  drawFacts(el);
  myAnswer(el);
}
async function myAnswer(el) {
  const id = el.dataset.id, k = me + '|' + id;
  if (!user || k in answers) return;
  const { data, error } = await sb.from('fact_checks').select('answer').eq('place_id', id).eq('user_id', me).limit(1);
  if (error) return;
  answers[k] = data[0]?.answer || null;
  if (el.isConnected && data[0]) drawFacts(el);
}
function drawFacts(el, note) {
  const id = el.dataset.id, d = placeOf(id), s = STATS[id] || NONE, mine = answers[me + '|' + id];
  const ask = d && !isOpen(d) && ['yes', 'likely', 'unknown', 'partial'].includes(d.enclosed);
  const still = d && (d.enclosed === 'yes' || d.enclosed === 'likely');
  el.innerHTML = (s.warning && SAID[s.warning] ? `<div class="warnb">${WARN}<div>A visitor reported ${SAID[s.warning]} on ${esc(day(s.warning_at))}. Not yet fixed.${s.warning === 'not_fenced' ? '' : `<button type="button" class="linkbtn fixd">${s.warning === 'closed' ? 'It is open again' : "I've been, it's fixed"}</button>`}</div></div>` : '')
    + (ask && s.confirms ? `<div class="conf">${TICK}<span>Confirmed fenced by ${s.confirms} visitor${s.confirms === 1 ? '' : 's'}, ${s.confirms === 1 ? '' : 'last '}on ${esc(day(s.last_confirmed))}</span></div>` : '')
    + (ask ? `<div class="fq"><span class="q" id="fq_q">${still ? 'Is it still fully fenced?' : 'Is it fully fenced?'}</span><div class="fa" role="group" aria-labelledby="fq_q">${[['yes', 'Yes'], ['no', 'No'], ['unsure', 'Not sure']].map(([v, l]) => `<button type="button" data-ans="${v}" aria-pressed="${mine === v}">${l}</button>`).join('')}</div></div>` : '')
    + (ask || s.warning ? `<div class="msg st" role="status">${esc(note || '')}</div>` : '');
  el.querySelectorAll('[data-ans]').forEach(b => b.addEventListener('click', () => setTimeout(() => answer(el, id, b.dataset.ans))));
  el.querySelector('.fixd')?.addEventListener('click', () => setTimeout(() => fixed(el, id)));
  upd();
}
async function putAnswer(id, a) {
  const { error } = await sb.from('fact_checks').upsert({ user_id: me, place_id: id, answer: a }, { onConflict: 'user_id,place_id' });
  if (error) throw error;
  answers[me + '|' + id] = a; delete CRED[me];
}
async function answer(el, id, a) {
  const s = el.querySelector('.st'), bs = el.querySelectorAll('[data-ans]');
  bs.forEach(b => { b.disabled = true; });
  try {
    if (!user) {
      jset(FACT, { id, answer: a, at: Date.now() }); // finished on return if signing in leaves the page
      const ok = await AUTH.signIn('to answer');
      jset(FACT, null);
      if (!ok) { s.textContent = 'Sign in to answer.'; return; }
    }
    s.textContent = 'Saving…';
    await putAnswer(id, a); await loadStats();
    drawFacts(el, a === 'no' ? 'Thanks. Others now see a warning.' : a === 'yes' ? 'Thanks for checking.' : 'Thanks.');
  } catch (e) { s.textContent = nice(e) || 'Could not save your answer. Check your connection and try again.'; }
  finally { bs.forEach(b => { b.disabled = false; }); upd(); }
}
async function fixed(el, id) {
  const s = el.querySelector('.st'), b = el.querySelector('.fixd');
  b.disabled = true;
  try {
    if (!(await AUTH.signIn('to say it is fixed'))) { s.textContent = 'Sign in to say it is fixed.'; return; }
    const { error } = await sb.from('reports').insert({ place_id: id, status: 'fixed', nickname: localStorage.getItem(NICK) || null });
    if (error) throw error;
    await loadStats(); drawFacts(el, 'Thanks. The warning is gone.');
    for (const r of LIVE) if (r.isConnected && r.dataset.id === id) load(r, id);
  } catch (e) { s.textContent = nice(e) || 'Could not save it. Check your connection and try again.'; }
  finally { b.disabled = false; upd(); }
}

// ---------- after signing in through Google or the app's browser tab: carry on where the person was ----------
let resumed = false;
async function resume() {
  if (resumed || !window.DOGMAP || !(await READY)) return;
  const fact = jget(FACT), d = getDraft(), fresh = x => x && Date.now() - x.at < 36e5;
  if (dialog || !(user || RETURNED)) return; // the sign-in box is still open on this page and carries on by itself
  const go = async id => { await PLACES; if (document.querySelector(`.rep[data-id="${CSS.escape(id)}"][data-ready]`)) return true; return window.DOGMAP.open(id); };
  if (fresh(fact) && user) {
    resumed = true; jset(FACT, null);
    try { await putAnswer(fact.id, fact.answer); await loadStats(); window.DOGMAP.toast('Thanks. Your answer is saved.'); } catch (e) { window.DOGMAP.toast(nice(e) || 'Could not save your answer. Please try again.'); }
    await go(fact.id);
  } else if (fresh(d) && d.pending) {
    resumed = true; jset(DRAFT, { ...d, pending: false });
    if (!(await go(d.id))) return;
    window.DOGMAP.toast(user ? 'Signed in. Check your review and tap Post.' : 'Your review is kept. Tap Post to try again.', 5000);
    for (let i = 0; i < 40; i++) { // once the details are open, bring the form into view
      await new Promise(r => setTimeout(r, 150));
      const f = document.querySelector(`.rep[data-id="${CSS.escape(d.id)}"] .visit`);
      if (f) { setTimeout(() => f.scrollIntoView({ block: 'start' }), 400); break; }
    }
  }
}
const PLACES = new Promise(r => { addEventListener('ldpplaces', r, { once: true }); setTimeout(r, 4000); });

let upd = () => {};
addEventListener('represize', () => upd());
const LIVE = new Set(), LIVEF = new Set(); // what is on screen now, refreshed when someone signs in or out
const each = (set, fn) => { for (const el of set) { if (!el.isConnected) set.delete(el); else fn(el); } };
addEventListener('ldpauth', () => {
  each(LIVE, el => { el._gate(); load(el, el.dataset.id); });
  each(LIVEF, el => { drawFacts(el); myAnswer(el); });
  if (NEW) TERMS.load();
  resume();
});
addEventListener('ldphidden', () => each(LIVE, el => { if (el._rows) drawRows(el); }));
addEventListener('ldpstats', () => {
  each(LIVE, el => { const a = el.querySelector('.av'); if (a) a.innerHTML = avgHtml(el.dataset.id); });
  each(LIVEF, el => { if (!el.querySelector('[data-ans]:disabled')) drawFacts(el); });
});
addEventListener('placepopup', e => {
  upd = e.detail.update || (() => {});
  const el = e.detail.el, r = el?.querySelector('.rep[data-id]'), f = el?.querySelector('.facts[data-id]');
  if (f) mountFacts(f);
  if (r) mount(r);
});
// a shared link can open the details before this file or community.js has loaded: each announces them again
const announce = window.LDP_POSTS.announce = () => {
  const box = document.querySelector('.rep[data-id]')?.closest('.leaflet-popup, #sheet'), p = window.DOGMAP?.map._popup;
  if (box) dispatchEvent(new CustomEvent('placepopup', { detail: { el: box, update: box.id === 'sheet' || !p ? () => {} : () => { p._updateLayout(); p._updatePosition(); p._adjustPan?.(); } } }));
};
announce();
READY.then(ok => { if (ok) { TERMS.load(); sb.auth.getSession().then(({ data }) => { setUser(data.session); resume(); }); } });
})();
