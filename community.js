// Visitor contributions: add a new place, add photos to any place, edit or delete your own.
// Also: the account panel, saved places kept in step with the account, and in-page alerts about saved places.
// Needs reports.js first (it creates window.REPORTS_CLIENT) and index.html's window.DOGMAP.
// New places and photos are stored in Supabase (tables user_places and photos, bucket "photos");
// setup/supabase-community.sql decides whether they wait for an admin's approval.
(() => {
const C = window.REPORTS, sb = window.REPORTS_CLIENT, AUTH = window.LDP_AUTH, P = window.LDP_POSTS;
if (!C || !sb || !AUTH || !P) return;
const { jget, jset, terms: TERMS, hidden: HIDDEN } = P;
const PUB = C.url.replace(/\/$/, '') + '/storage/v1/object/public/photos/';
const MAXF = 6; // photos per upload
const thumbOf = p => p.replace(/\.jpg$/, '.t.jpg'); // small copy shown in the photo strip
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nice = e => { const m = (e && e.message) || ''; return m && !/violates|permission|JWT|row-level|fetch|policy|bucket|mime|payload/i.test(m) ? m : ''; };
const ago = t => (window.AGO ? window.AGO(t) : new Date(t).toLocaleDateString('en-GB'));
const NICK = 'ldp-nickname';
const FEATS = [['small_dog_safe', 'Small-dog safe fence'], ['small_dog_area', 'Separate small-dog area'], ['agility', 'Agility'], ['water', 'Water'], ['lit', 'Lit'], ['parking', 'Parking']];
const KINDS = [['public_dog_area', 'Dog area in a park'], ['private_secure_field', 'Paid secure field'], ['open_off_lead_space', 'Open off-lead space']];
const FENCE = [['yes', 'Fully fenced'], ['partial', 'Partly fenced'], ['no', 'Not fenced'], ['unknown', 'Not sure']];
const OFF = [['yes', 'Yes'], ['no', 'No'], ['unknown', 'Not sure']];
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

const st = document.createElement('style');
st.textContent = `
.desc{margin:8px 0;white-space:pre-wrap;font-size:14px}
.pho{border-top:1px solid var(--line);margin-top:8px;padding-top:8px}
.pho h4{margin:0 0 6px;font:600 13px Inter,sans-serif}
.pho .pg{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;scroll-snap-type:x proximity}
.pho .th{position:relative;flex:0 0 auto;width:96px;height:96px;padding:0;border:0;border-radius:8px;overflow:hidden;background:var(--line);min-height:0;scroll-snap-align:start}
.pho .th img{width:100%;height:100%;object-fit:cover;display:block}
.pho .th .pend{position:absolute;left:0;right:0;bottom:0;background:#000a;color:#fff;font:600 10px Inter,sans-serif;padding:2px 4px}
.pho .row2{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:6px}
.pho .msg,.cm .msg{font-size:12px;color:var(--mute)}
.pho .own{background:color-mix(in srgb,var(--green) 8%,transparent);border-radius:8px;padding:6px 8px;margin-bottom:8px;font-size:13px}
.linkb{background:none!important;border:0!important;padding:0!important;min-height:40px!important;color:var(--link,var(--green));font:600 13px Inter,sans-serif;text-decoration:underline;cursor:pointer}
.linkb.del{color:var(--no)}
.addph{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:6px 14px;border-radius:999px;border:1px solid var(--line);font:600 14px Inter,sans-serif;cursor:pointer;color:var(--ink)}
.addph input{position:absolute;width:1px;height:1px;opacity:0}
.phform{margin-top:6px;display:grid;gap:6px}.phform[hidden]{display:none}
.phform .prev{display:flex;gap:4px;flex-wrap:wrap}.phform .prev img{width:56px;height:56px;object-fit:cover;border-radius:6px}
.cm input[type=text],.cm textarea,.phform input[type=text]{width:100%;font:14px Inter,sans-serif;border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--bg);color:var(--ink)}
.pri2{background:var(--green)!important;color:#fff!important;border-color:var(--green)!important;font-weight:600}
.addctl{display:flex;align-items:center;gap:6px;min-height:40px;padding:6px 14px;border-radius:999px;border:0;background:var(--green);color:#fff;font:600 14px Inter,sans-serif;box-shadow:0 2px 8px #0004;cursor:pointer}
#pickui{position:absolute;inset:0;pointer-events:none;z-index:1200}
#pickui .cross{position:absolute;left:50%;top:50%;width:44px;height:44px;margin:-44px 0 0 -22px;pointer-events:none}
#pickui .bar{pointer-events:auto;position:absolute;left:8px;right:8px;top:8px;margin:0 auto;max-width:520px;background:var(--panel);color:var(--ink);border-radius:14px;box-shadow:0 4px 18px #0005;padding:10px 12px;font-size:14px}
#pickui .bar .row2{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
body.picking #sheet,body.picking .legend,body.picking .addctl{display:none}
@media (max-width:760px){body.sheet-open .addctl{display:none}}
.pho .own .row2{display:flex;margin-top:2px}
.cm{position:fixed;inset:0;z-index:5000;background:#0008;display:flex;align-items:center;justify-content:center}
.cm .box{background:var(--panel);color:var(--ink);width:min(560px,100%);max-height:100%;overflow:auto;border-radius:16px;padding:16px;box-shadow:0 10px 40px #0006}
.cm h2{margin:0 0 4px;font:700 18px Inter,sans-serif}
.cm label.f{display:block;font-weight:600;font-size:13px;margin:12px 0 4px}
.cm .chips{display:flex;flex-wrap:wrap;gap:6px}
.cm .chips label{border:1px solid var(--line);border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer;min-height:40px;display:inline-flex;align-items:center;position:relative}
.cm .chips input{position:absolute;opacity:0;width:1px;height:1px}
.cm .chips label:has(input:checked){background:var(--green);color:#fff;border-color:var(--green)}
.cm textarea{min-height:90px}
.cm .foot{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:14px;align-items:center}
.cm .near{background:color-mix(in srgb,var(--part) 14%,transparent);border-radius:10px;padding:8px 10px;font-size:13px;margin-top:8px}
.cm .hp{position:absolute;left:-9999px}
@media (max-width:760px){.cm{align-items:stretch}.cm .box{border-radius:0;height:100%}}
.lb{position:fixed;inset:0;z-index:6000;background:#000e;display:flex;flex-direction:column;color:#fff}
.lb .im{flex:1;display:flex;align-items:center;justify-content:center;min-height:0;position:relative}
.lb .im img{max-width:100%;max-height:100%;object-fit:contain}
.lb .cap{padding:10px 14px calc(10px + env(safe-area-inset-bottom));font-size:14px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.lb .cap .linkb{color:#9fe0b4}.lb .cap .linkb.del{color:#ff9d90}
.lb button.x,.lb button.nav{position:absolute;background:#0007;color:#fff;border:0;border-radius:999px;width:44px;height:44px;font-size:24px;padding:0;min-height:0}
.lb button.x{top:calc(10px + env(safe-area-inset-top));right:10px}.lb button.nav{top:50%;margin-top:-22px}.lb .pv{left:10px}.lb .nx{right:10px}
`;
st.textContent += `
.pho .flagrow{display:flex;flex-wrap:wrap;gap:0 16px;margin-top:4px}.pho .flagrow .linkb,.linkb.quiet{color:var(--mute);font-weight:500;text-decoration:none}
@media(pointer:coarse){.linkb{min-height:44px!important}.addph{min-height:44px}}
.lb .cap .linkb.quiet{color:#cfd8d2}
.acbtn{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:6px 16px;border-radius:999px;border:1px solid var(--line);background:var(--panel);color:var(--ink);font:600 14px Inter,sans-serif;cursor:pointer}
.acct input{margin-top:10px}.acct h3{font:600 15px Inter,sans-serif;margin:18px 0 2px}.acct .ln{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:44px;border-bottom:1px solid var(--line);font-size:15px;overflow-wrap:anywhere}
.acct .ttl{display:flex;align-items:center;justify-content:space-between}.acct .ttl .x{width:44px;height:44px;margin:-8px -8px 0 0;border:0;background:none;color:var(--mute);font-size:28px;line-height:1;padding:0;cursor:pointer}
.acct .nums{display:flex;gap:10px;margin-top:6px}.acct .nums div{flex:1;background:var(--green2);border-radius:12px;padding:8px 12px;font-size:13px}.acct .nums b{display:block;font:700 22px Rubik,sans-serif}
.acct .danger{min-height:44px;padding:6px 18px;border-radius:999px;border:1px solid var(--no);background:transparent;color:light-dark(#b23324,#ff9d90);font:600 14px Inter,sans-serif;cursor:pointer}.acct .danger.sure{background:#b23324;color:#fff}.acct .danger:disabled{opacity:.45;cursor:default}
.acct .links{display:flex;gap:20px;margin-top:14px;font-size:14px}.acct .links a{color:var(--link,var(--green));min-height:44px;display:inline-flex;align-items:center}
#notices:empty{display:none}
.ntc{display:flex;align-items:flex-start;gap:4px;margin:8px 12px 0;padding:4px 4px 4px 12px;border-radius:12px;background:color-mix(in srgb,var(--part) 16%,var(--panel));border-left:4px solid var(--part);font-size:14px}
.ntc.new{background:var(--green2);border-left-color:var(--yes)}.ntc .t{flex:1;padding:8px 0}.ntc .t .linkb{display:block;text-align:left}
.ntc .x{width:44px;height:44px;min-height:44px;flex:none;border:0;background:none;color:var(--mute);font-size:24px;line-height:1;padding:0;cursor:pointer}
`;
document.head.append(st);

let me = AUTH.id();
// posting needs a signed-in email account (reports.js shows the sign-in box)
async function account(why) {
  if (!(await AUTH.signIn(why))) throw new Error('Sign in to post.');
  return (me = AUTH.id());
}
const dm = () => window.DOGMAP;
const toast = t => dm()?.toast(t, 4000);

// ---------- photos: shrink on the device (also strips location data), then upload ----------
function loadImg(file) {
  return new Promise((ok, bad) => { const u = URL.createObjectURL(file), i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("This photo's format isn't supported. Try a JPEG or PNG.")); i.src = u; });
}
async function decode(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { return loadImg(file); }
}
async function shrink(src, max, q = 0.82) {
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight, k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  let b;
  do { b = await new Promise(r => c.toBlob(r, 'image/jpeg', q)); q -= 0.15; } while (b && b.size > 2.8e6 && q > 0.3);
  if (!b) throw new Error('Could not read this photo.');
  return b;
}
async function uploadPhotos(placeId, files, caption, nickname, progress) {
  const uid = await account('to add photos');
  let ok = 0; const errs = [];
  for (const [i, f] of files.entries()) {
    progress?.(`Uploading photo ${i + 1} of ${files.length}…`);
    try {
      const src = await decode(f);
      const blob = await shrink(src, 1280), small = await shrink(src, 360, 0.72);
      const path = `${uid}/${uuid()}.jpg`, opt = { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' };
      const up = await sb.storage.from('photos').upload(path, blob, opt);
      if (up.error) throw up.error;
      await sb.storage.from('photos').upload(thumbOf(path), small, opt); // a missing thumbnail falls back to the full photo
      const { data, error } = await sb.from('photos').insert({ place_id: placeId, path, caption: caption || null, nickname: nickname || null }).select('approved').single();
      if (error) { await sb.storage.from('photos').remove([path, thumbOf(path)]); throw error; }
      AUTO = data.approved;
      ok++;
    } catch (e) { errs.push(nice(e) || 'A photo could not be uploaded.'); }
  }
  return { ok, errs };
}
async function deletePhoto(p) {
  const { data, error } = await sb.from('photos').delete().eq('id', p.id).select('id');
  if (error || !data?.length) return false;
  await sb.storage.from('photos').remove([p.path, thumbOf(p.path)]);
  return true;
}

// ---------- photo strip in each place's details ----------
const PHOTOS = {}; // what is loaded, by place; reports.js shows them beside reviews
window.LDP_PHOTOS = id => PHOTOS[id];
window.LDP_OPENPHOTO = (id, pid) => { const el = document.querySelector(`.pho[data-id="${CSS.escape(id)}"]`), i = (el?._photos || []).findIndex(p => p.id === pid); if (i >= 0) lightbox(el, i); };
window.LDP_UPLOAD = async (...a) => { const r = await uploadPhotos(...a); const el = document.querySelector(`.pho[data-id="${CSS.escape(a[0])}"]`); if (el) await loadPhotos(el); return { ...r, pending: r.ok > 0 && !AUTO }; };
async function loadPhotos(el) {
  me = AUTH.id();
  const id = el.dataset.id, g = el.querySelector('.pg');
  const { data, error } = await sb.from('photos').select('id,path,caption,nickname,user_id,approved,hidden,created_at').eq('place_id', id).order('created_at', { ascending: false }).limit(40);
  if (error) { g.innerHTML = '<span class="msg">Photos could not be loaded.</span>'; el._upd(); return; }
  const rows = data.filter(p => (!p.hidden || p.user_id === me) && !HIDDEN.has(p.user_id));
  PHOTOS[id] = rows;
  el._photos = rows;
  g.innerHTML = rows.length ? rows.map((p, i) => `<button type="button" class="th" data-i="${i}" aria-label="Open photo ${i + 1}${p.caption ? ': ' + esc(p.caption) : ''}"><img src="${PUB + esc(thumbOf(p.path))}" data-full="${PUB + esc(p.path)}" alt="" loading="lazy">${!p.approved ? '<span class="pend">Waiting for approval</span>' : ''}</button>`).join('')
    : '<span class="msg">No photos yet. Add the first one.</span>';
  el._upd();
  dispatchEvent(new CustomEvent('ldpphotos', { detail: { id } }));
}
function ownBox(el) {
  const d = dm()?.data().find(x => x.id === el.dataset.id);
  const box = el.querySelector('.own');
  const fr = el.querySelector('.flagrow'), other = d && d.user_added && !(me && d.user_id === me) && P.isNew();
  fr.hidden = !other;
  if (other) {
    fr.innerHTML = `<button type="button" class="linkb fl">Report this place</button>${d.user_id ? '<button type="button" class="linkb hu">Hide this person\'s posts</button>' : ''}`;
    fr.querySelector('.fl').addEventListener('click', () => setTimeout(() => P.flag('place', d.id)));
    fr.querySelector('.hu')?.addEventListener('click', () => setTimeout(() => HIDDEN.add(d.user_id, d.by)));
  }
  if (!d || !d.user_added || !me || d.user_id !== me) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `You added this place${d.pending ? '. Only you can see it until it is approved' : ''}. <span class="row2"><button type="button" class="linkb edp">Edit details</button><button type="button" class="linkb del delp">Delete place</button></span>`;
  // Leaflet closes a popup when the clicked element is no longer in the page, so change the DOM after the click finishes
  box.querySelector('.edp').addEventListener('click', () => setTimeout(() => placeForm(d)));
  box.querySelector('.delp').addEventListener('click', () => setTimeout(() => {
    box.innerHTML = 'Delete this place and its photos? <button type="button" class="linkb del yes">Delete</button> <button type="button" class="linkb no">Keep</button>';
    box.querySelector('.no').addEventListener('click', () => setTimeout(() => ownBox(el)));
    box.querySelector('.yes').addEventListener('click', async () => {
      await new Promise(r => setTimeout(r));
      box.textContent = 'Deleting…';
      const ph = (await sb.from('photos').select('id,path').eq('place_id', d.id)).data || [];
      for (const p of ph) await deletePhoto(p);
      const { data, error } = await sb.from('user_places').delete().eq('id', d.dbid).select('id');
      if (error || !data?.length) { box.textContent = 'Could not delete it. Try again later.'; return; }
      dm().remove(d.id); toast('Place deleted');
    });
  }));
}
function mountPhotos(el, upd) {
  el._upd = upd || (() => {});
  if (el.dataset.ready) return;
  el.dataset.ready = 1;
  el.innerHTML = `<div class="own" hidden></div><h4>Photos</h4><div class="pg"><span class="msg">Loading photos…</span></div>
    <div class="row2"><label class="addph"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h3l2-3h6l2 3h3v13H4z"/><circle cx="12" cy="13" r="4"/></svg>Add photos<input type="file" accept="image/*" multiple></label><span class="msg out"></span></div>
    <form class="phform" hidden><div class="prev"></div><input type="text" class="cap" maxlength="200" placeholder="Caption (optional, no links)" aria-label="Caption"><input type="text" class="nick" maxlength="40" placeholder="Your name (optional)" aria-label="Your name">${TERMS.row()}<div class="row2"><button type="submit" class="pri2">Upload</button><button type="button" class="linkb cancel">Cancel</button><span class="msg st"></span></div></form><div class="flagrow" hidden></div>`;
  const inp = el.querySelector('input[type=file]'), f = el.querySelector('.phform'), out = el.querySelector('.out');
  let files = [];
  inp.addEventListener('click', e => {
    if (AUTH.signedIn()) return;
    e.preventDefault();
    out.textContent = 'Sign in to add photos.';
    setTimeout(async () => { if (await AUTH.signIn('to add photos')) { out.textContent = ''; try { inp.click(); } catch (_) { out.textContent = 'Signed in. Tap Add photos again.'; } } });
  });
  inp.addEventListener('change', () => {
    files = [...inp.files].filter(x => /^image\//.test(x.type) || !x.type).slice(0, MAXF);
    inp.value = '';
    if (!files.length) return;
    f.hidden = false; out.textContent = '';
    f.querySelector('.prev').innerHTML = files.map(x => `<img alt="" src="${URL.createObjectURL(x)}">`).join('');
    f.querySelector('.nick').value = localStorage.getItem(NICK) || '';
    f.querySelector('.st').textContent = (inp.files?.length > MAXF ? `Only the first ${MAXF} will be added. ` : '') + 'Photos are shrunk and location data is removed before upload.';
    el._upd();
  });
  f.querySelector('.cancel').addEventListener('click', () => setTimeout(() => { f.hidden = true; files = []; el._upd(); }));
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const b = f.querySelector('button[type=submit]'), s = f.querySelector('.st');
    b.disabled = true;
    const cap = f.querySelector('.cap').value.trim(), nick = f.querySelector('.nick').value.trim();
    if (nick) localStorage.setItem(NICK, nick);
    try {
      TERMS.check(f); await account('to add photos'); await TERMS.record(f);
      const r = await uploadPhotos(el.dataset.id, files, cap, nick, t => { s.textContent = t; });
      f.hidden = true; f.querySelector('.cap').value = ''; files = [];
      out.textContent = (r.ok ? `${r.ok > 1 ? r.ok + ' photos' : 'Photo'} added${AUTO ? '' : r.ok > 1 ? '. Others will see them once they are approved' : '. Others will see it once it is approved'}. ` : '') + (r.errs[0] || '');
      await loadPhotos(el);
    } catch (err) { s.textContent = nice(err) || 'Could not upload. Check your connection.'; }
    finally { b.disabled = false; }
  });
  el.querySelector('.pg').addEventListener('error', e => { const i = e.target; if (i.dataset?.full && i.src !== i.dataset.full) i.src = i.dataset.full; }, true);
  el.querySelector('.pg').addEventListener('click', e => { const t = e.target.closest('.th'); if (t) setTimeout(() => lightbox(el, +t.dataset.i)); });
  ownBox(el); P.ready.then(() => { if (el.isConnected) { ownBox(el); TERMS.refresh(); } });
  loadPhotos(el);
}
let AUTO = null; // learned from the server's answer: are new items approved straight away?

// ---------- full-screen photo viewer ----------
function lightbox(el, i) {
  const rows = el._photos || []; if (!rows.length) return;
  const lb = document.createElement('div'); lb.className = 'lb'; lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-label', 'Photo');
  document.body.append(lb);
  const close = () => { if (!lb.isConnected) return; lb.remove(); removeEventListener('keydown', key); dm()?.overlayClosed('photo'); };
  const key = e => { if (e.key === 'ArrowLeft') show(i - 1); else if (e.key === 'ArrowRight') show(i + 1); };
  addEventListener('keydown', key);
  dm()?.overlay('photo', close);
  function show(n) {
    i = (n + rows.length) % rows.length; const p = rows[i], mine = me && p.user_id === me;
    lb.innerHTML = `<div class="im"><img src="${PUB + esc(p.path)}" alt="${esc(p.caption || 'Visitor photo')}">${rows.length > 1 ? '<button type="button" class="nav pv" aria-label="Previous photo">‹</button><button type="button" class="nav nx" aria-label="Next photo">›</button>' : ''}<button type="button" class="x" aria-label="Close photo">×</button></div>
      <div class="cap"><span>${p.caption ? esc(p.caption) + ' · ' : ''}${esc(ago(p.created_at))}${p.nickname ? ' · ' + esc(p.nickname) : ''}${!p.approved ? ' · waiting for approval' : ''} · ${i + 1}/${rows.length}</span>${mine ? '<button type="button" class="linkb del">Delete my photo</button>' : P.isNew() && p.approved ? `<button type="button" class="linkb quiet fl">Report</button>${p.user_id ? '<button type="button" class="linkb quiet hu">Hide this person\'s posts</button>' : ''}` : ''}</div>`;
    lb.querySelector('.fl')?.addEventListener('click', () => P.flag('photo', p.id));
    lb.querySelector('.hu')?.addEventListener('click', () => { close(); HIDDEN.add(p.user_id, p.nickname); });
    lb.querySelector('.x').addEventListener('click', close);
    lb.querySelector('.pv')?.addEventListener('click', () => show(i - 1));
    lb.querySelector('.nx')?.addEventListener('click', () => show(i + 1));
    lb.querySelector('.del')?.addEventListener('click', async ev => {
      const b = ev.target;
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; return; }
      b.textContent = 'Deleting…';
      if (!(await deletePhoto(p))) { b.textContent = 'Could not delete'; return; }
      close(); loadPhotos(el);
    });
    lb.querySelector('.x').focus();
  }
  let x0 = null;
  lb.addEventListener('pointerdown', e => { x0 = e.clientX; });
  lb.addEventListener('pointerup', e => { if (x0 != null && Math.abs(e.clientX - x0) > 50 && rows.length > 1) show(i + (e.clientX < x0 ? 1 : -1)); x0 = null; });
  show(i);
}

