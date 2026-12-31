const http=require("http"),fs=require("fs"),path=require("path"),crypto=require("crypto");
const PORT=process.env.PORT||3000,SUPER=process.env.SUPER_PIN||"",CONTACT=process.env.CONTACT_INFO||"";
const DATA=process.env.DATA_DIR||__dirname,FILE=path.join(DATA,"data.json"),PDIR=path.join(DATA,"photos"),PUB=path.join(__dirname,"public");
const rnd=n=>String(crypto.randomInt(10**(n-1),10**n)),safe=id=>/^[\w-]{1,40}$/.test(id);
let pool=null;
if(process.env.DATABASE_URL){const{Pool}=require("pg");pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}})}

/* ---------- données : un espace séparé par restaurant ---------- */
const BRAND0={name:"",logo:0,cover:0,slogan:"",hours:"",phone:"",whatsapp:"",maps:"",address:"",color:"#C8421E",featured:[],instagram:"",tiktok:"",facebook:""};
const DB={};
const newR=(slug,adminPin,staffPin,days)=>({slug,createdAt:Date.now(),expiresAt:days==null?null:Date.now()+days*864e5,paid:false,suspended:false,adminPin,staffPin,tables:20,orders:[],menu:[],catOrder:[],dayStart:0,brand:Object.assign({},BRAND0)});
const active=R=>!R.suspended&&(!R.expiresAt||Date.now()<R.expiresAt);
const svc=R=>({active:active(R),suspended:!!R.suspended,paid:!!R.paid,expiresAt:R.expiresAt||null,daysLeft:R.expiresAt?Math.max(0,Math.ceil((R.expiresAt-Date.now())/864e5)):null});
const migrate=(o,slug)=>{const R=newR(slug,process.env.ADMIN_PIN||rnd(6),process.env.STAFF_PIN||rnd(5),null);
 R.tables=o.tables||20;R.orders=o.orders||[];R.menu=o.menu||[];R.catOrder=o.catOrder||[];R.dayStart=o.dayStart||0;R.brand=Object.assign({},BRAND0,o.brand||{});return R};
const saveFile=()=>{fs.mkdirSync(DATA,{recursive:true});fs.writeFileSync(FILE,JSON.stringify({restaurants:DB}))};
async function load(){try{
 if(pool){
  await pool.query("create table if not exists kv(id int primary key, v jsonb)");
  await pool.query("create table if not exists photos(id text primary key, data bytea)");
  await pool.query("create table if not exists restos(slug text primary key, v jsonb)");
  const rs=await pool.query("select slug,v from restos");rs.rows.forEach(x=>{DB[x.slug]=x.v});
  if(!rs.rows.length){const old=await pool.query("select v from kv where id=1");
   if(old.rows[0]){DB.kmc=migrate(old.rows[0].v,"kmc");await pool.query("update photos set id='kmc:'||id where id not like '%:%'");await saveR("kmc");console.log("Ancien restaurant migré vers /r/kmc")}}
 }else if(fs.existsSync(FILE)){
  const j=JSON.parse(fs.readFileSync(FILE,"utf8"));
  if(j.restaurants)Object.assign(DB,j.restaurants);
  else if(j.menu){DB.kmc=migrate(j,"kmc");if(fs.existsSync(PDIR))fs.readdirSync(PDIR).filter(f=>!f.includes("__")).forEach(f=>fs.renameSync(path.join(PDIR,f),path.join(PDIR,"kmc__"+f)));saveFile()}}
 Object.values(DB).forEach(R=>{R.brand=Object.assign({},BRAND0,R.brand||{});R.catOrder=R.catOrder||[];R.orders=R.orders||[];R.menu=R.menu||[]})
}catch(e){console.error("load",e.message)}}
async function saveR(slug){const R=DB[slug];if(!R)return;try{R.orders=R.orders.slice(-1500);
 if(pool)await pool.query("insert into restos(slug,v) values($1,$2) on conflict(slug) do update set v=$2",[slug,JSON.stringify(R)]);
 else saveFile()}catch(e){console.error("save",e.message)}}

