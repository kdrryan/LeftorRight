'use strict';
const $=s=>document.querySelector(s);
let current=null;
async function api(url,opts={}){const r=await fetch(url,{credentials:'same-origin',...opts});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Request failed');return d}
function showMsg(id,msg){$(id).textContent=msg}
async function nextPair(){try{const d=await api('/api/pair');current=d.pair;if(!current){$('#pair').hidden=true;$('#skip').hidden=true;showMsg('#vote-msg','The admin needs to publish at least two approved submissions first.');return}$('#vote-msg').textContent='Pick your favourite submission.';$('#pair').hidden=false;$('#skip').hidden=false;$('#left-img').src=current[0].image;$('#right-img').src=current[1].image;$('#left-title').textContent=current[0].title;$('#right-title').textContent=current[1].title}catch(e){showMsg('#vote-msg',e.message)}}
async function vote(which){if(!current)return;try{await api('/api/vote',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({left:current[0].id,right:current[1].id,selected:current[which].id})});current=null;await nextPair()}catch(e){showMsg('#vote-msg',e.message);await nextPair()}}
$('#left-btn').onclick=()=>vote(0);$('#right-btn').onclick=()=>vote(1);$('#skip').onclick=nextPair;
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{document.querySelectorAll('.page').forEach(p=>p.hidden=true);$('#'+b.dataset.tab).hidden=false;document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x===b));if(b.dataset.tab==='vote')nextPair();if(b.dataset.tab==='top')loadTop();if(b.dataset.tab==='admin')checkAdmin()});
async function loadTop(){try{const d=await api('/api/leaderboard');$('#leaderboard').innerHTML=d.entries.map((e,i)=>'<article><div class="rank">#'+(i+1)+' · '+Math.round(e.rating)+' points</div><img src="'+e.image+'" alt=""><h3></h3><p>'+e.category+' · '+e.votes+' votes</p></article>').join('');[...$('#leaderboard').querySelectorAll('h3')].forEach((h,i)=>h.textContent=d.entries[i].title)}catch(e){$('#leaderboard').textContent=e.message}}
async function checkAdmin(){try{await api('/api/admin/list');$('#login').hidden=true;$('#dashboard').hidden=false;loadAdmin()}catch{$('#login').hidden=false;$('#dashboard').hidden=true}}
$('#login').onsubmit=async e=>{e.preventDefault();try{await api('/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('#password').value})});$('#password').value='';checkAdmin()}catch(err){showMsg('#login-msg',err.message)}};
$('#upload').addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.currentTarget;
  const button=form.querySelector('button[type="submit"]');
  const file=form.elements.image.files[0];
  if(!form.reportValidity()) { showMsg('#upload-msg','Please complete every required field.'); return; }
  if(!file) { showMsg('#upload-msg','Choose an image first.'); return; }
  if(file.size>1_400_000) { showMsg('#upload-msg','That image is too large. Choose a JPG, PNG, or WEBP under 1.4 MB.'); return; }
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)) { showMsg('#upload-msg','Use a JPG, PNG, or WEBP image.'); return; }
  button.disabled=true;
  showMsg('#upload-msg','Uploading… please keep this page open.');
  try {
    const fd=new FormData(form);
    await api('/api/admin/upload',{method:'POST',body:fd});
    form.reset();
    showMsg('#upload-msg','Picture uploaded and published.');
    await loadAdmin();
  } catch(err) {
    showMsg('#upload-msg','Upload failed: '+(err.message||'Please try again.'));
  } finally {
    button.disabled=false;
  }
});
$('#upload').elements.image.addEventListener('change',e=>{
  const file=e.target.files[0];
  if(file) showMsg('#upload-msg','Selected: '+file.name+' ('+(file.size/1024).toFixed(0)+' KB). Now tap Upload picture.');
});
$('#upload').querySelector('button').type='submit';
$('#upload').querySelector('button').addEventListener('click',()=>{
  if(!$('#upload').checkValidity()) showMsg('#upload-msg','Please complete the title, choose an image, and tick both confirmation boxes.');
});
async function loadAdmin(){try{const d=await api('/api/admin/list');$('#admin-list').innerHTML=d.entries.map((x,i)=>'<article><img src="'+x.image+'" alt=""><h3></h3><p>'+x.category+' · '+x.votes+' votes · '+(x.active?'Visible':'Hidden')+'</p><button data-hide="'+x.id+'" data-active="'+(x.active?0:1)+'">'+(x.active?'Hide':'Publish')+'</button> <button data-delete="'+x.id+'">Delete</button></article>').join('');[...$('#admin-list').querySelectorAll('h3')].forEach((h,i)=>h.textContent=d.entries[i].title);$('#admin-list').querySelectorAll('[data-hide]').forEach(b=>b.onclick=async()=>{await api('/api/admin/entry/'+b.dataset.hide,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({active:Number(b.dataset.active)})});loadAdmin()});$('#admin-list').querySelectorAll('[data-delete]').forEach(b=>b.onclick=async()=>{if(confirm('Delete this submission?')){await api('/api/admin/entry/'+b.dataset.delete,{method:'DELETE'});loadAdmin()}})}catch(e){showMsg('#login-msg',e.message)}}
$('#logout').onclick=async()=>{await api('/api/admin/logout',{method:'POST'});$('#dashboard').hidden=true;$('#login').hidden=false};
nextPair();