// ---------- visitor places on the map ----------
function toPlace(r) {
  return {
    id: 'U' + r.id, dbid: r.id, kind: r.kind, name: r.name, description: r.description || '', lat: r.lat, lng: r.lng,
    borough: dm().boroughAt(r.lat, r.lng), enclosed: r.enclosed, off_leash: r.off_lead === 'unknown' ? '' : r.off_lead,
    access: r.kind === 'private_secure_field' ? 'paid' : 'free', features: r.features || [], trust: 'visitor', confidence: 'low',
    notes: '', sources: [], user_added: true, user_id: r.user_id, by: r.nickname || '', pending: !r.approved, hidden_by_admin: r.hidden,
    enclosed_source: 'as described by the visitor who added it' + (r.nickname ? ` (${r.nickname})` : ''),
    added_on: (r.updated_at || r.created_at || '').slice(0, 10)
  };
}
let shown = new Set(), lastPlaces = '', rawPlaces = null;
async function loadPlaces(calm) {
  me = AUTH.id();
  const { data, error } = await sb.from('user_places').select('id,name,description,lat,lng,enclosed,off_lead,kind,features,nickname,user_id,approved,hidden,created_at,updated_at').order('id').limit(2000);
  if (error) { dispatchEvent(new Event('ldpplaces')); return; }
  rawPlaces = data;
  const draw = () => {
    const list = data.filter(r => (!r.hidden || r.user_id === me) && !HIDDEN.has(r.user_id)).map(toPlace), now = JSON.stringify(list);
    if (now === lastPlaces) return; // nothing new: redrawing the pins would close an open map popup
    lastPlaces = now;
    for (const id of shown) if (!list.some(p => p.id === id)) dm().remove(id);
    shown = new Set(list.map(p => p.id));
    if (list.length) dm().add(list);
  };
  if (calm) P.whenNoPopup(draw); else draw();
  dispatchEvent(new Event('ldpplaces'));
  const h = /^#p=(U\d+)$/.exec(location.hash);
  if (h && dm().open(h[1])) history.replaceState(null, '', location.pathname + location.search);
}

