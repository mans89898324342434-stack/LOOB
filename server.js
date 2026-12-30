// LOOB Runners server: serves the game, keeps rooms, relays players. Run: npm start
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {randomBytes,randomInt,createHash,createHmac,scryptSync,timingSafeEqual} from 'node:crypto';import {WebSocketServer} from 'ws';
const dir=path.dirname(fileURLToPath(import.meta.url)),PORT=process.env.PORT||8080,MAX=10;
// Secrets come from the host's settings, never from this file.
// ADMIN_KEY: a second code, for people you trust. It gives an [ADMIN] tag, the admin menu and the mod tools, but not the owner powers.
// MOD_KEY: 4 to 24 capital letters or numbers. Longer is much harder to guess. MOD_NAME: the owner's name. IP_HEADER: the header your host always sets itself with the visitor's address, such as cf-connecting-ip. Without it, bans behind a proxy only kick.
const KEY=/^[A-Z0-9]{4,24}$/.test(process.env.MOD_KEY||'')?process.env.MOD_KEY:null,AKEY=/^[A-Z0-9]{4,24}$/.test(process.env.ADMIN_KEY||'')?process.env.ADMIN_KEY:null,OWNER=String(process.env.MOD_NAME||'').replace(/[^A-Za-z0-9]/g,'').slice(0,16),IPH=String(process.env.IP_HEADER||'').toLowerCase();
const hash=s=>createHash('sha256').update(s).digest(),flat=s=>s.toUpperCase().replace(/0/g,'O').replace(/[1L]/g,'I').replace(/5/g,'S'),bans=new Map(),tries=new Map(),reports=[];
// CONTACT_EMAIL is shown on the privacy page.
const MAIL=/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(process.env.CONTACT_EMAIL||'')?process.env.CONTACT_EMAIL:null;
const SAY=['Be nice to each other','Server restarts soon','Event starting now'];
const TYPES={'.js':'text/javascript','.html':'text/html; charset=utf-8','.png':'image/png','.webmanifest':'application/manifest+json','.json':'application/json','.mp3':'audio/mpeg'};
const PUBLIC={'/':'index.html','/index.html':'index.html','/privacy':'privacy.html','/privacy.html':'privacy.html','/manifest.webmanifest':'manifest.webmanifest','/icon-192.png':'icon-192.png','/sounds.mp3':'sounds.mp3','/music-lob.mp3':'music-lob.mp3','/music-mall.mp3':'music-mall.mp3','/icon-512.png':'icon-512.png','/.well-known/assetlinks.json':'assetlinks.json'};
const server=http.createServer((q,r)=>{let u;try{u=decodeURIComponent(new URL(q.url,'http://x').pathname)}catch{r.writeHead(400);return r.end()}
 if(u=='/status'){r.writeHead(200,{'content-type':'application/json'});return r.end(JSON.stringify({online:all.size,rooms:rooms.size}))}
 let f=PUBLIC[u];const lib=u.match(/^\/lib\/(three|cannon-es)\/((?:[\w-]+\/)*[\w.-]+\.js)$/);if(lib&&!u.includes('..'))f='node_modules/'+lib[1]+'/'+lib[2];
 if(!f)return r.writeHead(404),r.end();
 fs.readFile(path.join(dir,f),(e,b)=>{if(e){r.writeHead(404);return r.end()}
  if(f=='index.html')b=b.toString().replaceAll('https://cdn.jsdelivr.net/npm/three@0.170.0/','/lib/three/').replaceAll('https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/','/lib/cannon-es/');
  if(f=='privacy.html')b=b.toString().replace('<!--CONTACT-->',MAIL?`Email <a href="mailto:${MAIL}">${MAIL}</a>`:'Contact details are being set up.');
  r.writeHead(200,{'content-type':TYPES[path.extname(f)]||'application/octet-stream','cache-control':lib||f.endsWith('.mp3')?'max-age=86400':'no-cache'});r.end(b)})});
