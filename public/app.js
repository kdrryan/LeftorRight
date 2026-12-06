'use strict';
const $=s=>document.querySelector(s);
let current=null;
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
  let source=null,width=0,height=0,cleanup=()=>{};
  const header=new Uint8Array(await file.slice(0,16).arrayBuffer());
  let actualType=file.type;
  if(header[0]===0x52&&header[1]===0x49&&header[2]===0x46&&header[3]===0x46&&header[8]===0x57&&header[9]===0x45&&header[10]===0x42&&header[11]===0x50)actualType='image/webp';
  else if(header[0]===0xff&&header[1]===0xd8&&header[2]===0xff)actualType='image/jpeg';
  else if(header[0]===0x89&&header[1]===0x50&&header[2]===0x4e&&header[3]===0x47)actualType='image/png';
  const normalized=new Blob([file],{type:actualType||'application/octet-stream'});
  try{
    if(typeof createImageBitmap==='function'){
      try{source=await createImageBitmap(normalized);width=source.width;height=source.height;cleanup=()=>source.close?.()}catch(_){}
    }
    if(!source){
      const url=URL.createObjectURL(normalized);cleanup=()=>URL.revokeObjectURL(url);
      const img=new Image();img.decoding='async';img.src=url;
      await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('Browser tidak dapat membaca format gambar. Coba simpan ulang foto sebagai JPG atau PNG.'))});
      source=img;width=img.naturalWidth;height=img.naturalHeight;
    }
    if(!width||!height)throw Error('Ukuran gambar tidak terbaca.');
    const scale=Math.min(1,1280/Math.max(width,height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    const ctx=canvas.getContext('2d',{alpha:false});
    if(!ctx)throw Error('Browser tidak mendukung pemrosesan gambar.');
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    let quality=.82;
    let blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
    while(blob&&blob.size>1350000&&quality>.55){quality-=.08;blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality))}
    if(!blob||blob.size>1400000)throw Error('Gambar terlalu besar setelah dikompres.');
    return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.webp',{type:'image/webp'});
  }finally{cleanup()}
}

