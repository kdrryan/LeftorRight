'use strict';
const $=s=>document.querySelector(s);
let current=null;
const categoryNames={'artwork':'Karya seni','club':'Klub','project':'Proyek','event':'Acara','school-life':'Kegiatan sekolah'};
function categoryName(value){return categoryNames[value]||value}
function translateError(message){
 const errors={
 'You already voted on this pair.':'Sabarr.',
 'This pair is no longer available.':'Pasangan sudah tidak tersedia.',
 'Invalid vote.':'Pilihan ga valid.',
 'Please slow down.':'bentar, coba lagi.',
 'Refresh and try again.':'Refresh website.',
 'Incorrect password.':'Kata sandi salah.',
 'Too many attempts. Try later.':'Terlalu banyak percobaan. Coba lagi nanti.',
 'Administrator sign-in required.':'Silakan masuk sebagai admin.',
 'Not found.':'Tidak ditemukan.',
 'Choose an image up to 1.4 MB.':'Pilih gambar dengan ukuran maksimal 1,4 MB.',
 'Use a valid JPG, PNG, or WEBP image.':'Gunakan gambar JPG, PNG, atau WEBP yang valid.',
 'Image storage is full. Delete old pictures before adding more.':'Penyimpanan gambar penuh. Hapus gambar lama sebelum menambahkan yang baru.',
 'Complete all fields and confirm image permissions.':'Lengkapi semua kolom dan konfirmasi izin penggunaan gambar.',
 'Origin rejected.':'Permintaan ditolak.',
 'Too many attempts. Try later.':'Terlalu banyak percobaan. Coba lagi nanti.'
 };
 return errors[message]||message;
}

async function api(url,opts={}){const r=await fetch(url,{credentials:'same-origin',...opts});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(translateError(d.error||'Permintaan gagal'));return d}
function showMsg(id,msg){$(id).textContent=msg}

