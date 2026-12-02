const express=require("express"),path=require("path"),fs=require("fs"),crypto=require("crypto");
const PORT=process.env.PORT||3000,ADMIN=process.env.ADMIN_PIN||"1234",STAFF=process.env.STAFF_PIN||"0000";
const FILE=path.join(process.env.DATA_DIR||__dirname,"data.json");
let pool=null;
if(process.env.DATABASE_URL){const{Pool}=require("pg");pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}})}
let S={tables:20,orders:[],menu:[
 {id:"poulet",name:"Poulet braisé",price:3500,cat:"Plats",soldout:false},
 {id:"poisson",name:"Poisson braisé",price:4000,cat:"Plats",soldout:false},
 {id:"alloco",name:"Alloco",price:1500,cat:"Accompagnements",soldout:false},
 {id:"bissap",name:"Bissap",price:500,cat:"Boissons",soldout:false}]};
async function load(){try{
 if(pool){await pool.query("create table if not exists kv(id int primary key, v jsonb)");await pool.query("create table if not exists photos(id text primary key, data bytea)");const r=await pool.query("select v from kv where id=1");if(r.rows[0])S=r.rows[0].v}
 else if(fs.existsSync(FILE))S=JSON.parse(fs.readFileSync(FILE,"utf8"))}catch(e){console.error("load",e.message)}}
async function save(){try{
 S.orders=S.orders.slice(-1500);
 if(pool)await pool.query("insert into kv(id,v) values(1,$1) on conflict(id) do update set v=$1",[JSON.stringify(S)]);
 else fs.writeFileSync(FILE,JSON.stringify(S))}catch(e){console.error("save",e.message)}}
const PDIR=path.join(process.env.DATA_DIR||__dirname,"photos"),safe=id=>/^[\w-]{1,40}$/.test(id);
async function putPhoto(id,buf){if(pool)await pool.query("insert into photos(id,data) values($1,$2) on conflict(id) do update set data=$2",[id,buf]);else{fs.mkdirSync(PDIR,{recursive:true});fs.writeFileSync(path.join(PDIR,id+".jpg"),buf)}}
async function getPhoto(id){if(pool){const r=await pool.query("select data from photos where id=$1",[id]);return r.rows[0]&&r.rows[0].data}const f=path.join(PDIR,id+".jpg");return fs.existsSync(f)?fs.readFileSync(f):null}
async function delPhoto(id){if(pool)await pool.query("delete from photos where id=$1",[id]);else{const f=path.join(PDIR,id+".jpg");if(fs.existsSync(f))fs.unlinkSync(f)}}
const clients=new Set(),ping=()=>clients.forEach(r=>r.write("data: change\n\n"));
setInterval(()=>clients.forEach(r=>r.write(": hb\n\n")),25000);
const changed=async()=>{await save();ping()};
const app=express();app.set("trust proxy",true);app.disable("x-powered-by");app.use(express.json({limit:"50kb"}));app.use(express.static(path.join(__dirname,"public")));
app.get("/health",(q,r)=>r.send("ok · v5"));
app.get("/personnel",(q,r)=>r.sendFile(path.join(__dirname,"public","index.html")));
app.get("/events",(q,r)=>{r.set({"Content-Type":"text/event-stream","Cache-Control":"no-cache",Connection:"keep-alive"});r.flushHeaders();r.write("retry: 3000\n\n");clients.add(r);q.on("close",()=>clients.delete(r))});
const pin=q=>q.get("x-pin")||"";
const fails=new Map(),locked=q=>{const f=(fails.get(q.ip)||[]).filter(t=>Date.now()-t<600000);fails.set(q.ip,f);return f.length>=10},
 bad=(q,r,m)=>{const f=fails.get(q.ip)||[];f.push(Date.now());fails.set(q.ip,f);r.status(401).json({error:m})},
 LOCK={error:"Trop d'essais, réessayez dans 10 minutes"};