/* ---------- photos (clé = restaurant:photo) ---------- */
const pf=(s,id)=>path.join(PDIR,s+"__"+id+".jpg");
async function putPhoto(s,id,buf){if(pool)await pool.query("insert into photos(id,data) values($1,$2) on conflict(id) do update set data=$2",[s+":"+id,buf]);else{fs.mkdirSync(PDIR,{recursive:true});fs.writeFileSync(pf(s,id),buf)}}
async function getPhoto(s,id){if(pool){const r=await pool.query("select data from photos where id=$1",[s+":"+id]);return r.rows[0]&&r.rows[0].data}return fs.existsSync(pf(s,id))?fs.readFileSync(pf(s,id)):null}
async function delPhoto(s,id){if(pool)await pool.query("delete from photos where id=$1",[s+":"+id]);else if(fs.existsSync(pf(s,id)))fs.unlinkSync(pf(s,id))}
async function delAllPhotos(s){if(pool)await pool.query("delete from photos where id like $1",[s+":%"]);else if(fs.existsSync(PDIR))fs.readdirSync(PDIR).filter(f=>f.startsWith(s+"__")).forEach(f=>fs.unlinkSync(path.join(PDIR,f)))}

/* ---------- temps réel par restaurant ---------- */
const clients=new Map();
const ping=s=>(clients.get(s)||new Set()).forEach(r=>r.write("data: change\n\n"));
setInterval(()=>clients.forEach(set=>set.forEach(r=>r.write(": hb\n\n"))),25000).unref();
const changed=async q=>{await saveR(q.R.slug);ping(q.R.slug)};