// ---------- add a place: 1) put the cross on the spot 2) fill in the form ----------
const CROSS = '<svg class="cross" viewBox="0 0 44 44" aria-hidden="true"><path d="M22 2c-8 0-14 6-14 14 0 10 14 26 14 26s14-16 14-26c0-8-6-14-14-14z" fill="#1f5c3a" stroke="#fff" stroke-width="2"/><circle cx="22" cy="16" r="5" fill="#d4ef3a"/></svg>';
async function startPick() {
  if (!AUTH.signedIn() && !(await AUTH.signIn('to add a place'))) return;
  const D = dm(), map = D.map;
  D.closeOverlays();
  document.body.classList.add('picking');
  const ui = document.createElement('div'); ui.id = 'pickui';
  ui.innerHTML = `${CROSS}<div class="bar" role="dialog" aria-label="Choose where the place is"><b>Add a place</b><div>Move the map so the pin sits on the dog area or field, then tap Next.</div><div class="row2"><button type="button" class="pri2 nx">Next</button><button type="button" class="me">Use my location</button><button type="button" class="linkb cx">Cancel</button></div><div class="msg"></div></div>`;
  document.getElementById('mapwrap').append(ui);
  const msg = ui.querySelector('.msg');
  const end = () => { if (!ui.isConnected) return; ui.remove(); document.body.classList.remove('picking'); D.overlayClosed('pick'); };
  D.overlay('pick', end);
  if (map.getZoom() < 15) msg.textContent = 'Zoom in close so the pin is accurate.';
  ui.querySelector('.cx').addEventListener('click', end);
  ui.querySelector('.me').addEventListener('click', () => {
    if (!navigator.geolocation) { msg.textContent = 'Location is not available here.'; return; }
    msg.textContent = 'Finding you…';
    navigator.geolocation.getCurrentPosition(p => { map.setView([p.coords.latitude, p.coords.longitude], 17); msg.textContent = 'Now nudge the map so the pin is exactly on the place.'; },
      () => { msg.textContent = "Couldn't get your location. Move the map by hand instead."; }, { enableHighAccuracy: true, timeout: 12000 });
  });
  ui.querySelector('.nx').addEventListener('click', () => {
    if (map.getZoom() < 15) { msg.textContent = 'Zoom in closer first, so the pin is accurate.'; return; }
    const r = map.getContainer().getBoundingClientRect(), pt = L.point(r.width / 2, r.height / 2);
    const c = map.containerPointToLatLng(pt);
    if (c.lat < 51.2 || c.lat > 51.8 || c.lng < -0.65 || c.lng > 0.45) { msg.textContent = 'That is too far from London for this map.'; return; }
    end(); placeForm(null, c);
  });
}

