// Visitor reports shown in each place's popup. Needs reports-config.js with
// window.REPORTS = {url: 'https://xxxx.supabase.co', key: '<publishable/anon key>'}.
(()=>{
const C=window.REPORTS;if(!C||!C.url||!C.key)return;
const ST={still_there:['Still there','ok'],fenced:['Fully fenced','ok'],gate_broken:['Gate or fence broken','warn'],not_fenced:['Not fenced','bad'],closed:['Closed or gone','bad'],other:['Other','']};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const H={apikey:C.key};if(/^eyJ/.test(C.key))H.Authorization='Bearer '+C.key;
const ago=t=>{const s=(Date.now()-new Date(t))/1000;if(s<3600)return Math.max(1,Math.round(s/60))+' min ago';if(s<86400)return Math.round(s/3600)+' h ago';if(s<86400*30)return Math.round(s/86400)+' days ago';return new Date(t).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})};
const st=document.createElement('style');st.textContent=`.rep{border-top:1px solid var(--line);margin-top:8px;padding-top:8px}.rep h4{margin:0 0 4px;font:600 13px Inter,sans-serif}.rep .rl{max-height:150px;overflow:auto;font-size:13px}.rep .ri{padding:4px 0;border-bottom:1px dashed var(--line)}.rep .ri b.ok{color:var(--yes)}.rep .ri b.warn{color:var(--part)}.rep .ri b.bad{color:var(--no)}.rep .opts{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}.rep .opts label{border:1px solid var(--line);border-radius:999px;padding:3px 9px;font-size:12px;cursor:pointer}.rep .opts input{position:absolute;opacity:0}.rep .opts label:has(input:checked){background:var(--green);color:#fff;border-color:var(--green)}.rep textarea,.rep input[type=text]{width:100%;font:14px Inter,sans-serif;border:1px solid var(--line);border-radius:6px;padding:6px;background:var(--bg);color:var(--ink);margin-top:4px}.rep textarea{min-height:54px}.rep .hp{position:absolute;left:-9999px}.rep button{min-height:34px;margin-top:6px;background:var(--green);color:#fff;border:0}.rep .msg{font-size:12px;color:var(--mute)}`;document.head.append(st);
async function load(el,id){const l=el.querySelector('.rl');l.textContent='Loading reports…';
 try{const r=await fetch(`${C.url}/rest/v1/reports?select=status,comment,nickname,created_at&place_id=eq.${encodeURIComponent(id)}&order=created_at.desc&limit=20`,{headers:H});if(!r.ok)throw 0;const a=await r.json();
  l.innerHTML=a.length?a.map(x=>{const s=ST[x.status]||ST.other;return `<div class="ri"><b class="${s[1]}">${esc(s[0])}</b> · <span class="msg">${esc(ago(x.created_at))}${x.nickname?' · '+esc(x.nickname):''}</span>${x.comment?`<div>${esc(x.comment)}</div>`:''}</div>`}).join(''):'<div class="msg">No reports yet. Been here recently? Tell others what you found.</div>'}
 catch(e){l.innerHTML='<div class="msg">Reports could not be loaded right now.</div>'}upd()}
function mount(el){const id=el.dataset.id;if(el.dataset.ready)return;el.dataset.ready=1;const n='r'+Math.random().toString(36).slice(2,8);
 el.innerHTML=`<h4>Visitor reports</h4><div class="rl"></div><details ontoggle="dispatchEvent(new Event('represize'))"><summary style="cursor:pointer;margin-top:6px;font-weight:600">Add a report</summary><form><div class="opts">${Object.entries(ST).map(([k,[l]])=>`<label><input type="radio" name="${n}" value="${k}">${esc(l)}</label>`).join('')}</div><textarea maxlength="500" placeholder="What did you find? (optional, no links)" aria-label="Comment"></textarea><input type="text" maxlength="40" placeholder="Your name (optional)" aria-label="Your name"><input class="hp" type="text" tabindex="-1" autocomplete="off" aria-hidden="true"><button type="submit">Post report</button> <span class="msg"></span></form></details>`;
 const f=el.querySelector('form'),m=f.querySelector('.msg'),t0=Date.now();
 f.addEventListener('submit',async e=>{e.preventDefault();const s=f.querySelector('input[type=radio]:checked');if(!s){m.textContent='Pick what you found first.';return}
  if(f.querySelector('.hp').value||Date.now()-t0<3000){m.textContent='Thanks!';return}
  const b=f.querySelector('button');b.disabled=true;m.textContent='Posting…';
  try{const r=await fetch(`${C.url}/rest/v1/reports`,{method:'POST',headers:{...H,'Content-Type':'application/json',Prefer:'return=minimal'},body:JSON.stringify({place_id:id,status:s.value,comment:f.querySelector('textarea').value.trim()||null,nickname:f.querySelector('input[type=text]:not(.hp)').value.trim()||null})});
   if(!r.ok){let msg='Could not post your report.';try{const j=await r.json();if(j.message&&!/violates|permission/i.test(j.message))msg=j.message}catch(_){}throw new Error(msg)}
   f.reset();f.closest('details').open=false;m.textContent='';await load(el,id)}
  catch(err){m.textContent=err.message||'Could not post your report.'}finally{b.disabled=false}});
 load(el,id)}
let upd=()=>{};addEventListener('represize',()=>upd());
addEventListener('placepopup',e=>{upd=e.detail.update||(()=>{});const el=e.detail.el?.querySelector('.rep[data-id]');if(el)mount(el)});
})();
