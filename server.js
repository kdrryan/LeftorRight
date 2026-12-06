'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const root = __dirname;
const pub = path.join(root, 'public');
const persist = path.resolve(process.env.PERSIST_DIR || root);
const dataDir = path.join(persist, 'data');
const uploads = path.join(persist, 'uploads');
fs.mkdirSync(pub, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(uploads, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'left-or-right.sqlite'));
db.exec(`
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, category TEXT NOT NULL,
    description TEXT DEFAULT '', image TEXT NOT NULL, rating REAL DEFAULT 1000,
    votes INTEGER DEFAULT 0, active INTEGER DEFAULT 1, created TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, voter TEXT NOT NULL, pair TEXT NOT NULL,
    UNIQUE(voter,pair)
  );
`);

const PORT = Number(process.env.PORT || 3000);
const ADMIN = process.env.ADMIN_PASSWORD || '';
const SECRET = process.env.ADMIN_SESSION_SECRET || '';
const production = process.env.NODE_ENV === 'production';
const types = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp' };
const buckets = new Map();

function send(res, status, body, type='application/json; charset=utf-8') {
  const out = Buffer.isBuffer(body) ? body : Buffer.from(type.startsWith('application/json') ? JSON.stringify(body) : String(body));
  res.writeHead(status, { 'Content-Type':type, 'Content-Length':out.length, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' });
  res.end(out);
}
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split(/=(.*)/s)).filter(x => x.length > 1).map(([k,v]) => [k, decodeURIComponent(v)]));
}
function cookie(res, name, value, maxAge, httpOnly=true) {
  res.setHeader('Set-Cookie', `${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax; Max-Age=${maxAge}${httpOnly?'; HttpOnly':''}${production?'; Secure':''}`);
}
function sign(value) { return crypto.createHmac('sha256', SECRET).update(value).digest('hex'); }
function token() { const p = Date.now()+'.'+crypto.randomBytes(16).toString('hex'); return p+'.'+sign(p); }
function isAdmin(req) {
  const t = cookies(req).admin || '';
  const a = t.split('.');
  if (a.length !== 3 || !SECRET || Date.now()-Number(a[0]) > 12*60*60*1000) return false;
  const expected = Buffer.from(sign(a[0]+'.'+a[1]));
  const actual = Buffer.from(a[2]);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
function limit(key, max, ms) {
  const now=Date.now(); let b=buckets.get(key);
  if (!b || now-b.start>ms) b={start:now,count:0};
  b.count++; buckets.set(key,b); return b.count<=max;
}
async function body(req, max=7*1024*1024) {
  const parts=[]; let size=0;
  for await (const chunk of req) { size+=chunk.length; if(size>max) throw Error('Request too large'); parts.push(chunk); }
  return Buffer.concat(parts);
}
function jsonBody(buf) { try{return JSON.parse(buf.toString('utf8'));}catch{return {};} }
function imageType(b) {
  if(b.length>8 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return ['.png','image/png'];
  if(b[0]===255 && b[1]===216 && b[2]===255) return ['.jpg','image/jpeg'];
  if(b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP') return ['.webp','image/webp'];
  return null;
}
function multipart(buf, contentType) {
  const m=contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if(!m) throw Error('Invalid upload form');
  const boundary=Buffer.from('--'+(m[1]||m[2]).trim());
  const sep=Buffer.from('\r\n\r\n'); const fields={}; let file=null; let pos=buf.indexOf(boundary);
  while(pos>=0) {
    pos+=boundary.length; if(buf[pos]===45&&buf[pos+1]===45) break;
    if(buf[pos]===13&&buf[pos+1]===10) pos+=2;
    const he=buf.indexOf(sep,pos); if(he<0) break;
    const h=buf.subarray(pos,he).toString(); const next=buf.indexOf(boundary,he+4); if(next<0) break;
    let end=next; if(buf[end-2]===13&&buf[end-1]===10) end-=2;
    const d=buf.subarray(he+4,end);
    const nm=h.match(/name="([^"]+)"/i); const fn=h.match(/filename="([^"]*)"/i);
    if(nm) { if(fn&&fn[1]&&nm[1]==='image') file=Buffer.from(d); else if(!fn) fields[nm[1]]=d.toString(); }
    pos=next;
  }
  return {fields,file};
}
function admin(req,res) { if(isAdmin(req)) return true; send(res,401,{error:'Administrator sign-in required.'}); return false; }
async function api(req,res,url) {
  const route=url.pathname, method=req.method, c=cookies(req);
  if(method==='GET'&&route==='/api/state') return send(res,200,{count:db.prepare('SELECT count(*) n FROM entries WHERE active=1').get().n});
  if(method==='GET'&&route==='/api/pair') {
    const pair=db.prepare('SELECT id,title,category,description,image FROM entries WHERE active=1 ORDER BY RANDOM() LIMIT 2').all();
    return send(res,200,{pair:pair.length===2?pair:null});
  }
  if(method==='GET'&&route==='/api/leaderboard') return send(res,200,{entries:db.prepare('SELECT id,title,category,image,rating,votes FROM entries WHERE active=1 ORDER BY rating DESC,votes DESC LIMIT 30').all()});
  if(method==='POST'&&route==='/api/vote') {
    if(!limit('vote:'+req.socket.remoteAddress,30,60000)) return send(res,429,{error:'Please slow down.'});
    const b=jsonBody(await body(req,20000)); const ids=[Number(b.left),Number(b.right),Number(b.selected)];
    if(!ids.every(Number.isInteger)||ids[0]===ids[1]||!ids.slice(0,2).includes(ids[2])) return send(res,400,{error:'Invalid vote.'});
    const voter=c.voter; if(!voter) return send(res,400,{error:'Refresh and try again.'});
    const pair=ids.slice(0,2).sort((a,b)=>a-b).join(':');
    const rows=ids.slice(0,2).map(id=>db.prepare('SELECT id,rating,active FROM entries WHERE id=?').get(id));
    if(rows.some(x=>!x||!x.active)) return send(res,409,{error:'This pair is no longer available.'});
    try { db.prepare('INSERT INTO votes(voter,pair) VALUES(?,?)').run(voter,pair); }
    catch { return send(res,409,{error:'You already voted on this pair.'}); }
    const winner=rows[ids.indexOf(ids[2])], loser=rows[1-ids.indexOf(ids[2])];
    const ew=1/(1+10**((loser.rating-winner.rating)/400));
    db.prepare('UPDATE entries SET rating=rating+?,votes=votes+1 WHERE id=?').run(32*(1-ew),winner.id);
    db.prepare('UPDATE entries SET rating=rating+?,votes=votes+1 WHERE id=?').run(-32*ew,loser.id);
    return send(res,200,{ok:true});
  }
  if(method==='POST'&&route==='/api/admin/login') {
    if(!limit('login:'+req.socket.remoteAddress,8,900000)) return send(res,429,{error:'Too many attempts. Try later.'});
    if(!ADMIN||!SECRET) return send(res,503,{error:'Set ADMIN_PASSWORD and ADMIN_SESSION_SECRET in hosting variables.'});
    const b=jsonBody(await body(req,10000));
    const a=crypto.createHash('sha256').update(String(b.password||'')).digest();
    const z=crypto.createHash('sha256').update(ADMIN).digest();
    if(!crypto.timingSafeEqual(a,z)) return send(res,401,{error:'Incorrect password.'});
    cookie(res,'admin',token(),43200); return send(res,200,{ok:true});
  }
  if(route.startsWith('/api/admin/')) {
    if(!admin(req,res)) return;
    if(method==='POST'&&route==='/api/admin/logout') { cookie(res,'admin','',0); return send(res,200,{ok:true}); }
    if(method==='GET'&&route==='/api/admin/list') return send(res,200,{entries:db.prepare('SELECT * FROM entries ORDER BY created DESC').all()});
    if(method==='POST'&&route==='/api/admin/upload') {
      const {fields,file}=multipart(await body(req),req.headers['content-type']||'');
      const title=String(fields.title||'').trim().slice(0,70), category=String(fields.category||'');
      const description=String(fields.description||'').trim().slice(0,180);
      if(title.length<2||!['artwork','club','project','event','school-life'].includes(category)||fields.permission!=='yes'||fields.content!=='yes') return send(res,400,{error:'Complete all fields and confirm image permissions.'});
      if(!file||!file.length||file.length>6*1024*1024) return send(res,400,{error:'Choose an image up to 6 MB.'});
      const kind=imageType(file); if(!kind) return send(res,400,{error:'Use a valid JPG, PNG, or WEBP image.'});
      const name=crypto.randomUUID()+kind[0]; fs.writeFileSync(path.join(uploads,name),file,{flag:'wx'});
      db.prepare('INSERT INTO entries(title,category,description,image) VALUES(?,?,?,?)').run(title,category,description,'/uploads/'+name);
      return send(res,201,{ok:true});
    }
    const match=route.match(/^\/api\/admin\/entry\/(\d+)$/);
    if(match&&method==='PATCH') { const b=jsonBody(await body(req,10000)); db.prepare('UPDATE entries SET active=? WHERE id=?').run(b.active?1:0,Number(match[1])); return send(res,200,{ok:true}); }
    if(match&&method==='DELETE') { const row=db.prepare('SELECT image FROM entries WHERE id=?').get(Number(match[1])); if(row){db.prepare('DELETE FROM entries WHERE id=?').run(Number(match[1])); try{fs.unlinkSync(path.join(uploads,path.basename(row.image)));}catch{}} return send(res,200,{ok:true}); }
  }
  return send(res,404,{error:'Not found'});
}
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  const url=new URL(req.url,'http://localhost');
  let c=cookies(req);
  if(!c.voter) { cookie(res,'voter',crypto.randomUUID(),31536000); c.voter=crypto.randomUUID(); }
  if(url.pathname.startsWith('/api/')) {
    if(['POST','PATCH','DELETE'].includes(req.method)&&req.headers.origin) {
      try{if(new URL(req.headers.origin).host!==req.headers.host)return send(res,403,{error:'Origin rejected'});}catch{return send(res,403,{error:'Origin rejected'});}
    }
    try{return await api(req,res,url);}catch(e){console.error(e);return send(res,400,{error:e.message==='Request too large'?'Request too large':'Request failed'});}
  }
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end();}
  if(url.pathname.startsWith('/uploads/')) {
    const name=path.basename(url.pathname.slice(9)); if(name!==url.pathname.slice(9)) return send(res,400,'Bad path','text/plain');
    const f=path.join(uploads,name); if(!fs.existsSync(f)) return send(res,404,'Not found','text/plain');
    res.writeHead(200,{'Content-Type':types[path.extname(f)]||'application/octet-stream','X-Content-Type-Options':'nosniff'}); return fs.createReadStream(f).pipe(res);
  }
  const rel=url.pathname==='/'?'index.html':url.pathname.replace(/^\//,'');
  const f=path.resolve(pub,rel); if(!f.startsWith(pub+path.sep)&&f!==path.join(pub,'index.html')) return send(res,403,'Forbidden','text/plain');
  const target=fs.existsSync(f)&&fs.statSync(f).isFile()?f:path.join(pub,'index.html');
  res.writeHead(200,{'Content-Type':types[path.extname(target)]||'application/octet-stream'}); fs.createReadStream(target).pipe(res);
});
server.listen(PORT,'0.0.0.0',()=>console.log('Left Or Right listening on '+PORT));
process.on('SIGTERM',()=>server.close(()=>{db.close();process.exit(0);}));