function km(a, b) { const R = 6371, r = Math.PI / 180, dl = (b.lat - a.lat) * r, dn = (b.lng - a.lng) * r; const h = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
const chips = (name, opts, sel, type = 'radio') => `<div class="chips">${opts.map(([v, l]) => `<label><input type="${type}" name="${name}" value="${v}"${(Array.isArray(sel) ? sel.includes(v) : sel === v) ? ' checked' : ''}>${esc(l)}</label>`).join('')}</div>`;

function placeForm(d, at) {
  const D = dm(), edit = !!d, pos = edit ? { lat: d.lat, lng: d.lng } : { lat: at.lat, lng: at.lng };
  const near = edit ? [] : D.data().filter(x => !x.user_added || x.user_id !== me).map(x => [x, km(pos, x)]).filter(([, k]) => k < 0.2).sort((a, b) => a[1] - b[1]).slice(0, 3);
  const cm = document.createElement('div'); cm.className = 'cm';
  cm.innerHTML = `<form class="box" role="dialog" aria-modal="true" aria-labelledby="cmt" novalidate>
    <h2 id="cmt">${edit ? 'Edit your place' : 'Add a place'}</h2>
    <div class="msg">${edit ? 'Changes are checked again before others see them.' : `Pin at ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)} · ${esc(D.boroughAt(pos.lat, pos.lng))}`}</div>
    ${near.length ? `<div class="near"><b>Already on the map nearby:</b> ${near.map(([x, k]) => `<button type="button" class="linkb op" data-id="${esc(x.id)}">${esc(x.name)}</button> (${Math.round(k * 1000)} m)`).join(', ')}. If it's one of these, open it and add photos or a comment there instead.</div>` : ''}
    <label class="f" for="cm_n">Name *</label><input type="text" id="cm_n" maxlength="80" required placeholder="For example: Ruskin Park dog area" value="${esc(d?.name || '')}">
    <label class="f">What kind of place</label>${chips('kind', KINDS, d?.kind || 'public_dog_area')}
    <label class="f">Is it fenced all round?</label>${chips('enc', FENCE, d?.enclosed || 'unknown')}
    <label class="f">Can dogs be off the lead?</label>${chips('off', OFF, d ? (d.off_leash || 'unknown') : 'unknown')}
    <label class="f">What it has</label>${chips('feat', FEATS, d?.features || [], 'checkbox')}
    <label class="f" for="cm_d">Description</label><textarea id="cm_d" maxlength="1000" placeholder="Gates, size, surface, busy times, how to find it (no links)">${esc(d?.description || '')}</textarea>
    ${edit ? '' : `<label class="f">Photos (up to ${MAXF})</label><label class="addph">Choose photos<input type="file" accept="image/*" multiple></label> <span class="msg pc"></span>`}
    <label class="f" for="cm_k">Your name (optional)</label><input type="text" id="cm_k" maxlength="40" value="${esc(localStorage.getItem(NICK) || '')}">
    <input class="hp" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">
    ${edit ? '' : TERMS.row()}
    <div class="foot"><span class="msg st"></span><button type="button" class="linkb cx">Cancel</button><button type="submit" class="pri2">${edit ? 'Save changes' : 'Add place'}</button></div>
  </form>`;
  document.body.append(cm);
  const f = cm.querySelector('form'), s = f.querySelector('.st'), t0 = Date.now();
  let files = [];
  const close = () => { if (!cm.isConnected) return; cm.remove(); D.overlayClosed('placeform'); };
  D.overlay('placeform', close);
  f.querySelector('.cx').addEventListener('click', close);
  cm.addEventListener('click', e => { if (e.target === cm) close(); });
  f.querySelectorAll('.op').forEach(b => b.addEventListener('click', () => { close(); D.open(b.dataset.id); }));
  const fi = f.querySelector('input[type=file]');
  fi?.addEventListener('change', () => { files = [...fi.files].slice(0, MAXF); f.querySelector('.pc').textContent = files.length ? `${files.length} photo${files.length > 1 ? 's' : ''} chosen` : ''; });
  setTimeout(() => f.querySelector('#cm_n').focus(), 30);
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const val = n => f.querySelector(`input[name=${n}]:checked`)?.value;
    const v = {
      name: f.querySelector('#cm_n').value.trim(), description: f.querySelector('#cm_d').value.trim() || null,
      kind: val('kind'), enclosed: val('enc'), off_lead: val('off'),
      features: [...f.querySelectorAll('input[name=feat]:checked')].map(x => x.value), nickname: f.querySelector('#cm_k').value.trim() || null
    };
    if (v.name.length < 2) { s.textContent = 'Please give it a name.'; f.querySelector('#cm_n').focus(); return; }
    if (f.querySelector('.hp').value || Date.now() - t0 < 3000) { s.textContent = 'Thanks!'; return; }
    const b = f.querySelector('button[type=submit]'); b.disabled = true; s.textContent = 'Saving…';
    if (v.nickname) localStorage.setItem(NICK, v.nickname);
    try {
      if (!edit) TERMS.check(f);
      await account(edit ? 'to edit your place' : 'to add a place');
      if (!edit) await TERMS.record(f);
      let id;
      if (edit) {
        const { data, error } = await sb.from('user_places').update(v).eq('id', d.dbid).select('id,approved');
        if (error) throw error; if (!data?.length) throw new Error('You can only edit places you added.');
        id = d.id; AUTO = data[0].approved;
      } else {
        const { data, error } = await sb.from('user_places').insert({ ...v, lat: +pos.lat.toFixed(6), lng: +pos.lng.toFixed(6) }).select('id,approved').single();
        if (error) throw error;
        id = 'U' + data.id; AUTO = data.approved;
        if (files.length) {
          const r = await uploadPhotos(id, files, null, v.nickname, t => { s.textContent = t; });
          if (r.errs.length) toast(r.errs[0]);
        }
      }
      close();
      await loadPlaces();
      D.open(id);
      toast(AUTO ? (edit ? 'Saved.' : 'Thanks! Your place is on the map.') : (edit ? 'Saved. Others will see the changes once they are approved.' : 'Thanks! Others will see your place once it is approved. You can see it now.'));
    } catch (err) { s.textContent = nice(err) || 'Could not save. Check your connection and try again.'; b.disabled = false; }
  });
}

// ---------- keeping a list on this device in step with the account ----------
// base = what both sides held after the last sync. With no base (first sign-in) the result is simply both lists together.
function merge(base, local, remote) {
  const b = new Set(base), l = new Set(local), r = new Set(remote);
  return {
    addHere: [...r].filter(k => !l.has(k) && !b.has(k)), dropHere: [...l].filter(k => !r.has(k) && b.has(k)),
    addThere: [...l].filter(k => !r.has(k) && !b.has(k)), dropThere: [...r].filter(k => !l.has(k) && b.has(k))
  };
}
function syncer(run) { // one run at a time; a change during a run starts another
  let busy = false, again = false, t = 0;
  const go = async () => {
    if (!P.isNew() || !AUTH.signedIn()) return;
    if (busy) { again = true; return; }
    busy = true;
    try { await run(AUTH.id()); } catch (e) { /* offline: the next change or visit tries again */ }
    busy = false; if (again) { again = false; go(); }
  };
  return ms => { clearTimeout(t); t = setTimeout(go, ms || 0); };
}
const LISTS = ['fav', 'want', 'been'], SSYNC = 'ldp-saved-sync', HSYNC = 'ldp-hidden-sync';
const keysOf = all => LISTS.flatMap(l => Object.keys(all?.[l] || {}).map(id => l + ' ' + id));
const baseOf = (k, uid) => { const b = jget(k); return b?.uid === uid ? b.keys : []; };
let quiet = false;
const syncSaved = syncer(async uid => {
  const S = window.LDP_SAVED; if (!S) return;
  const { data, error } = await sb.from('saved_places').select('list,place_id,saved_at').eq('user_id', uid).limit(1000);
  if (error) throw error;
  const there = Object.fromEntries(data.map(r => [r.list + ' ' + r.place_id, +new Date(r.saved_at)])), all = S.all();
  const m = merge(baseOf(SSYNC, uid), keysOf(all), Object.keys(there));
  if (m.addHere.length || m.dropHere.length) {
    const next = Object.fromEntries(LISTS.map(l => [l, { ...(all[l] || {}) }]));
    for (const k of m.addHere) { const [l, id] = k.split(' '); if (next[l]) next[l][id] = there[k]; }
    for (const k of m.dropHere) { const [l, id] = k.split(' '); delete next[l][id]; }
    quiet = true; try { S.replace(next); } finally { quiet = false; }
  }
  if (m.addThere.length) {
    const rows = m.addThere.map(k => { const [list, place_id] = k.split(' '); return { user_id: uid, list, place_id, saved_at: new Date(+all[list][place_id] || Date.now()).toISOString() }; });
    const r = await sb.from('saved_places').upsert(rows, { onConflict: 'user_id,list,place_id' });
    if (r.error) throw r.error;
  }
  for (const l of LISTS) {
    const ids = m.dropThere.filter(k => k.startsWith(l + ' ')).map(k => k.slice(l.length + 1));
    if (ids.length) { const r = await sb.from('saved_places').delete().eq('user_id', uid).eq('list', l).in('place_id', ids); if (r.error) throw r.error; }
  }
  jset(SSYNC, { uid, keys: [...Object.keys(there).filter(k => !m.dropThere.includes(k)), ...m.addThere] });
});
const syncHidden = syncer(async uid => {
  const { data, error } = await sb.from('blocked_users').select('blocked_id').eq('user_id', uid).limit(1000);
  if (error) throw error;
  const there = data.map(r => r.blocked_id), here = HIDDEN.all(), m = merge(baseOf(HSYNC, uid), Object.keys(here).filter(id => id !== uid), there);
  if (m.addHere.length || m.dropHere.length) {
    const next = { ...here };
    for (const id of m.addHere) next[id] = '';
    for (const id of m.dropHere) delete next[id];
    quiet = true; try { HIDDEN.put(next); } finally { quiet = false; }
  }
  const held = there.filter(id => !m.dropThere.includes(id));
  for (const id of m.addThere) { // one by one: someone who has since deleted their account can't be added
    const r = await sb.from('blocked_users').upsert({ user_id: uid, blocked_id: id }, { onConflict: 'user_id,blocked_id' });
    if (!r.error) held.push(id);
  }
  if (m.dropThere.length) { const r = await sb.from('blocked_users').delete().eq('user_id', uid).in('blocked_id', m.dropThere); if (r.error) throw r.error; }
  jset(HSYNC, { uid, keys: held });
});

// ---------- account panel ----------
function accountPanel() {
  const { el, close } = P.modal('account', '<div class="acct"></div>');
  const box = el.firstElementChild;
  let asking = false;
  async function draw() {
    if (!box.isConnected) return;
    const on = AUTH.signedIn(), nw = P.isNew(), hid = HIDDEN.all(), ids = Object.keys(hid);
    box.innerHTML = `<div class="ttl"><h2>Your account</h2><button type="button" class="x cx" aria-label="Close">×</button></div>
      ${on ? `<div class="ln"><span>${esc(AUTH.email())}</span><button type="button" class="linkb so">Sign out</button></div>`
        : `<div class="msg">You can use the whole map without an account. Sign in to post${nw ? ' and to keep your saved places on all your devices' : ''}.</div><div class="row"><button type="button" class="au-go si">Sign in</button></div>`}
      ${on && nw ? '<h3>My credit</h3><div class="nums"><div><b class="n1">–</b>places checked</div><div><b class="n2">–</b>first to confirm</div></div><div class="msg" style="margin-top:6px">Shown beside your name when you post. Checking a fence or posting about a place counts.</div>' : ''}
      ${nw ? `<h3>People I've hidden</h3>${ids.length ? ids.map(id => `<div class="ln"><span>${esc(hid[id] || 'Someone with no name')}</span><button type="button" class="linkb un" data-id="${esc(id)}">Show again</button></div>`).join('') : '<div class="msg">Nobody. Use "Hide this person\'s posts" under a post.</div>'}` : ''}
      ${on && nw ? `<h3>Delete my account</h3>${asking ? `<div class="msg">This deletes your login, reviews, photos, places you added, fence answers and saved places for good. Type DELETE to confirm.</div><input id="ac_d" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Type DELETE to confirm"><div class="row"><button type="button" class="danger sure go" disabled>Delete for good</button><button type="button" class="linkb no">Keep my account</button></div>` : '<div class="msg">Removes your login and everything you posted.</div><div class="row"><button type="button" class="danger ask">Delete my account</button></div>'}<div class="msg st" role="status"></div>` : ''}
      <div class="links"><a href="terms.html" target="_blank" rel="noopener">Terms</a><a href="privacy.html" target="_blank" rel="noopener">Privacy</a></div>`;
    const $ = q => box.querySelector(q);
    $('.so')?.addEventListener('click', () => AUTH.signOut());
    $('.si')?.addEventListener('click', () => { close(); AUTH.signIn('to your account').then(ok => { if (ok) accountPanel(); }); });
    box.querySelectorAll('.un').forEach(b => b.addEventListener('click', () => { HIDDEN.remove(b.dataset.id); draw(); }));
    $('.ask')?.addEventListener('click', () => { asking = true; draw(); });
    $('.no')?.addEventListener('click', () => { asking = false; draw(); });
    const inp = $('#ac_d'), go = $('.go');
    if (inp) {
      inp.focus({ preventScroll: true }); inp.scrollIntoView({ block: 'center' });
      inp.addEventListener('input', () => { go.disabled = inp.value.trim().toUpperCase() !== 'DELETE'; });
      go.addEventListener('click', async () => {
        const s = $('.st'); go.disabled = inp.disabled = true;
        try { await AUTH.deleteAccount(t => { if (s.isConnected) s.textContent = t; }); close(); toast('Your account and posts are deleted.'); loadPlaces(true); P.loadStats(); }
        catch (e) { const t = nice(e) || 'Could not delete your account. Please try again.'; if (s.isConnected) { s.textContent = t; go.disabled = inp.disabled = false; } }
      });
    }
    if (on && nw) { const c = (await P.credit([AUTH.id()]))[AUTH.id()]; if ($('.n1')) { $('.n1').textContent = c?.places_checked ?? 0; $('.n2').textContent = c?.first_confirms ?? 0; } }
    // names for people hidden on another device
    const bare = ids.filter(id => !hid[id]);
    if (nw && bare.length && !draw.asked) {
      draw.asked = true;
      const { data } = await sb.from('reports').select('user_id,nickname').in('user_id', bare).not('nickname', 'is', null).limit(200);
      const all = HIDDEN.all(); let n = 0;
      for (const r of data || []) if (r.user_id in all && !all[r.user_id] && r.nickname) { all[r.user_id] = r.nickname; n++; }
      if (n && !asking) { HIDDEN.put(all); draw(); }
    }
  }
  const redraw = () => { if (!box.isConnected) { removeEventListener('ldpauth', redraw); removeEventListener('ldphidden', redraw); } else if (!asking || !AUTH.signedIn()) draw(); };
  addEventListener('ldpauth', redraw); addEventListener('ldphidden', redraw);
  draw();
}
function mountAccount() {
  let a = document.getElementById('account');
  if (!a) { a = document.createElement('div'); a.id = 'account'; a.className = 'sec'; document.getElementById('results')?.append(a); }
  let b = a.matches('button') ? a : a.querySelector('button');
  if (!b) { b = document.createElement('button'); b.type = 'button'; b.className = 'acbtn'; a.prepend(b); }
  if (!b.textContent.trim()) b.textContent = 'Your account';
  b.addEventListener('click', accountPanel);
}

// ---------- alerts about saved places, shown once each, above the results ----------
const AKEY = 'ldp-alerts', NEWS = { gate_broken: 'a broken gate or fence', fence_gap: 'a gap in the fence', not_fenced: 'that it is not fully fenced' };
const warnKey = (id, s) => `${id} ${s.warning} ${+new Date(s.warning_at)}`;
const savedIds = () => { const a = window.LDP_SAVED?.all() || {}; return [...new Set(LISTS.flatMap(l => Object.keys(a[l] || {})))]; };
function alerts() {
  const box = document.getElementById('notices');
  if (!box || !window.LDP_SAVED || !rawPlaces) return;
  const D = dm().data(), by = Object.fromEntries(D.map(d => [d.id, d])), stats = P.stats(), was = jget(AKEY) || { warn: [], places: null }, out = [];
  const live = savedIds().filter(id => by[id] && stats[id]?.warning).map(id => [id, stats[id], warnKey(id, stats[id])]);
  for (const [id, s, k] of live) {
    if (was.warn.includes(k)) continue;
    out.push({ id, cls: '', text: s.warning === 'closed' ? `<b>${esc(by[id].name)}</b> was reported closed on ${esc(when(s.warning_at))}.` : `<b>${esc(by[id].name)}</b>: a visitor reported ${NEWS[s.warning] || 'a problem'} on ${esc(when(s.warning_at))}.` });
  }
  const fenced = rawPlaces.filter(r => r.approved && !r.hidden && r.enclosed === 'yes').map(r => 'U' + r.id);
  const favs = Object.keys(window.LDP_SAVED.all().fav || {}).map(id => by[id]).filter(Boolean);
  if (was.places) for (const id of fenced) { // the first visit only takes note of what is there
    const d = by[id]; if (!d || was.places.includes(id) || (me && d.user_id === me) || HIDDEN.has(d.user_id)) continue;
    const near = favs.map(f => [f, km(f, d)]).filter(([f, k]) => f.id !== id && k <= 5).sort((a, b) => a[1] - b[1])[0];
    if (near) out.push({ id, cls: ' new', text: `New fully enclosed place: <b>${esc(d.name)}</b>, ${near[1].toFixed(1)} km from ${esc(near[0].name)}.` });
  }
  jset(AKEY, { warn: live.map(x => x[2]), places: [...new Set([...(was.places || []), ...fenced])].slice(-2000) });
  for (const n of out.slice(0, 5)) {
    const e = document.createElement('div'); e.className = 'ntc' + n.cls; e.setAttribute('role', 'status');
    e.innerHTML = `<div class="t">${n.text}<button type="button" class="linkb op">Open</button></div><button type="button" class="x" aria-label="Dismiss">×</button>`;
    e.querySelector('.x').addEventListener('click', () => { e.remove(); resized(); });
    e.querySelector('.op').addEventListener('click', () => { e.remove(); resized(); dm().open(n.id); });
    box.append(e);
  }
  if (out.length) resized();
}
const resized = () => dispatchEvent(new Event('resize')); // the results sheet on phones measures its header again
const when = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
// a warning that is already there when you save a place is not news later
function noteSaved() {
  const was = jget(AKEY); if (!was) return;
  const s = P.stats(), k = savedIds().filter(id => s[id]?.warning).map(id => warnKey(id, s[id]));
  jset(AKEY, { ...was, warn: [...new Set([...was.warn, ...k])].slice(-500) });
}

// ---------- wire up ----------
function init() {
  const D = dm(); if (!D) return;
  const ctl = L.control({ position: 'topleft' });
  ctl.onAdd = () => { const b = L.DomUtil.create('button', 'addctl'); b.type = 'button'; b.innerHTML = '<span aria-hidden="true" style="font-size:20px;line-height:1">+</span>Add a place'; L.DomEvent.disableClickPropagation(b); b.addEventListener('click', startPick); return b; };
  ctl.addTo(D.map);
  mountAccount();
  Promise.all([loadPlaces(), P.ready]).then(([, ok]) => { if (ok) alerts(); syncSaved(); syncHidden(); });
  addEventListener('ldpauth', () => {
    if (!AUTH.signedIn()) { jset(SSYNC, null); jset(HSYNC, null); return; } // the next sign-in joins both lists again
    P.ready.then(() => { syncSaved(); syncHidden(); });
  });
  addEventListener('ldpsaved', () => { if (quiet) return; noteSaved(); syncSaved(700); });
  addEventListener('ldphidden', () => { if (!quiet) syncHidden(); if (rawPlaces) loadPlaces(true); document.querySelectorAll('.pho[data-ready]').forEach(loadPhotos); });
  // someone signed in or out: show their own pending places and photos, hide the last person's
  addEventListener('ldpauth', () => { me = AUTH.id(); loadPlaces(true); document.querySelectorAll('.pho[data-ready]').forEach(el => { ownBox(el); loadPhotos(el); }); });
  addEventListener('placepopup', e => { const el = e.detail.el?.querySelector('.pho[data-id]'); if (el) mountPhotos(el, e.detail.update); });
  P.announce();
}
if (window.DOGMAP) init(); else addEventListener('dogmapready', init, { once: true });
})();
