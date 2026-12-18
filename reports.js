// Visitor reports shown in each place's popup.
// Needs vendor/supabase.js and reports-config.js with
// window.REPORTS = {url: 'https://xxxx.supabase.co', key: '<publishable key>'}.
// Each visitor gets an invisible (anonymous) Supabase account the first time they post,
// so they can edit or delete their own reports later on the same phone or browser.
(() => {
const C = window.REPORTS;
if (!C || !C.url || !C.key || !window.supabase) return;
const sb = window.supabase.createClient(C.url, C.key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'ldp-auth' }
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

let me = null; // current user id, if this device has an account
sb.auth.getSession().then(({ data }) => { me = data.session?.user?.id || null; });
sb.auth.onAuthStateChange((_e, s) => { me = s?.user?.id || null; });

async function ensureAccount() {
  const { data } = await sb.auth.getSession();
  if (data.session) return data.session.user.id;
  const r = await sb.auth.signInAnonymously();
  if (r.error) return null; // fall back to posting without an account (can't edit later)
  return r.data.user.id;
}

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
  me = session?.user?.id || null;
  const { data: a, error } = await sb.from('reports')
    .select('id,status,comment,nickname,created_at,updated_at,user_id')
    .eq('place_id', id).order('created_at', { ascending: false }).limit(30);
  if (error) { l.innerHTML = '<div class="msg">Reports could not be loaded. Check your connection. <button type="button" class="linkbtn retry">Try again</button></div>'; l.querySelector('.retry').addEventListener('click', () => { l.textContent = 'Loading reports…'; load(el, id); }); upd(); return; }
  el._rows = a;
  l.innerHTML = a.length ? a.map(x => {
    const s = ST[x.status] || ST.other, mine = me && x.user_id === me;
    const lab = x.status === 'comment' ? '' : `<b class="${s[1]}">${esc(s[0])}</b> · `;
    return `<div class="ri${mine ? ' mine' : ''}" data-rid="${x.id}">${lab}<span class="msg">${esc(ago(x.created_at))}${x.updated_at ? ' · edited' : ''}${x.nickname ? ' · ' + esc(x.nickname) : ''}${mine ? ' · yours' : ''}</span>${x.comment ? `<div>${esc(x.comment)}</div>` : ''}${mine ? '<div class="acts"><button type="button" class="ed">Edit</button><button type="button" class="del">Delete</button></div>' : ''}</div>`;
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
    if (error || !data?.length) { m.textContent = nice(error) || 'Could not save. You can only edit reports made on this device.'; return; }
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
  el.innerHTML = `<h4>Comments and reports</h4><div class="rl"></div><details><summary style="cursor:pointer;margin-top:6px;font-weight:600;color:var(--link,var(--green))">Add a comment or report</summary><form>${formHtml(n)}</form></details>`;
  el.querySelector('details').addEventListener('toggle', () => upd());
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
      await ensureAccount();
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
addEventListener('placepopup', e => {
  upd = e.detail.update || (() => {});
  const el = e.detail.el?.querySelector('.rep[data-id]');
  if (el) mount(el);
});
})();