const staff=(q,r,n)=>locked(q)?r.status(429).json(LOCK):[STAFF,ADMIN].includes(pin(q))?n():bad(q,r,"Code incorrect");
const admin=(q,r,n)=>locked(q)?r.status(429).json(LOCK):pin(q)===ADMIN?n():bad(q,r,"Code admin incorrect");
const hits=new Map();
app.get("/api/menu",(q,r)=>r.json({tables:S.tables,menu:S.menu,brand:S.brand,catOrder:S.catOrder||[]}));
app.get("/api/orders/table/:n",(q,r)=>r.json(S.orders.filter(o=>o.table===+q.params.n&&!o.kind&&o.status!=="served"&&o.status!=="cancelled").slice(-3).map(({id,total,status})=>({id,total,status}))));
app.post("/api/orders",async(q,r)=>{
 const now=Date.now(),k=q.ip,h=(hits.get(k)||[]).filter(t=>now-t<60000);
 if(h.length>=6)return r.status(429).json({error:"Trop de commandes, patientez une minute"});
 const t=+q.body.table,its=Array.isArray(q.body.items)?q.body.items:[];
 if(!(t>=1&&t<=S.tables))return r.status(400).json({error:"Table invalide"});
 const lines=[];let total=0;
 for(const i of its){const m=S.menu.find(x=>x.id===i.id),n=Math.floor(+i.q);
  if(!m||m.soldout||!(n>=1&&n<=20))return r.status(400).json({error:"Plat indisponible"});
  lines.push({n:m.name,q:n,p:m.price});total+=m.price*n}
 if(!lines.length)return r.status(400).json({error:"Commande vide"});
 h.push(now);hits.set(k,h);
 const oid=crypto.randomUUID(),token=crypto.randomBytes(12).toString("hex");S.orders.push({id:oid,token,table:t,items:lines,total,note:String(q.body.note||"").trim().slice(0,140),status:"new",ts:now});await changed();r.json({ok:true,id:oid,token})});
app.post("/api/orders/:id/cancel",async(q,r)=>{const o=S.orders.find(x=>x.id===q.params.id),tk=q.body&&q.body.token;
 if(!o||o.kind||!tk||o.token!==tk)return r.status(403).json({error:"Annulation impossible"});
 if(o.status!=="new")return r.status(409).json({error:"La cuisine a déjà commencé. Appelez un serveur."});
 o.status="cancelled";await changed();r.json({ok:true})});
const chits=new Map();
app.post("/api/calls",(q,r)=>{const t=+q.body.table,kind=q.body.kind,now=Date.now(),k=q.ip+":"+t,h=(chits.get(k)||[]).filter(x=>now-x<60000);
 if(!(t>=1&&t<=S.tables)||!["serveur","addition"].includes(kind))return r.status(400).json({error:"Invalide"});
 if(h.length>=3)return r.status(429).json({error:"Patientez un instant"});
 h.push(now);chits.set(k,h);S.orders.push({id:crypto.randomUUID(),table:t,items:[],total:0,kind,status:"new",ts:now});changed().then(()=>r.json({ok:true}))});
app.get("/api/admin/orders",admin,(q,r)=>r.json(S.orders.map(({token,...o})=>o)));
app.get("/api/staff/orders",staff,(q,r)=>r.json(S.orders.slice(-400).map(({token,...o})=>o)));
app.post("/api/staff/orders/:id/status",staff,async(q,r)=>{const o=S.orders.find(x=>x.id===q.params.id);
 if(!o||!["new","prep","ready","served","cancelled"].includes(q.body.status))return r.status(400).json({error:"Invalide"});
 o.status=q.body.status;await changed();r.json({ok:true})});