// a ban is for one device, not for everybody on the same wifi. Old games that send no device number fall back to the address. Mods and the owner are never kept out
const banKey=p=>p.dev?'d'+p.dev:p.ip?'i'+p.ip:null,banLeft=p=>{const k=banKey(p);return p.mod||!k?0:Math.max(0,(bans.get(k)||0)-Date.now())};
function banned(p){const t=banLeft(p);if(!t)return false;const h=Math.ceil(t/36e5);send(p,{t:'err',m:'You are banned. '+(h>1?h+' hours':'Less than an hour')+' left'});setTimeout(()=>p.ws.close(4001),200);return true}
const all=new Map(),rooms=new Map();let nid=1,lastBan=[];
// p.mod is 2 for whoever used the code and 1 for a player they picked. Picked moderators keep a random pass until the server restarts
// a mod pass is signed with the owner's code, so it still works after a restart without a database. It only works on the device it was made for.
// Changing MOD_KEY cancels every pass. gone holds the ones the owner took back
// The owner's code alone is too short to sign with: somebody with a pass could try every code at home. So the signature also needs something long that only this server knows
const LONG=process.env.MOD_SECRET||process.env.RENDER_SERVICE_ID||'',SECRET=scryptSync('loob mods '+(KEY||''),LONG.length>=12?LONG:randomBytes(32),32),gone=new Map(),sig=(d,t,r)=>createHmac('sha256',SECRET).update(d+'.'+t+'.'+r).digest('hex').slice(0,48),mkPass=(d,r='m',t=Date.now())=>d+'.'+t+'.'+r+'.'+sig(d,t,r);
function goodPass(k,p){const m=typeof k=='string'&&/^([a-z0-9]{16,40})\.(\d{13})\.([ma])\.([0-9a-f]{48})$/.exec(k);if(!m)return null;const[,d,t,role,h]=m;if(!timingSafeEqual(Buffer.from(h),Buffer.from(sig(d,t,role))))return null;if((gone.get(d)||0)>=+t||d!=p.dev&&!d.startsWith('x0'))return null;return role}
const takeBack=d=>{if(d&&/^[a-z0-9]{16,40}$/.test(d)){gone.set(d,Date.now());if(gone.size>500)gone.delete(gone.keys().next().value)}};
// modes 1 to 3 are the online rounds, and the last number of a position message says which one a player is in
const inRound=p=>(p.mode>0&&p.mode<4||p.mode==8||p.mode==9||p.mode==10)&&Date.now()-p.seen<5000,busy=(r,no)=>[...r.players.values()].some(p=>p!==no&&inRound(p));
// whoever runs the monsters has to be in the round
const fixHost=r=>{const h=r.players.get(r.host);if(h&&inRound(h))return;const n=[...r.players.values()].find(inRound);if(n&&n.id!=r.host&&Date.now()-(r.began||0)>4000){r.host=n.id;cast(r,{t:'host',host:n.id})}};
const send=(p,m)=>{if(p.ws.readyState==1&&p.ws.bufferedAmount<1e6)p.ws.send(JSON.stringify(m))},cast=(r,m,no)=>{for(const p of r.players.values())if(p!==no)send(p,m)};
const code=()=>{let c;do c=Array.from({length:4},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ'[randomInt(24)]).join('');while(rooms.has(c));return c};
const pub=p=>({id:p.id,name:p.name,fur:p.fur,hat:p.hat,pts:p.pts,own:p.ht?0:p.mod==2?1:p.mod?2:0,adm:p.adm&&!p.ht?1:0,vip:p.vip&&!p.ht?1:0,sk:p.sk||0,hush:p.hush?1:0,lv:p.lv||1});
const look=(p,m)=>{look0(p,m);const w=String(m.name||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,10);if(p.mod==2){if(p.name!=m.name)send(p,{t:'nm',n:p.name,own:1})}else if(w&&p.name!=w)send(p,{t:'nm',n:p.name})},ownN=new Set(),look0=(p,m)=>{if(p.mod==2){const own=String(m.on||'').replace(/[^A-Za-z0-9]/g,'').slice(0,16);p.name=own||OWNER||String(m.name||'').replace(/[^A-Za-z0-9]/g,'').slice(0,16)||'OWNER';if(own){ownN.clear();ownN.add(flat(own))}}else p.name=String(m.name||'RUNNER').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,10)||'RUNNER';if(p.mod!=2&&OWNER&&(flat(OWNER).startsWith(flat(p.name))&&p.name.length>4||flat(p.name).startsWith(flat(OWNER))))p.name='RUNNER'+p.id%1e4;if(p.mod!=2)for(const o of ownN)if(flat(p.name)==o.slice(0,10)||o.length>5&&flat(p.name).startsWith(o))p.name='RUNNER'+p.id%1e4;p.fur=Math.max(0,Math.min(40,m.fur|0));p.lv=Math.max(1,Math.min(999,m.lv|0));p.ht=m.ht?1:0;p.vip=m.vip?1:0;p.sk=Math.max(0,Math.min(20,m.sk|0));p.hat=typeof m.hat=='string'?m.hat.replace(/\W/g,'').slice(0,12):null};
function leave(p){const r=p.room;if(!r)return;p.room=null;p.mode=0;r.players.delete(p.id);r.votes.delete(p.id);p.want=0;if(p.mod==2&&r.rule&&![...r.players.values()].some(x=>x.mod==2)){r.rule=null;r.lock=false;clearTimeout(r.fz);cast(r,{t:'rule',g:0,s:-1,f:0,l:0})}if(!r.players.size){clearTimeout(r.timer);rooms.delete(r.code);return}if(r.host==p.id)r.host=([...r.players.values()].find(inRound)||r.players.values().next().value).id;cast(r,{t:'left',id:p.id,host:r.host});if(r.monster==p.id)cast(r,{t:'ev',id:0,e:{k:'end',win:1,msg:'The monster left'}})}
function join(p,c){let r;if(c){r=rooms.get(c);if(!r)return send(p,{t:'err',m:'No room with that code'});if(r.lock&&p.mod!=2)return send(p,{t:'err',m:'That room is locked'});if(r.players.size>=MAX)return send(p,{t:'err',m:'That room is full'})}
 else r=[...rooms.values()].filter(x=>!x.priv&&!x.lock&&x!==p.room&&x.players.size<MAX).sort((a,b)=>b.players.size-a.players.size)[0];
 if(r&&r===p.room)return;leave(p);if(!r){r={code:code(),players:new Map(),host:p.id,votes:new Map(),priv:false};rooms.set(r.code,r)}
 cast(r,{t:'joined',p:pub(p)});r.players.set(p.id,p);p.room=r;send(p,{t:'room',code:r.code,omap:r.omap||'',id:p.id,host:r.host,players:[...r.players.values()].map(pub),online:all.size});if(r.rule)send(p,{t:'rule',...r.rule})}
const OUT=()=>randomInt(2)?'city':'forest',INM=()=>['base','school','mine'][randomInt(3)];
// the players fight back. The server keeps the monster's health
function hurtMonster(r,p,e){const m=r.players.get(r.monster),t=Date.now();if(!m||m===p||!(r.mhp>0)||!Number.isFinite(e.d)||!inRound(p)||!p.pos||!m.pos||p.pos[12]&3||t-r.began<4000||Math.hypot(p.pos[0]-m.pos[0],p.pos[2]-m.pos[2])>45)return;p.mb=Math.min(200,(p.mb??200)+(t-(p.mt||0))*.22);p.mt=t;const d=Math.min(e.d,p.mb,200);if(!(d>=1))return;p.mb-=d;r.mhp-=d;const dead=r.mhp<=0;cast(r,{t:'ev',id:p.id,e:{k:'mp',hp:Math.max(0,r.mhp/r.mmax),dead:dead?1:0}});if(dead){r.monster=0;cast(r,{t:'ev',id:p.id,e:{k:'end',win:1,msg:'THE MONSTER IS DEAD'}})}}
function begin(r,mode,map){r.began=Date.now();const ids=[...r.players.keys()];const real=ids.filter(i=>!isCam(r.players.get(i))),wish=real.filter(i=>r.players.get(i).want),pool=wish.length?wish:real.length?real:ids;r.monster=mode=='versus'&&real.length>1?pool[randomInt(pool.length)]:0;r.mhp=r.mmax=500+250*Math.max(0,real.length-2);if(r.monster)r.players.get(r.monster).want=0;r.votes.clear();clearTimeout(r.timer);r.timer=null;cast(r,{t:'start',mode,map:map||(mode=='zomb'?r.omap=OUT():INM()),monster:r.monster,seed:randomInt(1e9),ids})}
// online tag. The server decides who is it. Up to 3 players pass it on, with 4 or more everyone caught joins in
const isCam=p=>!!(p.pos&&(p.pos[12]&9)==9),inTag=p=>p.mode==8&&Date.now()-p.seen<5000,tagState=(r,x={})=>({t:'tag',it:r.tag.it,k:r.tag.k,left:Math.max(0,(r.tag.end-Date.now())/1000),...x});
function beginTag(r){const t=Date.now();r.votes.clear();clearTimeout(r.timer);r.timer=null;r.monster=0;r.tag={it:[],k:'',grace:t+6000,end:t+186000,im:new Map(),sent:0};r.omap=OUT();cast(r,{t:'start',mode:'otag',map:r.omap});cast(r,tagState(r))}
function endTag(r,msg,win){cast(r,{t:'tagend',msg,win});r.tag=null}
function stepTag(r){const g=r.tag,t=Date.now(),L=[...r.players.values()].filter(p=>inTag(p)&&!isCam(p));if(t<g.grace)return;if(!L.length){if(t>g.grace+5000)r.tag=null;return}
 const n=g.it.length;g.it=g.it.filter(i=>L.some(p=>p.id==i));let ch=n!=g.it.length,x={};if(L.length>1){if(!g.k){g.k=L.length>3?'inf':'pot';ch=true}if(!g.it.length){const p=L[randomInt(L.length)];g.it=[p.id];g.first=p.id;g.im.set('w'+p.id,t+2500);ch=true}
  if(g.k=='inf'&&L.every(p=>g.it.includes(p.id)))return endTag(r,'Everybody got caught',[g.first])}
 if(t>g.end)return endTag(r,g.k=='pot'?'Time is up. '+(r.players.get(g.it[0])?.name||'Nobody')+' was it':'Time is up. Survivors win',L.length>1?L.filter(p=>!g.it.includes(p.id)).map(p=>p.id):[]);
 if(ch||t-g.sent>2000){g.sent=t;cast(r,tagState(r,x))}}
function doTag(r,p,o){const g=r.tag,t=Date.now();if(!g||t<g.grace||!g.it.includes(p.id)||!o||!inTag(o)||!inTag(p)||g.it.includes(o.id)||(g.im.get(o.id)||0)>t||(g.im.get('w'+p.id)||0)>t)return;
 if(Math.hypot(p.pos[0]-o.pos[0],p.pos[1]-o.pos[1],p.pos[2]-o.pos[2])>4)return;if(g.k=='inf')g.it.push(o.id);else{g.it=[o.id];g.im.set(p.id,t+2500)}g.im.set('w'+o.id,t+1200);g.sent=t;cast(r,tagState(r,{by:p.id,who:o.id}))}
// player against player. Phones and headsets say what they hit; the server checks it, keeps the health and counts the kills
const PVK=15,inPvp=p=>!!p.pos&&p.mode==10&&Date.now()-p.seen<5000&&!isCam(p),pst=(r,id)=>{let a=r.pvp.s.get(id);if(!a){a={hp:100,k:0,d:0,im:Date.now()+3000,dn:0,lh:0,bud:200,bt:Date.now()};r.pvp.s.set(id,a)}return a},pvState=r=>({t:'pvs',left:Math.max(0,(r.pvp.end-Date.now())/1000),wait:Math.max(0,(r.pvp.grace-Date.now())/1000),s:[...r.pvp.s].filter(([i])=>r.players.has(i)).map(([i,a])=>[i,a.k,a.d,Math.round(a.hp),a.im>Date.now()?1:0])});
function beginPvp(r){const t=Date.now();r.votes.clear();clearTimeout(r.timer);r.timer=null;r.monster=0;r.pvp={s:new Map(),grace:t+6000,end:t+306000,sent:0};r.omap=OUT();cast(r,{t:'start',mode:'pvp',map:r.omap});cast(r,pvState(r))}
function endPvp(r,msg){const L=[...r.pvp.s].filter(([i])=>r.players.has(i)),top=Math.max(0,...L.map(([,a])=>a.k)),win=top?L.filter(([,a])=>a.k==top).map(([i])=>i):[];cast(r,pvState(r));cast(r,{t:'pvend',msg:msg||(win.length==1?r.players.get(win[0]).name+' wins with '+top+' kills':win.length?'It is a draw':'Nobody won'),win:msg?[]:win});r.pvp=null}
function stepPvp(r){const g=r.pvp,t=Date.now(),L=[...r.players.values()].filter(inPvp);if(!L.length){if(t>g.grace+5000)r.pvp=null;return}for(const p of L){const a=pst(r,p.id);if(a.dn&&a.dn<=t){a.dn=0;a.hp=100;a.im=t+2500}else if(!a.dn&&t-a.lh>5000)a.hp=Math.min(100,a.hp+6)}if(t>g.end)return endPvp(r);if(t-g.sent>950){g.sent=t;cast(r,pvState(r))}}
function pvGrab(r,p,o,e){const g=r.pvp,t=Date.now();if(t<g.grace||!inPvp(p)||!inPvp(o))return false;const A=pst(r,p.id),B=pst(r,o.id);if(A.dn||B.dn)return false;if(e.k=='grab'){if(!e.on){A.gr=null;return true}if(B.im>t)return false;A.im=0;A.gr={id:o.id,t};return true}if(!A.gr||A.gr.id!=o.id)return false;if(e.k=='pull')return true;if(t-A.gr.t<450)return false;A.gr.t=t;const n=e.n===2?2:e.n===1?1:0;setImmediate(()=>{if(r.pvp===g){A.bud=Math.max(A.bud,100);doPvp(r,p,{id:o.id,d:n==2?100:30,x:n==2})}});return true}
function doPvp(r,p,m){const g=r.pvp,t=Date.now(),o=r.players.get(m.id);if(!g||t<g.grace||!o||!inPvp(p)||!inPvp(o)||!Number.isFinite(m.d))return;const A=pst(r,p.id),B=pst(r,o.id);if(A.dn||B.dn||B.im>t)return;A.bud=Math.min(260,A.bud+(t-A.bt)*.4);A.bt=t;const d=Math.min(100,m.d,A.bud);if(d<1||Math.hypot(p.pos[0]-o.pos[0],p.pos[1]-o.pos[1],p.pos[2]-o.pos[2])>150)return;A.bud-=d;if(o!==p)A.im=0;B.hp-=d;B.lh=t;const k=B.hp<=0?1:0;if(k){B.hp=0;B.d++;B.dn=t+3600;if(o!==p)A.k++}cast(r,{t:'pvh',by:p.id,who:o.id,hp:Math.round(B.hp),d:Math.round(d),x:m.x?1:0,k,n:A.k});if(k&&A.k>=PVK)endPvp(r)}
// things the owner has built. world.json, if there is one, is what a fresh server starts with
const WORLDS=['lobby','mall','forest','city','base','school','mine'],built=new Map(),MAXB=500;
function piece(o){if(!o||typeof o!='object'||!/^[a-z0-9]{4,16}$/.test(o.i)||!WORLDS.includes(o.w)||!/^[a-z]{2,10}$/.test(o.k))return null;const num=(a,n,lo,hi)=>Array.isArray(a)&&a.length==n&&a.every(Number.isFinite)?a.map(x=>Math.round(Math.max(lo,Math.min(hi,x))*1000)/1000):null,p=num(o.p,3,-900,900),r=num(o.r,2,-7,7),z=num(o.s,3,.05,60);if(!p||!r||!z)return null;const d={i:o.i,w:o.w,k:o.k,p,r,s:z,c:Math.max(0,Math.min(31,o.c|0))};if(typeof o.t=='string'&&o.t)d.t=o.t.replace(/[\u0000-\u001f<>]/g,'').slice(0,40);return d}
try{for(const o of JSON.parse(fs.readFileSync(path.join(dir,'world.json'),'utf8')).slice(0,MAXB)){const d=piece(o);if(d)built.set(d.i,d)}}catch{}
const tellAll=(m,no)=>{for(const x of all.values())if(x!==no)send(x,m)};
function buildDo(p,m){if(p.mod!=2)return;if(m.a=='put'){const d=piece(m.p);if(!d)return;if(!built.has(d.i)&&built.size>=MAXB)return send(p,{t:'say',m:'That is the most you can build: '+MAXB+' pieces'});if(!m.v)built.set(d.i,d);tellAll({t:'bd',a:'put',p:d,v:m.v?1:0},p)}
 else if(m.a=='del'){if(built.delete(m.i))tellAll({t:'bd',a:'del',i:m.i},p)}
 else if(m.a=='clear'){for(const[k,d]of built)if(d.w==m.w)built.delete(k);tellAll({t:'bd',a:'clear',w:m.w},p)}
 else if(m.a=='many'&&Array.isArray(m.l)){const l=m.l.slice(0,120).map(piece).filter(Boolean);for(const d of l)if(built.has(d.i)||built.size<MAXB)built.set(d.i,d);tellAll({t:'bd',a:'many',l},p)}
 else if(m.a=='man'){const o=p.room?.players.get(m.id);if(o&&Array.isArray(m.p)&&m.p.length==3&&m.p.every(Number.isFinite))send(o,{t:'bd',a:'man',p:m.p,m:p.pos?.[13]})}}
const wss=new WebSocketServer({server,path:'/ws',maxPayload:32768});
// the owner's menu. Only whoever used the code gets here
function ownDo(p,m){const r=p.room;if(!r)return;const u=r.rule||(r.rule={g:0,s:-1,f:0,l:0}),say=()=>cast(r,{t:'rule',...u});
 if(m.a=='grav'){u.g=u.g?0:1;say()}
 if(m.a=='sky'){u.s=u.s>=2?-1:u.s+1;say()}
 if(m.a=='lock'){u.l=u.l?0:1;r.lock=!!u.l;say()}
 if(m.a=='freeze'){u.f=u.f?0:1;clearTimeout(r.fz);if(u.f)r.fz=setTimeout(()=>{u.f=0;say()},60000);say()}
 if(m.a=='bring'&&p.pos)cast(r,{t:'bring',p:p.pos.slice(0,3),m:p.pos[13]},p);
 if(m.a=='give'&&p.mod==2){const o=r.players.get(m.id);if(!o||o===p)return send(p,{t:'say',m:'They are not in your room'});const t=Date.now();if(t-(p.gv||0)<900)return;p.gv=t;send(o,{t:'gift',n:1000,me:1});return send(p,{t:'say',m:'You gave '+o.name+' 1000 coins'})}
 if(m.a=='gift'){const t=Date.now();if(t-(r.gift||0)<60000)return send(p,{t:'say',m:'Wait a minute between gifts'});r.gift=t;cast(r,{t:'gift',n:50})}}
function modDo(p,m){const o=all.get(m.id);
 if(m.a=='list')return send(p,{t:'mods',online:all.size,players:[...all.values()].filter(x=>x!==p&&x.room).slice(0,40).map(x=>({id:x.id,name:x.name,room:x.room.code,hush:!!x.hush,mod:x.mod|0})),reports:reports.slice(-10).reverse()});
 if(m.a=='say'&&SAY[m.id])for(const x of all.values())send(x,{t:'say',m:SAY[m.id]});
 if(m.a=='stop'&&m.y!==1)return;const who=(p.ht?'A moderator':p.name)+' stopped the round';
 if(m.a=='stop'&&p.room?.pvp)endPvp(p.room,who);else if(m.a=='stop'&&p.room?.tag)endTag(p.room,who,[]);else if(m.a=='stop'&&p.room){p.room.monster=0;const e={t:'ev',id:0,e:{k:'end',win:0,msg:who}};cast(p.room,e)}
 if(m.a=='mkadmin'){if(p.mod!=2||!o||o===p||o.mod==2)return;if(o.adm)return send(p,{t:'say',m:o.name+' is already an admin'});const pd=o.dev||'x0'+randomBytes(10).toString('hex');o.mod=1;o.adm=1;o.pass=mkPass(pd,'a');if(o.hush){o.hush=false;send(o,{t:'hush',on:false})}send(o,{t:'modok',lv:1,adm:1,pass:o.pass});send(p,{t:'saved',d:pd,name:o.name,adm:1});if(o.room)cast(o.room,{t:'me',p:pub(o)},o);return}
 if(m.a=='revoke'&&p.mod==2&&typeof m.d=='string'){takeBack(m.d);send(p,{t:'unsaved',d:m.d,at:Date.now()});for(const x of all.values())if(x!==p&&x.mod==1&&(x.dev==m.d||(x.pass||'').startsWith(m.d+'.'))){x.mod=0;x.adm=0;x.pass=null;send(x,{t:'modgone'});if(x.room)cast(x.room,{t:'me',p:pub(x)},x)}return}
 if(m.a=='gone'&&p.mod==2&&Array.isArray(m.l)){for(const e of m.l.slice(0,300))if(Array.isArray(e)&&/^[a-z0-9]{16,40}$/.test(e[0])&&Number.isFinite(e[1])&&e[1]<=Date.now())gone.set(e[0],Math.max(gone.get(e[0])||0,e[1]));for(const x of all.values())if(x.mod==1&&x.pass&&!goodPass(x.pass,x)){x.mod=0;x.adm=0;x.pass=null;send(x,{t:'modgone'});if(x.room)cast(x.room,{t:'me',p:pub(x)},x)}return}
 if(m.a=='unbanall'){if(p.mod!=2)return;const n=bans.size;bans.clear();lastBan=[];return send(p,{t:'say',m:n?n+(n==1?' ban':' bans')+' removed. They can come back':'Nobody is banned'})}
 if(m.a=='unban'){const b=lastBan.pop();if(b)bans.delete(b.k);return send(p,{t:'say',m:b?b.name+' can come back':'Nobody to unban'})}
 if(!o||(o.mod|0)>=p.mod)return;
 if(m.a=='promote'&&p.mod==2&&o.mod)return send(p,{t:'say',m:o.name+' is already '+(o.adm?'an admin':'a mod')+', tag hidden'});if((m.a=='promote'||m.a=='demote')&&p.mod==2){if(m.a=='promote'&&!o.mod){const pd=o.dev||'x0'+randomBytes(10).toString('hex');o.mod=1;o.pass=mkPass(pd);send(p,{t:'saved',d:pd,name:o.name});if(o.hush){o.hush=false;send(o,{t:'hush',on:false})}send(o,{t:'modok',lv:1,pass:o.pass})}
  else if(m.a=='demote'&&o.mod){const pd=(o.pass||'').split('.')[0]||o.dev;takeBack(pd);send(p,{t:'unsaved',d:pd,at:Date.now()});o.mod=0;o.adm=0;o.pass=null;send(o,{t:'modgone'})}if(o.room)cast(o.room,{t:'me',p:pub(o)},o)}
 if(m.a=='hush'){o.hush=!!m.on;send(o,{t:'hush',on:o.hush});if(o.room)cast(o.room,{t:'me',p:pub(o)},o)}
 if(m.a=='kick'||m.a=='ban'){if(o.pass&&m.a=='ban'){const pd=o.pass.split('.')[0];takeBack(pd);send(p,{t:'unsaved',d:pd,at:Date.now()})}if(m.a=='ban'&&banKey(o)){bans.set(banKey(o),Date.now()+864e5);lastBan.push({k:banKey(o),name:o.name});if(lastBan.length>20)lastBan.shift()}if(m.h&&o.room)cast(o.room,{t:'bonk',id:o.id,k:m.a},o);send(o,{t:'err',m:m.a=='ban'?'You are banned for 24 hours':'A moderator kicked you'});leave(o);o.ws.close(4001)}
 modDo(p,{a:'list'})}
wss.on('connection',(ws,q)=>{if(all.size>=500)return ws.close();const xf=q.headers['x-forwarded-for'],ip=IPH?(String(q.headers[IPH]||'').trim()||null):xf?null:q.socket.remoteAddress;const p={ip,mod:false,hush:false,ws,id:nid++,name:'RUNNER',fur:0,hat:null,pts:0,room:null,n:0,alive:true};all.set(p.id,p);ws.on('pong',()=>p.alive=true);ws.on('error',()=>{});
 ws.on('message',d=>{if(++p.n>90)return;let m;try{m=JSON.parse(d)}catch{return}if(!m||typeof m!='object')return;const r=p.room;
  if(m.t=='modlogin'){const k=p.ip||'proxy',a=tries.get(k)||{n:0,at:Date.now()};if(Date.now()-a.at>3e4){a.n=0;a.at=Date.now()}const w=m.w==='adm'?'adm':0;if(!KEY&&!AKEY)return send(p,{t:'modno',w,m:'Mod room is not set up'});if(a.n>=5)return send(p,{t:'modno',w,busy:1,m:'Wait '+Math.max(1,Math.ceil((a.at+3e4-Date.now())/1000))+' seconds'});
   if(KEY&&typeof m.k=='string'&&timingSafeEqual(hash(m.k),hash(KEY))){tries.delete(k);if(p.dev)bans.delete('d'+p.dev);p.mod=2;if(OWNER)p.name=OWNER;send(p,{t:'modok',lv:2,name:OWNER||null});if(r)cast(r,{t:'me',p:pub(p)},p)}else if(AKEY&&typeof m.k=='string'&&timingSafeEqual(hash(m.k),hash(AKEY))){tries.delete(k);if(p.dev)bans.delete('d'+p.dev);p.adm=1;p.mod=p.mod||1;if(p.hush){p.hush=false;send(p,{t:'hush',on:false})}send(p,{t:'modok',lv:p.mod,adm:1});if(r)cast(r,{t:'me',p:pub(p)},p)}else{a.n++;if(a.n>=5)a.at=Date.now();tries.set(k,a);send(p,{t:'modno',w,m:'Wrong code'})}}
  else if(m.t=='modpass'){if(p.mod)return;const role=goodPass(m.k,p);if(role){p.mod=1;p.adm=role=='a'?1:p.adm;p.pass=m.k;send(p,{t:'modok',lv:1,pass:m.k,adm:p.adm?1:undefined});if(r)cast(r,{t:'me',p:pub(p)},p)}else send(p,{t:'modgone',q:1})}
  else if(m.t=='want'){p.want=m.on?1:0}
  else if(m.t=='own'){if(p.mod==2||p.adm&&['grav','sky','freeze','bring'].includes(m.a))ownDo(p,m)}
  else if(m.t=='mod'){if(p.mod)modDo(p,m)}
  else if(m.t=='bd'){buildDo(p,m)}
  else if(m.t=='hi'){send(p,{t:'bds',l:[...built.values()]});if(typeof m.d=='string'&&/^[a-z0-9]{16,40}$/.test(m.d)&&!p.dev)p.dev=m.d}
  else if(m.t=='join'){if(banned(p))return;look(p,m);join(p,m.code?String(m.code).toUpperCase().slice(0,4):null)}
  else if(m.t=='new'){if(banned(p))return;look(p,m);leave(p);const n={code:code(),players:new Map([[p.id,p]]),host:p.id,votes:new Map(),priv:true};rooms.set(n.code,n);p.room=n;send(p,{t:'room',code:n.code,id:p.id,host:p.id,players:[pub(p)],online:all.size})}
  else if(!r)return;
  else if(m.t=='me'){look(p,m);cast(r,{t:'me',p:pub(p)},p)}
  else if(m.t=='p'){if(Array.isArray(m.d)&&m.d.length==14&&m.d.every(Number.isFinite)){p.mode=m.d[13];p.pos=m.d;p.seen=Date.now();cast(r,{t:'p',id:p.id,d:m.d},p)}}
  else if(m.t=='ev'){const e=m.e;if(!e||typeof e!='object'||!['m','loot','end','dead','z','zh','sh','grab','rip','free','pull','lost','mh','mc','mp'].includes(e.k))return;if(e.k=='grab'||e.k=='rip'||e.k=='pull'){const o=r.players.get(e.to);if(!o||o===p||!p.pos||!o.pos||Math.hypot(p.pos[0]-o.pos[0],p.pos[1]-o.pos[1],p.pos[2]-o.pos[2])>7)return;if(r.pvp){if(!pvGrab(r,p,o,e))return}else if(!r.monster||r.monster!=p.id)return}if((e.k=='m'||e.k=='end'||e.k=='z'||e.k=='mc')&&r.host!=p.id)return;if(e.k=='mp'){hurtMonster(r,p,e);return}if(e.k=='mh'&&p.pos&&p.pos[12]&1)return;if(e.k=='zh'||e.k=='mh'){const h=r.players.get(r.host);if(h&&h!==p)send(h,{t:'ev',id:p.id,e});return}if(e.k=='end')r.monster=0;cast(r,{t:'ev',id:p.id,e},p)}
  else if(m.t=='pts'){p.pts=Math.max(0,Math.min(1e6,m.n|0));cast(r,{t:'me',p:pub(p)},p)}
  else if(m.t=='tag'){doTag(r,p,r.players.get(m.id))}
  else if(m.t=='pvp'){doPvp(r,p,m)}
  else if(m.t=='start'){if(m.mode=='pvp'&&r.pvp&&[...r.players.values()].some(x=>x!==p&&inPvp(x))){send(p,{t:'start',mode:'pvp',map:r.omap});return send(p,pvState(r))}if(m.mode=='otag'&&r.tag&&[...r.players.values()].some(x=>x!==p&&inTag(x))){send(p,{t:'start',mode:'otag',map:r.omap});return send(p,tagState(r))}if(m.mode=='zomb'&&busy(r,p)&&[...r.players.values()].every(x=>x===p||!inRound(x)||x.mode==9))return send(p,{t:'start',mode:'zomb',map:r.omap});if(busy(r,p))return send(p,{t:'say',m:'A round is running. Wait for it to end'});if(m.mode=='otag')beginTag(r);else if(m.mode=='pvp')beginPvp(r);else if(['run','survive','zomb'].includes(m.mode))begin(r,m.mode)}
  else if(m.t=='vote'){if(!['base','flood','school','mine'].includes(m.map))return;if(busy(r,p))return send(p,{t:'say',m:'A round is running. Wait for it to end'});r.votes.set(p.id,m.map);const cnt={};for(const v of r.votes.values())cnt[v]=(cnt[v]||0)+1;const go=()=>{const s=Object.entries(cnt).sort((a,b)=>b[1]-a[1]);r.timer=null;const c2={};for(const v of r.votes.values())c2[v]=(c2[v]||0)+1;const w=Object.entries(c2).sort((a,b)=>b[1]-a[1])[0];if(w&&!busy(r))begin(r,'versus',w[0])};if(r.votes.size>=r.players.size)go();else{r.ends=r.timer?r.ends:Date.now()+15000;if(!r.timer)r.timer=setTimeout(go,15000);cast(r,{t:'votes',cnt,s:Math.ceil((r.ends-Date.now())/1000)})}}
  else if(m.t=='sig'){const o=r.players.get(m.to);if(o)send(o,{t:'sig',id:p.id,d:m.d})}
  else if(m.t=='report'){const o=r.players.get(m.id);if(o&&(p.rep=(p.rep||0)+1)<=10){reports.push({at:Date.now(),about:o.name,by:p.name,room:r.code});if(reports.length>50)reports.shift()}}});
 ws.on('close',()=>{leave(p);all.delete(p.id)})});
setInterval(()=>{for(const p of all.values())p.n=0;for(const r of rooms.values())fixHost(r)},1000);
setInterval(()=>{const t=Date.now();while(reports.length&&t-reports[0].at>2592e6)reports.shift();for(const[k,v]of bans)if(v<t)bans.delete(k);for(const[k,v]of tries)if(t-v.at>6e4)tries.delete(k)},6e4);
setInterval(()=>{for(const p of all.values()){if(!p.alive){p.ws.terminate();continue}p.alive=false;p.ws.ping();send(p,{t:'online',n:all.size})}},5000);
setInterval(()=>{for(const r of rooms.values()){if(r.tag)stepTag(r);if(r.pvp)stepPvp(r)}},500);
server.listen(PORT,()=>console.log('LOOB Runners on port '+PORT));
