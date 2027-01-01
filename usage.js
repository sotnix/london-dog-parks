// Counts how often features are used, as totals per day (setup/supabase-visits.sql, count_event).
// No cookies, no ids, no search text. Off when the browser asks not to be tracked. Never gets in the way.
(() => {
const C = window.REPORTS, N = navigator;
const KEYED = { open: /^[A-Z]\d{1,9}$/, directions: /^[A-Z]\d{1,9}$/, share: /^[A-Z]\d{1,9}$/, filter: /^[a-z][a-z0-9_]{0,23}$/, save: /^(fav|want|been)$/ };
const PLAIN = ['search_empty', 'search_ok', 'near_me'];
let off = !C || !C.url || !C.key || typeof fetch !== 'function' || [N.doNotTrack, window.doNotTrack, N.msDoNotTrack].some(x => x === '1' || x === 'yes') || N.globalPrivacyControl === true;
window.LDP_COUNT = (kind, key) => {
  try {
    if (off) return;
    const k = PLAIN.includes(kind) ? '' : KEYED[kind]?.test(key) ? key : null;
    if (k === null) return;
    fetch(C.url.replace(/\/$/, '') + '/rest/v1/rpc/count_event', {
      method: 'POST', keepalive: true, credentials: 'omit', // keepalive: still sent when a link leaves the page
      headers: { 'Content-Type': 'application/json', apikey: C.key }, body: JSON.stringify({ kind, key: k })
    }).then(r => { if (r.status === 404) off = true; }).catch(() => {}); // 404: the database is not updated yet
  } catch (e) { /* counting never matters to the visitor */ }
};
})();