let TZ=process.env.RESTO_TZ||"Africa/Douala";try{new Intl.DateTimeFormat("en-CA",{timeZone:TZ})}catch(e){TZ="UTC"}
const bday=(ts,h)=>new Intl.DateTimeFormat("en-CA",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(ts-h*3600000));
app.get("/api/admin/stats",admin,(q,r)=>{const h=S.dayStart||0,ok=o=>!o.kind&&o.status!=="cancelled",by={};
 S.orders.filter(ok).forEach(o=>{const k=bday(o.ts,h),d=by[k]=by[k]||{total:0,count:0,items:{}};d.total+=o.total;d.count++;o.items.forEach(i=>{d.items[i.n]=(d.items[i.n]||0)+i.q})});
 const today=bday(Date.now(),h),t=new Date(today+"T12:00:00Z"),dow=(t.getUTCDay()+6)%7,names=["Lun","Mar","Mer","Jeu","Ven","Sam","Dim"];
 const week=names.map((label,i)=>{const k=new Date(t.getTime()+(i-dow)*864e5).toISOString().slice(0,10),x=by[k]||{total:0,count:0};return{key:k,label,total:x.total,count:x.count,today:k===today,future:k>today}});
 const td=by[today]||{total:0,count:0,items:{}};
 r.json({today,dayStart:h,tz:TZ,week,weekTotal:week.reduce((a,d)=>a+d.total,0),todayTotal:td.total,todayCount:td.count,
  top:Object.entries(td.items).sort((a,b)=>b[1]-a[1]).slice(0,5),live:S.orders.filter(o=>ok(o)&&o.status!=="served").slice(-8).reverse().map(({token,...o})=>o)})});
app.put("/api/admin/settings",admin,async(q,r)=>{const h=Math.floor(+q.body.dayStart);if(h>=0&&h<=12)S.dayStart=h;await changed();r.json({ok:true})});
app.delete("/api/admin/orders",admin,async(q,r)=>{const scope=q.body&&q.body.scope;
 if(scope==="all")S.orders=[];
 else if(scope==="week"){const h=S.dayStart||0,t=new Date(bday(Date.now(),h)+"T12:00:00Z"),dow=(t.getUTCDay()+6)%7,keys=new Set([...Array(7)].map((_,i)=>new Date(t.getTime()+(i-dow)*864e5).toISOString().slice(0,10)));S.orders=S.orders.filter(o=>!keys.has(bday(o.ts,h)))}
 else return r.status(400).json({error:"Invalide"});
 await changed();r.json({ok:true})});
app.put("/api/admin/tables",admin,async(q,r)=>{S.tables=Math.min(300,Math.max(1,Math.floor(+q.body.tables)||1));await changed();r.json({ok:true})});
app.post("/api/admin/menu",admin,async(q,r)=>{const{name,price,cat}=q.body;if(!name||!(+price>=0))return r.status(400).json({error:"Invalide"});
 const nid=crypto.randomUUID().slice(0,8);if(q.body.featured)S.brand.featured=[...S.brand.featured,nid].slice(-8);S.menu.push({id:nid,name:String(name).slice(0,60),price:+price,cat:String(cat||"Plats").slice(0,30),soldout:false});await changed();r.json({ok:true})});
app.put("/api/admin/menu/:id",admin,async(q,r)=>{const m=S.menu.find(x=>x.id===q.params.id);if(!m)return r.status(404).json({error:"Introuvable"});
 if(q.body.price!==undefined)m.price=+q.body.price;if(q.body.soldout!==undefined)m.soldout=!!q.body.soldout;await changed();r.json({ok:true})});