async function compressImage(file){
  const bitmap=await createImageBitmap(file);
  try{
    const scale=Math.min(1,1280/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext('2d',{alpha:false}).drawImage(bitmap,0,0,canvas.width,canvas.height);
    let quality=.82;
    let blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
    while(blob&&blob.size>1350000&&quality>.55){
      quality-=.08;
      blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
    }
    if(!blob||blob.size>1400000)throw Error('Gambar terlalu besar setelah dikompres.');
    return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.webp',{type:'image/webp'});
  }finally{bitmap.close?.()}
}

async function nextPair(){try{const d=await api('/api/pair');current=d.pair;if(!current){$('#pair').hidden=true;$('#skip').hidden=true;showMsg('#vote-msg','Admin harus mengunggah minimal dua karya yang disetujui terlebih dahulu.');return}$('#vote-msg').textContent='Pilih karya favoritmu.';$('#pair').hidden=false;$('#skip').hidden=false;$('#left-img').loading='eager';$('#right-img').loading='eager';$('#left-img').decoding='async';$('#right-img').decoding='async';$('#left-img').src=current[0].image;$('#right-img').src=current[1].image;$('#left-title').textContent=current[0].title;$('#right-title').textContent=current[1].title}catch(e){showMsg('#vote-msg',translateError(e.message))}}
async function vote(which){if(!current)return;try{await api('/api/vote',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({left:current[0].id,right:current[1].id,selected:current[which].id})});current=null;await nextPair()}catch(e){showMsg('#vote-msg',translateError(e.message));await nextPair()}}
$('#left-btn').onclick=()=>vote(0);$('#right-btn').onclick=()=>vote(1);$('#skip').onclick=nextPair;
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{document.querySelectorAll('.page').forEach(p=>p.hidden=true);$('#'+b.dataset.tab).hidden=false;document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x===b));if(b.dataset.tab==='vote')nextPair();if(b.dataset.tab==='top')loadTop();if(b.dataset.tab==='admin')checkAdmin()});
async function loadTop(){try{const d=await api('/api/leaderboard');$('#leaderboard').innerHTML=d.entries.map((e,i)=>'<article><div class="rank">#'+(i+1)+' · '+Math.round(e.rating)+' poin</div><img loading="lazy" decoding="async" src="'+e.image+'" alt=""><h3></h3><p>'+categoryName(e.category)+' · '+e.votes+' votes</p></article>').join('');[...$('#leaderboard').querySelectorAll('h3')].forEach((h,i)=>h.textContent=d.entries[i].title)}catch(e){$('#leaderboard').textContent=e.message}}
async function checkAdmin(){try{await api('/api/admin/list');$('#login').hidden=true;$('#dashboard').hidden=false;loadAdmin()}catch{$('#login').hidden=false;$('#dashboard').hidden=true}}
$('#login').onsubmit=async e=>{e.preventDefault();try{await api('/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('#password').value})});$('#password').value='';checkAdmin()}catch(err){showMsg('#login-msg',translateError(err.message))}};
$('#upload').addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.currentTarget;
  const button=form.querySelector('button[type="submit"]');
  const file=form.elements.image.files[0];
  if(!form.reportValidity()) { showMsg('#upload-msg','Harap lengkapi semua kolom yang wajib diisi.'); return; }
  if(!file) { showMsg('#upload-msg','Pilih gambar terlebih dahulu.'); return; }
  if(file.size>1_400_000) { showMsg('#upload-msg','Ukuran gambar terlalu besar. Pilih JPG, PNG, atau WEBP di bawah 1,4 MB.'); return; }
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)) { showMsg('#upload-msg','Gunakan gambar JPG, PNG, atau WEBP.'); return; }
  button.disabled=true;
  showMsg('#upload-msg','Mengunggah… jangan tutup halaman ini.');
  try {
    const fd=new FormData(form);
    showMsg('#upload-msg','Mengompres gambar agar lebih ringan…');
    const optimized=await compressImage(file);
    fd.set('image',optimized,optimized.name);
    showMsg('#upload-msg','Mengunggah gambar yang sudah dioptimalkan…');
    await api('/api/admin/upload',{method:'POST',body:fd});
    form.reset();
    showMsg('#upload-msg','Gambar berhasil diunggah dan ditampilkan.');
    await loadAdmin();
  } catch(err) {
    showMsg('#upload-msg','Gagal mengunggah: '+translateError(err.message||'Silakan coba lagi.'));
  } finally {
    button.disabled=false;
  }
});
$('#upload').elements.image.addEventListener('change',e=>{
  const file=e.target.files[0];
  if(file) showMsg('#upload-msg','Dipilih: '+file.name+' ('+(file.size/1024).toFixed(0)+' KB). Tekan Unggah gambar.');
});
$('#upload').querySelector('button').type='submit';
$('#upload').querySelector('button').addEventListener('click',()=>{
  if(!$('#upload').checkValidity()) showMsg('#upload-msg','Lengkapi judul, pilih gambar, dan centang kedua kotak konfirmasi.');
});
async function loadAdmin(){try{const d=await api('/api/admin/list');$('#admin-list').innerHTML=d.entries.map((x,i)=>'<article><img loading="lazy" decoding="async" src="'+x.image+'" alt=""><h3></h3><p>'+categoryName(x.category)+' · '+x.votes+' votes · '+(x.active?'Ditampilkan':'Disembunyikan')+'</p><button data-hide="'+x.id+'" data-active="'+(x.active?0:1)+'">'+(x.active?'Sembunyikan':'Tampilkan')+'</button> <button data-delete="'+x.id+'">Hapus</button></article>').join('');[...$('#admin-list').querySelectorAll('h3')].forEach((h,i)=>h.textContent=d.entries[i].title);$('#admin-list').querySelectorAll('[data-hide]').forEach(b=>b.onclick=async()=>{await api('/api/admin/entry/'+b.dataset.hide,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({active:Number(b.dataset.active)})});loadAdmin()});$('#admin-list').querySelectorAll('[data-delete]').forEach(b=>b.onclick=async()=>{if(confirm('Hapus karya ini?')){await api('/api/admin/entry/'+b.dataset.delete,{method:'DELETE'});loadAdmin()}})}catch(e){showMsg('#login-msg',translateError(e.message))}}
$('#logout').onclick=async()=>{await api('/api/admin/logout',{method:'POST'});$('#dashboard').hidden=true;$('#login').hidden=false};
nextPair();
