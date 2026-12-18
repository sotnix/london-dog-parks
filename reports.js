// Visitor reports shown in each place's popup.
// Needs vendor/supabase.js and reports-config.js with
// window.REPORTS = {url: 'https://xxxx.supabase.co', key: '<publishable key>'}.
// Anyone can read. Posting a report or comment, adding a photo or adding a place needs
// sign-in with an email code (Supabase passwordless email; the code is {{ .Token }} in the
// Magic Link email template). window.LDP_AUTH is shared with community.js.
(() => {
const C = window.REPORTS;
if (!C || !C.url || !C.key || !window.supabase) return;
const sb = window.supabase.createClient(C.url, C.key, {
  // on the website the email's sign-in link also works; the app uses the code
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: !window.IS_APP, storageKey: 'ldp-auth' }
});
window.REPORTS_CLIENT = sb;

const ST = {
  still_there: ['Still there', 'ok'], fenced: ['Fully fenced', 'ok'], gate_broken: ['Gate or fence broken', 'warn'],
  not_fenced: ['Not fenced', 'bad'], closed: ['Closed or gone', 'bad'], other: ['Other', ''], comment: ['Comment', '']
};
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

const st = document.createElement('style');
st.textContent = `.rep{border-top:1px solid var(--line);margin-top:8px;padding-top:8px}.rep h4{margin:0 0 4px;font:600 13px Inter,sans-serif}.rep .rl{max-height:170px;overflow:auto;font-size:13px}.rep .ri{padding:4px 0;border-bottom:1px dashed var(--line)}.rep .ri b.ok{color:var(--yes)}.rep .ri b.warn{color:var(--part)}.rep .ri b.bad{color:var(--no)}.rep .mine{background:color-mix(in srgb,var(--green) 8%,transparent);border-radius:6px;padding:4px 6px}.rep .acts{display:flex;gap:16px;margin-top:2px}.rep .acts button,.rep .linkbtn{min-height:36px!important}.rep summary{min-height:44px;display:flex;align-items:center}.rep .acts button,.rep .linkbtn{background:none;border:0;padding:0;min-height:0;margin:0;color:var(--green);font:600 12px Inter,sans-serif;cursor:pointer;text-decoration:underline}.rep .acts button.del{color:var(--no)}.rep .opts{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}.rep .opts label{border:1px solid var(--line);border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer;min-height:40px;display:inline-flex;align-items:center}.rep .opts input{position:absolute;opacity:0}.rep .opts label:has(input:checked){background:var(--green);color:#fff;border-color:var(--green)}.rep textarea,.rep input[type=text]{width:100%;font:14px Inter,sans-serif;border:1px solid var(--line);border-radius:6px;padding:6px;background:var(--bg);color:var(--ink);margin-top:4px}.rep textarea{min-height:54px}.rep .hp{position:absolute;left:-9999px}.rep form button[type=submit]{min-height:44px;padding:6px 18px;margin-top:6px;background:var(--green);color:#fff;border:0}.rep .msg{font-size:12px;color:var(--mute)}`;
document.head.append(st);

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
let dialog = null;
function signIn(why) {
  if (user) return Promise.resolve(true);
  if (dialog) return dialog;
  return (dialog = new Promise(done => {
    const w = document.createElement('div'); w.className = 'au';
    w.innerHTML = `<form class="au-box" role="dialog" aria-modal="true" aria-labelledby="au_t" novalidate>
      <h2 id="au_t">Sign in ${esc(why || 'to post')}</h2>
      <div class="msg">Anyone can look at the map. To post, sign in with your email. We email you a code, so there is no password. Your email is never shown to others.</div>
      <div class="s1"><label for="au_e">Email</label><input id="au_e" type="email" autocomplete="email" inputmode="email" maxlength="200" required value="${esc(localStorage.getItem(LAST) || '')}">
        <div class="row"><button type="submit" class="au-go">Email me a code</button><button type="button" class="linkbtn cx">Cancel</button></div></div>
      <div class="s2" hidden><div class="sent"></div><label for="au_c">Code</label><input id="au_c" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10" pattern="[0-9]*">
        <div class="row"><button type="button" class="au-go ok">Sign in</button><button type="button" class="linkbtn again">Send a new code</button><button type="button" class="linkbtn other">Use a different email</button><button type="button" class="linkbtn cx">Cancel</button></div></div>
      <div class="msg st" role="status"></div></form>`;
    document.body.append(w);
    const f = w.querySelector('form'), st = f.querySelector('.st'), $e = f.querySelector('#au_e'), $c = f.querySelector('#au_c');
    let email = '', step = 1;
    const finish = ok => { if (!w.isConnected) return; w.remove(); dialog = null; window.DOGMAP?.overlayClosed('signin'); done(ok); };
    window.DOGMAP?.overlay('signin', () => finish(false));
    f.querySelectorAll('.cx').forEach(b => b.addEventListener('click', () => finish(false)));
    w.addEventListener('click', e => { if (e.target === w) finish(false); });
    const show = n => { step = n; f.querySelector('.s1').hidden = n !== 1; f.querySelector('.s2').hidden = n !== 2; setTimeout(() => (n === 1 ? $e : $c).focus(), 30); };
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
.au-box .linkbtn,.rep .gate .linkbtn{background:none;border:0;padding:0;min-height:36px;color:var(--green);font:600 13px Inter,sans-serif;text-decoration:underline;cursor:pointer}
.au-go{min-height:44px;padding:6px 18px;background:var(--green,#2e7d4f)!important;color:#fff!important;border:0;border-radius:999px;font:600 14px Inter,sans-serif;cursor:pointer}`;
document.head.append(ast);

function formHtml(n) {
  return `<div class="opts">${Object.entries(ST).filter(([k]) => k !== 'comment').map(([k, [l]]) => `<label><input type="radio" name="${n}" value="${k}">${esc(l)}</label>`).join('')}</div><textarea maxlength="500" placeholder="Your comment, or what you found (no links)" aria-label="Comment"></textarea><input type="text" class="nick" maxlength="40" placeholder="Your name (optional)" aria-label="Your name"><input class="hp" type="text" tabindex="-1" autocomplete="off" aria-hidden="true"><button type="submit">Post</button> <span class="msg"></span>`;
}
const readForm = f => ({
  status: f.querySelector('input[type=radio]:checked')?.value || (f.querySelector('textarea').value.trim() ? 'comment' : ''),
  comment: f.querySelector('textarea').value.trim() || null,
  nickname: f.querySelector('input.nick').value.trim() || null
});

async function load(el, id) {
  const l = el.querySelector('.rl');
  if (!l.children.length) l.textContent = 'Loading reports…';
  const { data: { session } } = await sb.auth.getSession();
  setUser(session);
  const { data: a, error } = await sb.from('reports')
    .select('id,status,comment,nickname,created_at,updated_at,user_id')
    .eq('place_id', id).order('created_at', { ascending: false }).limit(30);
  if (error) { l.innerHTML = '<div class="msg">Reports could not be loaded. Check your connection. <button type="button" class="linkbtn retry">Try again</button></div>'; l.querySelector('.retry').addEventListener('click', () => { l.textContent = 'Loading reports…'; load(el, id); }); upd(); return; }
  el._rows = a;
  l.innerHTML = a.length ? a.map(x => {
    const s = ST[x.status] || ST.other, mine = me && x.user_id === me;
    const lab = x.status === 'comment' ? '' : `<b class="${s[1]}">${esc(s[0])}</b> · `;
    return `<div class="ri${mine ? ' mine' : ''}" data-rid="${x.id}">${lab}<span class="msg">${esc(ago(x.created_at))}${x.updated_at ? ' · edited' : ''}${x.nickname ? ' · ' + esc(x.nickname) : ''}${mine ? ' · yours' : ''}</span>${x.comment ? `<div>${esc(x.comment)}</div>` : ''}${mine ? `<div class="acts">${user ? '<button type="button" class="ed">Edit</button>' : ''}<button type="button" class="del">Delete</button></div>` : ''}</div>`;
  }).join('') : '<div class="msg">No comments yet. Been here recently? Tell others what you found.</div>';
  upd();
}

function editRow(el, id, row) {
  const box = el.querySelector(`.ri[data-rid="${row.id}"]`);
  const n = 'e' + Math.random().toString(36).slice(2, 8);
  box.innerHTML = `<form>${formHtml(n)}</form>`;
  const f = box.querySelector('form'), m = f.querySelector('.msg');
  if (row.status !== 'comment') f.querySelector(`input[value="${row.status}"]`)?.click();
  f.querySelector('textarea').value = row.comment || '';
  f.querySelector('input.nick').value = row.nickname || '';
  const b = f.querySelector('button[type=submit]');
  b.textContent = 'Save changes';
  b.insertAdjacentHTML('afterend', ' <button type="button" class="linkbtn cancel">Cancel</button>');
  f.querySelector('.cancel').addEventListener('click', () => load(el, id));
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const v = readForm(f);
    if (!v.status) { m.textContent = 'Write a comment or pick what you found.'; return; }
    b.disabled = true; m.textContent = 'Saving…';
    const { data, error } = await sb.from('reports').update(v).eq('id', row.id).select('id');
    b.disabled = false;
    if (error || !data?.length) { m.textContent = nice(error) || 'Could not save. You can only edit your own reports.'; return; }
    load(el, id);
  });
  upd();
}

function askDelete(el, id, row) {
  const acts = el.querySelector(`.ri[data-rid="${row.id}"] .acts`);
  acts.innerHTML = '<span class="msg">Delete this report?</span><button type="button" class="del yes">Delete</button><button type="button" class="no">Keep</button>';
  acts.querySelector('.no').addEventListener('click', () => load(el, id));
  acts.querySelector('.yes').addEventListener('click', async () => {
    await new Promise(r => setTimeout(r));
    acts.innerHTML = '<span class="msg">Deleting…</span>';
    const { data, error } = await sb.from('reports').delete().eq('id', row.id).select('id');
    if (error || !data?.length) { acts.innerHTML = '<span class="msg">Could not delete it. Try again later.</span>'; return; }
    load(el, id);
  });
}

function mount(el) {
  const id = el.dataset.id;
  if (el.dataset.ready) return;
  el.dataset.ready = 1;
  const n = 'r' + Math.random().toString(36).slice(2, 8);
  el.innerHTML = `<h4>Comments and reports</h4><div class="rl"></div><details><summary style="cursor:pointer;margin-top:6px;font-weight:600;color:var(--link,var(--green))">Add a comment or report</summary><div class="gate"></div><form>${formHtml(n)}</form></details>`;
  el.querySelector('details').addEventListener('toggle', () => upd());
  const gate = () => {
    const ok = AUTH.signedIn(), g = el.querySelector('.gate');
    el.querySelector('details form').hidden = !ok;
    g.innerHTML = ok ? `<div class="msg">Posting as ${esc(AUTH.email())} · <button type="button" class="linkbtn so">Sign out</button></div>`
      : '<div class="msg" style="margin:6px 0">Sign in with your email to post. Anyone can read without signing in.</div><button type="button" class="au-go si">Sign in to post</button>';
    // change the popup after the click finishes, or Leaflet closes it
    g.querySelector('.so')?.addEventListener('click', () => setTimeout(() => AUTH.signOut()));
    g.querySelector('.si')?.addEventListener('click', () => setTimeout(() => AUTH.signIn('to post a comment or report')));
    upd();
  };
  el._gate = gate; gate(); LIVE.add(el);
  const f = el.querySelector('details form'), m = f.querySelector('.msg'), t0 = Date.now();
  f.querySelector('input.nick').value = localStorage.getItem(NICK) || '';
  el.querySelector('.rl').addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    const row = (el._rows || []).find(r => String(r.id) === btn.closest('.ri')?.dataset.rid); if (!row) return;
    // change the DOM after the click finishes, or Leaflet treats it as a map click and closes the popup
    if (btn.classList.contains('ed')) setTimeout(() => editRow(el, id, row));
    else if (btn.classList.contains('del') && !btn.classList.contains('yes')) setTimeout(() => askDelete(el, id, row));
  });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const v = readForm(f);
    if (!v.status) { m.textContent = 'Write a comment or pick what you found.'; return; }
    if (f.querySelector('.hp').value || Date.now() - t0 < 3000) { m.textContent = 'Thanks!'; return; }
    const b = f.querySelector('button[type=submit]');
    b.disabled = true; m.textContent = 'Posting…';
    try {
      if (!(await AUTH.signIn('to post a comment or report'))) { m.textContent = 'Sign in to post.'; return; }
      const { error } = await sb.from('reports').insert({ place_id: id, ...v });
      if (error) throw error;
      if (v.nickname) localStorage.setItem(NICK, v.nickname);
      f.reset(); f.querySelector('input.nick').value = localStorage.getItem(NICK) || '';
      f.closest('details').open = false; m.textContent = '';
      await load(el, id);
    } catch (err) { m.textContent = nice(err) || 'Could not post your report.'; }
    finally { b.disabled = false; }
  });
  load(el, id);
}

let upd = () => {};
addEventListener('represize', () => upd());
const LIVE = new Set(); // mounted comment boxes, refreshed when someone signs in or out
addEventListener('ldpauth', () => { for (const el of LIVE) { if (!el.isConnected) { LIVE.delete(el); continue; } el._gate(); load(el, el.dataset.id); } });
addEventListener('placepopup', e => {
  upd = e.detail.update || (() => {});
  const el = e.detail.el?.querySelector('.rep[data-id]');
  if (el) mount(el);
});
})();