let pairLoading=false,votePending=false,loadingPhraseDelay=null,loadingPhraseTimer=null;
const LOADING_PHRASES=[
'Yaelah, sabar dulu 😭','Wkwkwk, bentar...','Oke, gas!','Lah, kok lama?','Sabar, lagi OTW.','Eits, tunggu dulu.','Jangan salting dulu.','Waduh, susah nih.','Anjay, lanjut!','Yaudah, next!',
'Lah, bentar napa 😭','Sabar ngab, sabar.','Otw, jangan spam.','Buset, cepet amat.','Wih, makin panas.','Waduh, dilema nih.','Gak semudah itu, bestie.','Ciee, bingung milih.','Hmm, mencurigakan.','Lah kok gitu?','Eits, jangan kabur.','Tunggu, lagi mikir.','Gas tipis-tipis.','Santai, masih ada waktu.','Wkwk, kena prank.','Ini mah susah.','Ya ampun, pilih yang mana?','Jangan bengong dong.','Satu lagi, gas!','Oke, kita lanjut.','Hmm, menarik juga.','Bro is thinking...','Loading dulu, bestie.','Sabar, server lagi kerja.','Jangan panik, aman.','Waduh, plot twist.','Lah, udah muncul lagi.','Coba tebak siapa berikutnya.','Ini baru pemanasan.','Next battle, let’s go!','Wkwkwk, lanjut!','Tenang, bukan ujian.','Pilihnya jangan pake perasaan 😭','Kiri apa kanan nih?','Fix, susah milihnya.',
'Admin tidak bertanggung jawab atas kebingunganmu.','Mohon tidak mengguncang layar.','Foto sedang mencari jati diri.','Sinyal semesta sedang diproses.','Jangan overthinking, ini cuma pilihan.','Tunggu, kami sedang memasak.','Masih loading, bukan ditinggal nikah.','Server lagi healing sebentar.','Yang sabar masuk surga.','Ini bukan buffering kehidupan.'
];
let lastLoadingPhrase=-1;
function setVoteControls(disabled){$('#left-btn').disabled=disabled;$('#right-btn').disabled=disabled;$('#skip').disabled=disabled}
function preloadImage(url){return new Promise((resolve,reject)=>{const img=new Image();img.decoding='async';img.onload=async()=>{try{if(img.decode)await img.decode()}catch(_){}resolve()};img.onerror=()=>reject(Error('Foto gagal dimuat. Periksa koneksi internet lalu coba lagi.'));img.src=url;if(img.complete&&img.naturalWidth)resolve()})}
function stopLoadingPhrases(){clearTimeout(loadingPhraseDelay);clearInterval(loadingPhraseTimer);loadingPhraseDelay=null;loadingPhraseTimer=null}
function showRandomLoadingPhrase(){let index=Math.floor(Math.random()*LOADING_PHRASES.length);if(LOADING_PHRASES.length>1&&index===lastLoadingPhrase)index=(index+1+Math.floor(Math.random()*(LOADING_PHRASES.length-1)))%LOADING_PHRASES.length;lastLoadingPhrase=index;showMsg('#vote-msg',LOADING_PHRASES[index])}
async function nextPair(){if(pairLoading)return;pairLoading=true;current=null;setVoteControls(true);$('#pair').hidden=true;$('#skip').hidden=true;showMsg('#vote-msg','');stopLoadingPhrases();loadingPhraseDelay=setTimeout(()=>{if(!pairLoading)return;showRandomLoadingPhrase();loadingPhraseTimer=setInterval(showRandomLoadingPhrase,1350)},350);try{const d=await api('/api/pair');if(!d.pair){stopLoadingPhrases();$('#pair').hidden=true;showMsg('#vote-msg',d.reason==='cooldown'?'Foto yang tersedia sedang dalam jeda 3 ronde. Admin perlu menambahkan lebih banyak foto agar voting bisa berlanjut.':'Admin harus mengunggah minimal dua karya yang disetujui terlebih dahulu.');return}const pair=d.pair;await Promise.all(pair.map(item=>preloadImage(item.image)));$('#left-img').loading='eager';$('#right-img').loading='eager';$('#left-img').draggable=false;$('#right-img').draggable=false;$('#left-img').src=pair[0].image;$('#right-img').src=pair[1].image;$('#left-title').textContent=pair[0].title;$('#right-title').textContent=pair[1].title;current=pair;$('#pair').hidden=false;$('#skip').hidden=false;stopLoadingPhrases();showMsg('#vote-msg','Pilih karya favoritmu.');setVoteControls(false)}catch(e){stopLoadingPhrases();current=null;showMsg('#vote-msg',translateError(e.message))}finally{pairLoading=false;setVoteControls(!current)}}
async function vote(which){if(!current||votePending||pairLoading)return;votePending=true;const pair=current;setVoteControls(true);showMsg('#vote-msg','Pilihan disimpan, memuat foto berikutnya…');try{await api('/api/vote',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({left:pair[0].id,right:pair[1].id,selected:pair[which].id})});current=null}catch(e){showMsg('#vote-msg',translateError(e.message));current=null}finally{votePending=false}await nextPair()}
$('#left-btn').onclick=()=>vote(0);$('#right-btn').onclick=()=>vote(1);$('#skip').onclick=nextPair;
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{document.querySelectorAll('.page').forEach(p=>p.hidden=true);$('#'+b.dataset.tab).hidden=false;document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x===b));if(b.dataset.tab==='vote')nextPair();if(b.dataset.tab==='top')loadTop();if(b.dataset.tab==='admin')checkAdmin()});
async function loadTop(){try{const d=await api('/api/leaderboard');$('#leaderboard').innerHTML=d.entries.map((e,i)=>'<article><div class="rank">#'+(i+1)+' · '+e.points+' poin</div><img loading="lazy" decoding="async" src="'+e.image+'" alt=""><h3></h3><p>'+e.votes+' suara</p></article>').join('');[...$('#leaderboard').querySelectorAll('h3')].forEach((h,i)=>h.textContent=d.entries[i].title)}catch(e){$('#leaderboard').textContent=e.message}}
async function checkAdmin(){try{await api('/api/admin/list');$('#login').hidden=true;$('#dashboard').hidden=false;loadAdmin()}catch{$('#login').hidden=false;$('#dashboard').hidden=true}}
$('#login').onsubmit=async e=>{e.preventDefault();try{await api('/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('#password').value})});$('#password').value='';checkAdmin()}catch(err){showMsg('#login-msg',translateError(err.message))}};
let selectedUploadFiles=[];
function clearUploadPreviews(){
  $('#upload-preview').replaceChildren();
}
async function renderUploadPreviews(files){
  const picked=Array.from(files||[]);
  selectedUploadFiles=[];
  clearUploadPreviews();
  clearUploadPreviews();
  if(picked.length>50){
    $('#upload').elements.image.value='';
    showMsg('#upload-msg','Maksimal 50 foto dalam satu batch.');
    return;
  }
  showMsg('#upload-msg','Membaca '+picked.length+' foto dari perangkat…');
  try{
    for(const file of picked){
      const buffer=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error||Error('File tidak dapat dibaca dari perangkat.'));
        reader.onabort=()=>reject(Error('Pembacaan file dibatalkan.'));
        reader.readAsArrayBuffer(file);
      });
      selectedUploadFiles.push(new File([buffer],file.name,{type:file.type,lastModified:file.lastModified}));
    }
  }catch(err){
    selectedUploadFiles=[];
    $('#upload-preview').replaceChildren();
    showMsg('#upload-msg','Tidak bisa membaca foto dari sumber pilihan. Pilih foto yang tersimpan langsung di perangkat (bukan pratinjau cloud), lalu coba lagi. Detail: '+(err.message||'akses file gagal'));
    return;
  }
  selectedUploadFiles.forEach((file,index)=>{
    const card=document.createElement('div');
    card.className='upload-item';
    const img=document.createElement('img');
    img.alt='Pratinjau foto '+(index+1);
    img.src=URL.createObjectURL(file);
    const fields=document.createElement('div');
    fields.className='upload-item-fields';
    const filename=document.createElement('small');
    filename.textContent=file.name+' · '+(file.size/1024).toFixed(0)+' KB';
    const label=document.createElement('label');
    label.textContent='Judul foto '+(index+1);
    const input=document.createElement('input');
    input.type='text';
    input.maxLength=70;
    input.required=true;
    input.placeholder='Tulis judul untuk foto ini';
    input.dataset.uploadTitle=String(index);
    label.append(input);
    const status=document.createElement('small');
    status.className='upload-item-status';
    status.textContent='Menunggu diunggah';
    status.dataset.uploadStatus=String(index);
    fields.append(filename,label,status);
    card.append(img,fields);
    $('#upload-preview').append(card);
  });
  showMsg('#upload-msg',selectedUploadFiles.length+' foto dipilih. Isi judul setiap foto sebelum mengunggah.');
}
$('#upload').elements.image.addEventListener('change',e=>renderUploadPreviews(e.target.files));
$('#upload').addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.currentTarget;
  const button=form.querySelector('button[type="submit"]');
  if(!form.reportValidity()){showMsg('#upload-msg','Lengkapi semua kolom dan konfirmasi izin penggunaan gambar.');return;}
  const files=selectedUploadFiles.slice();
  if(!files.length){showMsg('#upload-msg','Pilih setidaknya satu foto.');return;}
  const titles=files.map((_,i)=>$('#upload-preview').querySelector('[data-upload-title="'+i+'"]').value.trim());
  if(titles.some(title=>!title)){showMsg('#upload-msg','Isi judul untuk setiap foto terlebih dahulu.');return;}
  const invalid=files.find(file=>!['image/jpeg','image/png','image/webp'].includes(file.type));
  if(invalid){showMsg('#upload-msg','Gunakan hanya foto JPG, PNG, atau WEBP.');return;}
  button.disabled=true;
  let success=0,failed=0;
  const description=form.elements.description.value;
  const permission=form.elements.permission.checked;
  const content=form.elements.content.checked;
  try{
    for(let i=0;i<files.length;i++){
      const status=$('#upload-preview').querySelector('[data-upload-status="'+i+'"]');
      status.textContent='Mengompres foto…';
      showMsg('#upload-msg','Memproses foto '+(i+1)+' dari '+files.length+'…');
      try{
        const optimized=await compressImage(files[i]);
        const fd=new FormData();
        fd.append('title',titles[i]);
        fd.append('description',description);
        fd.append('permission',permission?'yes':'');
        fd.append('content',content?'yes':'');
        fd.append('image',optimized,optimized.name);
        status.textContent='Mengunggah…';
        await api('/api/admin/upload',{method:'POST',body:fd});
        status.textContent='Berhasil diunggah';
        status.classList.add('success');
        success++;
      }catch(err){
        status.textContent='Gagal: '+translateError(err.message||'Coba lagi');
        status.classList.add('failed');
        failed++;
      }
    }
    showMsg('#upload-msg','Selesai: '+success+' berhasil, '+failed+' gagal dari '+files.length+' foto.');
    if(success>0) await loadAdmin();
    if(failed===0){
      form.reset();
      selectedUploadFiles=[];
      clearUploadPreviews();
    }
  }finally{
    button.disabled=false;
  }
});
let selectedAdminIds=new Set(),adminEntries=[];
function updateBulkDeleteUI(){
 const count=selectedAdminIds.size;
 $('#bulk-delete').disabled=count===0;
 $('#bulk-delete').textContent=count?'Hapus pilihan ('+count+')':'Hapus pilihan';
 $('#admin-select-all').checked=adminEntries.length>0&&adminEntries.every(x=>selectedAdminIds.has(x.id));
 $('#admin-select-all').indeterminate=count>0&&count<adminEntries.length;
 $('#admin-selected-count').textContent=count+' dipilih';
}
async function loadAdmin(){
 try{
  const d=await api('/api/admin/list');
  adminEntries=d.entries;
  selectedAdminIds=new Set([...selectedAdminIds].filter(id=>adminEntries.some(x=>x.id===id)));
  const list=$('#admin-list');list.replaceChildren();
  for(const x of adminEntries){
   const card=document.createElement('article');
   const selectLabel=document.createElement('label');selectLabel.className='admin-select';
   const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=selectedAdminIds.has(x.id);checkbox.setAttribute('aria-label','Pilih '+x.title);
   checkbox.addEventListener('change',()=>{if(checkbox.checked)selectedAdminIds.add(x.id);else selectedAdminIds.delete(x.id);updateBulkDeleteUI()});
   selectLabel.append(checkbox,document.createTextNode(' Pilih'));
   const img=document.createElement('img');img.loading='lazy';img.decoding='async';img.src=x.image;img.alt='';
   const title=document.createElement('h3');title.textContent=x.title;
   const info=document.createElement('p');info.textContent=x.votes+' votes · '+(x.active?'Ditampilkan':'Disembunyikan');
   const hide=document.createElement('button');hide.textContent=x.active?'Sembunyikan':'Tampilkan';
   hide.addEventListener('click',async()=>{try{await api('/api/admin/entry/'+x.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({active:x.active?0:1})});await loadAdmin()}catch(e){showMsg('#admin-msg',translateError(e.message))}});
   const del=document.createElement('button');del.dataset.delete=x.id;del.textContent='Hapus';
   del.addEventListener('click',async()=>{if(confirm('Hapus karya ini?')){try{await api('/api/admin/entry/'+x.id,{method:'DELETE'});selectedAdminIds.delete(x.id);await loadAdmin()}catch(e){showMsg('#admin-msg',translateError(e.message))}}});
   card.append(selectLabel,img,title,info,hide,del);list.append(card);
  }
  updateBulkDeleteUI();
 }catch(e){showMsg('#login-msg',translateError(e.message))}
}
$('#admin-select-all').addEventListener('change',()=>{
 if($('#admin-select-all').checked)adminEntries.forEach(x=>selectedAdminIds.add(x.id));
 else selectedAdminIds.clear();
 $('#admin-list').querySelectorAll('.admin-select input').forEach(input=>{input.checked=$('#admin-select-all').checked});
 updateBulkDeleteUI();
});
$('#bulk-delete').addEventListener('click',async()=>{
 const ids=[...selectedAdminIds];
 if(!ids.length)return;
 if(!confirm('Hapus '+ids.length+' karya yang dipilih? Tindakan ini tidak dapat dibatalkan.'))return;
 const button=$('#bulk-delete');button.disabled=true;
 let deleted=0,failed=0;
 for(const id of ids){
  try{await api('/api/admin/entry/'+id,{method:'DELETE'});selectedAdminIds.delete(id);deleted++}
  catch(_){failed++}
  button.textContent='Menghapus… '+(deleted+failed)+'/'+ids.length;
 }
 await loadAdmin();
 showMsg('#admin-msg','Selesai: '+deleted+' berhasil dihapus'+(failed?', '+failed+' gagal.':' .'));
});
$('#logout').onclick=async()=>{await api('/api/admin/logout',{method:'POST'});$('#dashboard').hidden=true;$('#login').hidden=false};
// Deter casual image saving/opening in public pages. This is not DRM.
document.addEventListener('contextmenu',e=>{if(e.target.closest('#vote,#top'))e.preventDefault()});
document.addEventListener('dragstart',e=>{if(e.target.matches('#vote img,#top img'))e.preventDefault()});
document.addEventListener('click',e=>{if(e.target.matches('#vote img,#top img'))e.preventDefault()},true);
nextPair();