/* ---------- mini serveur HTTP (sans dépendance) ---------- */
const routes=[];
function route(method,pattern,...handlers){const keys=[];const re=new RegExp("^"+pattern.replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(/:(\w+)/g,(_,k)=>{keys.push(k);return"([^/]+)"})+"/?$");routes.push({method,re,keys,handlers})}
async function run(hs,q,r){let i=0;const next=async()=>{const h=hs[i++];if(!h)return;try{await h(q,r,next)}catch(e){console.error(e);if(!r.headersSent)r.status(500).json({error:"Erreur serveur"});else r.end()}};await next()}
const readBody=(q,lim)=>new Promise(ok=>{const ch=[];let n=0,big=false;q.on("data",c=>{n+=c.length;if(n>lim)big=true;else ch.push(c)});q.on("end",()=>ok(big?null:Buffer.concat(ch)));q.on("error",()=>ok(Buffer.alloc(0)))});
const MIME={".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".png":"image/png",".jpg":"image/jpeg",".svg":"image/svg+xml",".ico":"image/x-icon",".json":"application/json"};
const serveFile=(f,r)=>fs.readFile(f,(e,b)=>{if(e){r.statusCode=404;return r.end("not found")}r.setHeader("Content-Type",MIME[path.extname(f)]||"application/octet-stream");r.setHeader("Cache-Control","no-cache");r.end(b)});
const page=(q,r)=>serveFile(path.join(PUB,"index.html"),r);

const server=http.createServer(async(q,r)=>{try{
 const u=new URL(q.url,"http://x");q.path=u.pathname;
 q.ip=(q.headers["x-forwarded-for"]||"").split(",")[0].trim()||q.socket.remoteAddress||"";
 q.get=h=>q.headers[h.toLowerCase()];
 r.status=c=>{r.statusCode=c;return r};
 r.json=o=>{if(!r.headersSent)r.setHeader("Content-Type","application/json; charset=utf-8");r.end(JSON.stringify(o))};
 r.sendStatus=c=>{r.statusCode=c;r.end()};
 r.setHeader("X-Content-Type-Options","nosniff");r.setHeader("Referrer-Policy","same-origin");
 q.body={};
 if(!["GET","HEAD","OPTIONS"].includes(q.method)){
  const ct=(q.headers["content-type"]||"").split(";")[0],raw=ct.startsWith("image/"),buf=await readBody(q,raw?900*1024:50*1024);
  if(buf===null)return r.status(413).json({error:"Fichier trop gros"});
  if(raw)q.body=buf;else if(buf.length){try{q.body=JSON.parse(buf.toString("utf8"))}catch(e){return r.status(400).json({error:"JSON invalide"})}}}
 for(const rt of routes){if(rt.method!==q.method)continue;const m=rt.re.exec(q.path);if(!m)continue;q.params={};rt.keys.forEach((k,i)=>{q.params[k]=decodeURIComponent(m[i+1])});return run(rt.handlers,q,r)}
 if(q.method==="GET"){let rel=decodeURIComponent(q.path);if(rel.endsWith("/"))rel+="index.html";const f=path.normalize(path.join(PUB,rel));
  if(!f.startsWith(PUB))return r.sendStatus(403);return fs.stat(f,(e,s)=>e||!s.isFile()?r.sendStatus(404):serveFile(f,r))}
 r.sendStatus(404)
}catch(e){console.error(e);if(!r.headersSent){r.statusCode=500;r.end()}}});

/* ---------- sécurité ---------- */
const pinOf=q=>q.get("x-pin")||"";
const fails=new Map(),locked=(q,k)=>{const f=(fails.get(k)||[]).filter(t=>Date.now()-t<600000);fails.set(k,f);return f.length>=10},
 bad=(q,r,k,m)=>{const f=fails.get(k)||[];f.push(Date.now());fails.set(k,f);r.status(401).json({error:m})},LOCK={error:"Trop d'essais, réessayez dans 10 minutes"};
const isSuper=p=>!!SUPER&&p===SUPER;
const loadR=(q,r,n)=>{const R=DB[q.params.slug];if(!R)return r.status(404).json({error:"Restaurant introuvable"});q.R=R;return n()};
const staff=(q,r,n)=>{const k=q.R.slug+q.ip,p=pinOf(q);return locked(q,k)?r.status(429).json(LOCK):p&&(p===q.R.staffPin||p===q.R.adminPin||isSuper(p))?n():bad(q,r,k,"Code incorrect")};
const admin=(q,r,n)=>{const k=q.R.slug+q.ip,p=pinOf(q);return locked(q,k)?r.status(429).json(LOCK):p&&(p===q.R.adminPin||isSuper(p))?n():bad(q,r,k,"Code admin incorrect")};
const supr=(q,r,n)=>{if(!SUPER)return r.status(503).json({error:"SUPER_PIN n'est pas défini sur l'hébergeur"});const k="super"+q.ip;return locked(q,k)?r.status(429).json(LOCK):isSuper(pinOf(q))?n():bad(q,r,k,"Code super administrateur incorrect")};
const rr=(m,p,...h)=>route(m,"/api/r/:slug"+p,loadR,...h);
const hits=new Map(),chits=new Map();
const okImg=b=>Buffer.isBuffer(b)&&b.length>=100&&((b[0]===0x89&&b[1]===0x50)||(b[0]===0xFF&&b[1]===0xD8));

/* ---------- pages ---------- */
route("GET","/health",(q,r)=>{r.setHeader("Content-Type","text/plain; charset=utf-8");r.end("ok · v6")});
route("GET","/r/:slug",page);route("GET","/r/:slug/personnel",page);route("GET","/super",page);
route("GET","/personnel",(q,r)=>{if(DB.kmc){r.statusCode=302;r.setHeader("Location","/r/kmc/personnel");return r.end()}page(q,r)});

/* ---------- API client (public) ---------- */
rr("GET","/menu",(q,r)=>r.json({tables:q.R.tables,menu:q.R.menu,brand:q.R.brand,catOrder:q.R.catOrder||[],active:active(q.R),contact:CONTACT}));
rr("GET","/events",(q,r)=>{r.writeHead(200,{"Content-Type":"text/event-stream","Cache-Control":"no-cache",Connection:"keep-alive","X-Accel-Buffering":"no"});r.write("retry: 3000\n\n");
 const s=clients.get(q.R.slug)||new Set();clients.set(q.R.slug,s);s.add(r);q.on("close",()=>s.delete(r))});
rr("GET","/photo/:id",async(q,r)=>{if(!safe(q.params.id))return r.sendStatus(400);const b=await getPhoto(q.R.slug,q.params.id);if(!b)return r.sendStatus(404);
 r.setHeader("Content-Type",b[0]===0x89?"image/png":"image/jpeg");r.setHeader("Cache-Control","public, max-age=31536000, immutable");r.end(b)});
rr("GET","/orders/table/:n",(q,r)=>r.json(q.R.orders.filter(o=>o.table===+q.params.n&&!o.kind&&o.status!=="served"&&o.status!=="cancelled").slice(-3).map(({id,total,status})=>({id,total,status}))));
rr("POST","/orders",async(q,r)=>{const R=q.R;
 if(!active(R))return r.status(403).json({error:"Ce restaurant n'accepte plus de commandes en ligne pour le moment. Appelez un serveur.",code:"expired"});
 const now=Date.now(),k=R.slug+q.ip,h=(hits.get(k)||[]).filter(t=>now-t<60000);
 if(h.length>=6)return r.status(429).json({error:"Trop de commandes, patientez une minute"});
 const t=+q.body.table,its=Array.isArray(q.body.items)?q.body.items:[];
 if(!(t>=1&&t<=R.tables))return r.status(400).json({error:"Table invalide"});
 const lines=[];let total=0;
 for(const i of its){const m=R.menu.find(x=>x.id===i.id),n=Math.floor(+i.q);
  if(!m||m.soldout||!(n>=1&&n<=20))return r.status(400).json({error:"Plat indisponible"});
  lines.push({n:m.name,q:n,p:m.price});total+=m.price*n}
 if(!lines.length)return r.status(400).json({error:"Commande vide"});
 h.push(now);hits.set(k,h);
 const id=crypto.randomUUID(),token=crypto.randomBytes(12).toString("hex");
 R.orders.push({id,token,table:t,items:lines,total,note:String(q.body.note||"").trim().slice(0,140),status:"new",ts:now});await changed(q);r.json({ok:true,id,token})});
rr("POST","/orders/:id/cancel",async(q,r)=>{const o=q.R.orders.find(x=>x.id===q.params.id),tk=q.body&&q.body.token;
 if(!o||o.kind||!tk||o.token!==tk)return r.status(403).json({error:"Annulation impossible"});
 if(o.status!=="new")return r.status(409).json({error:"La cuisine a déjà commencé. Appelez un serveur."});
 o.status="cancelled";await changed(q);r.json({ok:true})});
rr("POST","/calls",async(q,r)=>{const R=q.R,t=+q.body.table,kind=q.body.kind,now=Date.now(),k=R.slug+q.ip+":"+t,h=(chits.get(k)||[]).filter(x=>now-x<60000);
 if(!active(R))return r.status(403).json({error:"Service indisponible. Appelez un serveur.",code:"expired"});
 if(!(t>=1&&t<=R.tables)||!["serveur","addition"].includes(kind))return r.status(400).json({error:"Invalide"});
 if(h.length>=3)return r.status(429).json({error:"Patientez un instant"});
 h.push(now);chits.set(k,h);R.orders.push({id:crypto.randomUUID(),table:t,items:[],total:0,kind,status:"new",ts:now});await changed(q);r.json({ok:true})});

/* ---------- API personnel (cuisine / serveur) ---------- */
rr("GET","/staff/orders",staff,(q,r)=>r.json(q.R.orders.slice(-400).map(({token,...o})=>o)));
rr("POST","/staff/orders/:id/status",staff,async(q,r)=>{const o=q.R.orders.find(x=>x.id===q.params.id);
 if(!o||!["new","prep","ready","served","cancelled"].includes(q.body.status))return r.status(400).json({error:"Invalide"});
 o.status=q.body.status;await changed(q);r.json({ok:true})});

/* ---------- API admin du restaurant ---------- */
let TZ=process.env.RESTO_TZ||"Africa/Douala";try{new Intl.DateTimeFormat("en-CA",{timeZone:TZ})}catch(e){TZ="UTC"}
const bday=(ts,h)=>new Intl.DateTimeFormat("en-CA",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(ts-h*3600000));
const weekKeys=h=>{const t=new Date(bday(Date.now(),h)+"T12:00:00Z"),dow=(t.getUTCDay()+6)%7;return[...Array(7)].map((_,i)=>new Date(t.getTime()+(i-dow)*864e5).toISOString().slice(0,10))};
rr("GET","/admin/stats",admin,(q,r)=>{const R=q.R,h=R.dayStart||0,ok=o=>!o.kind&&o.status!=="cancelled",by={};
 R.orders.filter(ok).forEach(o=>{const k=bday(o.ts,h),d=by[k]=by[k]||{total:0,count:0,items:{}};d.total+=o.total;d.count++;o.items.forEach(i=>{d.items[i.n]=(d.items[i.n]||0)+i.q})});
 const today=bday(Date.now(),h),names=["Lun","Mar","Mer","Jeu","Ven","Sam","Dim"];
 const week=weekKeys(h).map((k,i)=>{const x=by[k]||{total:0,count:0};return{key:k,label:names[i],total:x.total,count:x.count,today:k===today,future:k>today}});
 const td=by[today]||{total:0,count:0,items:{}};
 r.json({today,dayStart:h,tz:TZ,service:svc(R),contact:CONTACT,week,weekTotal:week.reduce((a,d)=>a+d.total,0),todayTotal:td.total,todayCount:td.count,
  top:Object.entries(td.items).sort((a,b)=>b[1]-a[1]).slice(0,5),live:R.orders.filter(o=>ok(o)&&o.status!=="served").slice(-8).reverse().map(({token,...o})=>o)})});
rr("PUT","/admin/settings",admin,async(q,r)=>{const h=Math.floor(+q.body.dayStart);if(h>=0&&h<=12)q.R.dayStart=h;await changed(q);r.json({ok:true})});
rr("DELETE","/admin/orders",admin,async(q,r)=>{const R=q.R,scope=q.body&&q.body.scope;
 if(scope==="all")R.orders=[];
 else if(scope==="week"){const h=R.dayStart||0,keys=new Set(weekKeys(h));R.orders=R.orders.filter(o=>!keys.has(bday(o.ts,h)))}
 else return r.status(400).json({error:"Invalide"});
 await changed(q);r.json({ok:true})});
rr("PUT","/admin/tables",admin,async(q,r)=>{q.R.tables=Math.min(300,Math.max(1,Math.floor(+q.body.tables)||1));await changed(q);r.json({ok:true})});
rr("POST","/admin/menu",admin,async(q,r)=>{const R=q.R,{name,price,cat}=q.body;if(!name||!(+price>=0))return r.status(400).json({error:"Invalide"});
 const nid=crypto.randomUUID().slice(0,8);if(q.body.featured)R.brand.featured=[...R.brand.featured,nid].slice(-8);
 R.menu.push({id:nid,name:String(name).slice(0,60),price:+price,cat:String(cat||"Plats").slice(0,30),soldout:false});await changed(q);r.json({ok:true})});
rr("PUT","/admin/menu/:id",admin,async(q,r)=>{const m=q.R.menu.find(x=>x.id===q.params.id);if(!m)return r.status(404).json({error:"Introuvable"});
 if(q.body.price!==undefined)m.price=+q.body.price;if(q.body.soldout!==undefined)m.soldout=!!q.body.soldout;await changed(q);r.json({ok:true})});
rr("DELETE","/admin/menu/:id",admin,async(q,r)=>{if(safe(q.params.id))await delPhoto(q.R.slug,q.params.id).catch(()=>{});q.R.menu=q.R.menu.filter(x=>x.id!==q.params.id);await changed(q);r.json({ok:true})});
rr("PUT","/admin/menu/:id/photo",admin,async(q,r)=>{const m=q.R.menu.find(x=>x.id===q.params.id),b=q.body;
 if(!m||!safe(m.id)||!okImg(b)||b[0]!==0xFF)return r.status(400).json({error:"Photo invalide"});
 await putPhoto(q.R.slug,m.id,b);m.photo=Date.now();await changed(q);r.json({ok:true})});
rr("DELETE","/admin/menu/:id/photo",admin,async(q,r)=>{const m=q.R.menu.find(x=>x.id===q.params.id);if(!m)return r.status(404).json({error:"Introuvable"});
 await delPhoto(q.R.slug,m.id);delete m.photo;await changed(q);r.json({ok:true})});
rr("PUT","/admin/cats",admin,async(q,r)=>{q.R.catOrder=Array.isArray(q.body.order)?q.body.order.map(x=>String(x).slice(0,30)).slice(0,40):[];await changed(q);r.json({ok:true})});
const BF={name:60,slogan:120,hours:80,phone:30,whatsapp:30,maps:300,address:160,instagram:200,tiktok:200,facebook:200},LINKS=["maps","instagram","tiktok","facebook"];
rr("PUT","/admin/brand",admin,async(q,r)=>{const R=q.R,b=q.body||{};
 for(const k in BF){if(typeof b[k]!=="string")continue;const v=b[k].trim().slice(0,BF[k]);if(LINKS.includes(k)&&v&&!/^https?:\/\//i.test(v))continue;R.brand[k]=v}
 if(typeof b.color==="string"&&/^#[0-9a-fA-F]{6}$/.test(b.color))R.brand.color=b.color;
 if(Array.isArray(b.featured))R.brand.featured=b.featured.filter(id=>R.menu.some(m=>m.id===id)).slice(0,8);
 await changed(q);r.json({ok:true})});
for(const k of["logo","cover"]){
 rr("PUT","/admin/brand/"+k,admin,async(q,r)=>{if(!okImg(q.body))return r.status(400).json({error:"Image invalide"});await putPhoto(q.R.slug,"brand-"+k,q.body);q.R.brand[k]=Date.now();await changed(q);r.json({ok:true})});
 rr("DELETE","/admin/brand/"+k,admin,async(q,r)=>{await delPhoto(q.R.slug,"brand-"+k);q.R.brand[k]=0;await changed(q);r.json({ok:true})})}

/* ---------- API super administrateur ---------- */
const slugify=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,26);
const RESERVED=new Set(["super","api","personnel","r","health","events"]);
const info=R=>({slug:R.slug,name:R.brand.name||R.slug,adminPin:R.adminPin,staffPin:R.staffPin,tables:R.tables,orders:R.orders.length,createdAt:R.createdAt,...svc(R)});
route("GET","/api/super/restaurants",supr,(q,r)=>r.json(Object.values(DB).map(info).sort((a,b)=>a.createdAt-b.createdAt)));
route("POST","/api/super/restaurants",supr,async(q,r)=>{const name=String(q.body.name||"").trim().slice(0,60);if(!name)return r.status(400).json({error:"Nom manquant"});
 const base=slugify(name)||"resto";let s=base,i=2;while(DB[s]||RESERVED.has(s)||s.length<2)s=base.slice(0,22)+"-"+i++;
 const d=Math.floor(+q.body.days),days=d>=1&&d<=365?d:15;
 const R=newR(s,rnd(6),rnd(5),days);R.brand.name=name;DB[s]=R;await saveR(s);r.json({ok:true,...info(R)})});
route("POST","/api/super/restaurants/:slug/expiry",supr,loadR,async(q,r)=>{const R=q.R,b=q.body||{},mode=b.mode;
 if(mode==="extend"){const m=Math.min(12,Math.max(1,Math.floor(+b.months)||1)),d=new Date(Math.max(Date.now(),R.expiresAt||0));d.setMonth(d.getMonth()+m);R.expiresAt=d.getTime();R.paid=true;R.suspended=false}
 else if(mode==="addDays"){const n=Math.min(90,Math.max(1,Math.floor(+b.days)||7));R.expiresAt=Math.max(Date.now(),R.expiresAt||0)+n*864e5;R.suspended=false}
 else if(mode==="trial"){const n=Math.floor(+b.days);R.expiresAt=Date.now()+(n>=0&&n<=365?n:15)*864e5;R.paid=false;R.suspended=false}
 else if(mode==="unlimited"){R.expiresAt=null;R.suspended=false}
 else return r.status(400).json({error:"Invalide"});
 await saveR(R.slug);ping(R.slug);r.json({ok:true,...info(R)})});
route("POST","/api/super/restaurants/:slug/suspend",supr,loadR,async(q,r)=>{q.R.suspended=!!q.body.suspended;await saveR(q.R.slug);ping(q.R.slug);r.json({ok:true,...info(q.R)})});
route("POST","/api/super/restaurants/:slug/pins",supr,loadR,async(q,r)=>{q.R.adminPin=rnd(6);q.R.staffPin=rnd(5);await saveR(q.R.slug);r.json({ok:true,...info(q.R)})});
route("DELETE","/api/super/restaurants/:slug",supr,loadR,async(q,r)=>{const s=q.R.slug;if(!q.body||q.body.confirm!=="SUPPRIMER")return r.status(400).json({error:"Confirmation manquante"});
 await delAllPhotos(s);delete DB[s];if(pool)await pool.query("delete from restos where slug=$1",[s]);else saveFile();ping(s);clients.delete(s);r.json({ok:true})});

load().then(()=>{if(!SUPER)console.warn("ATTENTION : SUPER_PIN n'est pas défini, l'espace super administrateur est désactivé.");
 server.listen(PORT,()=>console.log("Resto QR (multi-restaurants) sur le port "+PORT))});