app.put("/api/admin/cats",admin,async(q,r)=>{S.catOrder=Array.isArray(q.body.order)?q.body.order.map(x=>String(x).slice(0,30)).slice(0,40):[];await changed();r.json({ok:true})});
const BF={name:60,slogan:120,hours:80,phone:30,whatsapp:30,maps:300,address:160,instagram:200,tiktok:200,facebook:200},LINKS=["maps","instagram","tiktok","facebook"];
app.put("/api/admin/brand",admin,async(q,r)=>{const b=q.body||{};
 for(const k in BF){if(typeof b[k]!=="string")continue;const v=b[k].trim().slice(0,BF[k]);if(LINKS.includes(k)&&v&&!/^https?:\/\//i.test(v))continue;S.brand[k]=v}
 if(typeof b.color==="string"&&/^#[0-9a-fA-F]{6}$/.test(b.color))S.brand.color=b.color;
 if(Array.isArray(b.featured))S.brand.featured=b.featured.filter(id=>S.menu.some(m=>m.id===id)).slice(0,8);
 await changed();r.json({ok:true})});
app.put("/api/admin/brand/logo",admin,express.raw({type:["image/png","image/jpeg"],limit:"900kb"}),async(q,r)=>{const b=q.body,png=Buffer.isBuffer(b)&&b[0]===0x89&&b[1]===0x50,jpg=Buffer.isBuffer(b)&&b[0]===0xFF&&b[1]===0xD8;
 if(!(png||jpg)||b.length<100)return r.status(400).json({error:"Logo invalide"});
 await putPhoto("brand-logo",b);S.brand.logo=Date.now();await changed();r.json({ok:true})});
app.delete("/api/admin/brand/logo",admin,async(q,r)=>{await delPhoto("brand-logo");S.brand.logo=0;await changed();r.json({ok:true})});
app.put("/api/admin/brand/cover",admin,express.raw({type:["image/png","image/jpeg"],limit:"900kb"}),async(q,r)=>{const b=q.body,png=Buffer.isBuffer(b)&&b[0]===0x89&&b[1]===0x50,jpg=Buffer.isBuffer(b)&&b[0]===0xFF&&b[1]===0xD8;
 if(!(png||jpg)||b.length<100)return r.status(400).json({error:"Image invalide"});
 await putPhoto("brand-cover",b);S.brand.cover=Date.now();await changed();r.json({ok:true})});
app.delete("/api/admin/brand/cover",admin,async(q,r)=>{await delPhoto("brand-cover");S.brand.cover=0;await changed();r.json({ok:true})});
app.get("/api/photo/:id",async(q,r)=>{if(!safe(q.params.id))return r.sendStatus(400);try{const b=await getPhoto(q.params.id);if(!b)return r.sendStatus(404);r.set({"Content-Type":b[0]===0x89?"image/png":"image/jpeg","Cache-Control":"public, max-age=31536000, immutable"});r.send(b)}catch(e){r.sendStatus(500)}});
app.put("/api/admin/menu/:id/photo",admin,express.raw({type:"image/jpeg",limit:"900kb"}),async(q,r)=>{const m=S.menu.find(x=>x.id===q.params.id),b=q.body;
 if(!m||!safe(m.id)||!Buffer.isBuffer(b)||b.length<100||b[0]!==0xFF||b[1]!==0xD8)return r.status(400).json({error:"Photo invalide"});
 await putPhoto(m.id,b);m.photo=Date.now();await changed();r.json({ok:true})});
app.delete("/api/admin/menu/:id/photo",admin,async(q,r)=>{const m=S.menu.find(x=>x.id===q.params.id);if(!m)return r.status(404).json({error:"Introuvable"});
 await delPhoto(m.id);delete m.photo;await changed();r.json({ok:true})});
app.delete("/api/admin/menu/:id",admin,async(q,r)=>{if(safe(q.params.id))await delPhoto(q.params.id).catch(()=>{});S.menu=S.menu.filter(x=>x.id!==q.params.id);await changed();r.json({ok:true})});
load().then(()=>{S.brand=Object.assign({name:"",logo:0,cover:0,slogan:"",hours:"",phone:"",whatsapp:"",maps:"",address:"",color:"#C8421E",featured:[],instagram:"",tiktok:"",facebook:""},S.brand||{});app.listen(PORT,()=>console.log("Resto QR sur le port "+PORT))});
