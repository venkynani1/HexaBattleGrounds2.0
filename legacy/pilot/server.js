const http=require('node:http'),fs=require('node:fs'),crypto=require('node:crypto'),QR=require('./QRCode')
const id=(n=5)=>crypto.randomBytes(n).toString('hex').toUpperCase()
const roles=['Gunner','Scout','Decoder','Medic']
const host=process.env.HOST_PIN||id(),file='match.private'
const fresh=()=>({teams:[],players:[],zones:['A · Atrium','B · Lounge','C · Plaza','A · Commons','B · Garden','C · Forum'].map(name=>({name,key:id(3)})),start:0,duration:4500})
let g=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):fresh()
function save(){fs.writeFileSync(file+'.tmp',JSON.stringify(g),{mode:0o600});fs.renameSync(file+'.tmp',file)}
save()
function check(ok,msg='Unavailable'){if(!ok)throw Error(msg)}
function name(v){check(typeof v==='string'&&/^[a-z0-9 _.-]{1,24}$/i.test(v.trim()),'Use 1–24 letters, numbers, spaces or ._-');return v.trim()}
const members=t=>g.players.filter(p=>p.team===t.code)
function action(b){
 let now=Math.floor(Date.now()/1000),a=b.action,admin=b.pin===host,p=g.players.find(x=>x.token===b.token),t=p&&g.teams.find(x=>x.code===p.team)
 let clock=g.pause||now,elapsed=clock-g.start,frac=elapsed/g.duration
 let phase=g.end?'Results':!g.start?'Lobby':g.pause?'Paused':elapsed<0?'Deploy':frac>=1?'Results':frac>=.8?'Core':'Live'
 let open=g.zones.slice(0,frac>=.8&&g.start?1:frac>=.55&&g.start?4:6)
 const playing=['Live','Core'].includes(phase)
 if(playing)for(const x of g.players)if(!x.hp&&clock>=x.back)x.hp=50
 if(a==='join'){
 check(!p&&phase==='Lobby'&&roles.includes(b.role)&&g.players.length<100,'Lobby closed or already joined')
 let user=name(b.user)
 if(b.code)t=g.teams.find(x=>x.code===b.code.toUpperCase())
 else{let title=name(b.title);check(g.teams.length<25&&!g.teams.some(x=>x.title.toLowerCase()===title.toLowerCase()),'Squad unavailable')
 t={title,code:id(4),points:0,done:[],core:false};g.teams.push(t)}
 check(t,'Check invite code')
 check(!members(t).some(x=>x.role===b.role),'Choose another role')
 p={team:t.code,user,role:b.role,token:id(24),badge:id(6),hp:100,ammo:8,last:0,zone:-1,until:0,skill:0,back:0}
 g.players.push(p);return {token:p.token}
 }
 if(['reset','start','pause','resume','end','map'].includes(a)){
 check(admin,'Invalid host PIN')
 if(a==='reset'){let z=g.zones;g=fresh();g.zones=z}
 if(a==='map'){check(phase==='Lobby'&&b.names.length===6);let names=b.names.map(name);g.zones.forEach((z,i)=>z.name=names[i])}
 if(a==='start'){
 check(phase==='Lobby'&&g.teams.length,'Create a squad first')
 check(b.practice||g.teams.every(x=>members(x).length===4),'Finish all squads first')
 g.duration=b.practice?300:([60,75,90].includes(b.minutes)?b.minutes:75)*60
 g.start=now+(b.practice?5:b.fast?300:420)
 let offset=crypto.randomInt(6)
 g.teams.forEach((x,i)=>x.spawn=(i+offset)%6)
 }
 if(a==='pause'){check(playing||phase==='Deploy');g.pause=now}
 if(a==='resume'){check(g.pause);let gap=now-g.pause;g.start+=gap;for(let x of g.players)for(let k of ['until','back','last','skill'])if(x[k])x[k]+=gap;g.pause=0}
 if(a==='end')g.end=true
 return {}
 }
 check(admin||p,'Session expired')
 let z=p?.zone,round=Math.floor(elapsed/(g.duration/10)),boost=(round*7+(g.start%5))%open.length
 const valid=x=>x&&x.until>clock&&x.zone>=0&&x.zone<open.length
 const event=()=>{
 const n=round+2, k=parseInt(t.code[0],16)+2
 return [
 ['Signal gap · '+k+', '+(k+n)+', '+(k+2*n)+', ?',k+3*n],
 ['Split '+(k*4)+' cells equally among four agents. Cells each?',k],
 ['A vault doubles '+k+' credits and spends '+n+'. Remaining?',2*k-n]
 ][round%3]
 }
 const puzzle=()=>{
 let i=phase==='Core'?9:z, digits=roles.map((_,j)=>1+parseInt(t.code[j],16)%5+(i+j*3)%5)
 return {answer:digits.join(''),digits}
 }
 if(a!=='state'){
 check(p&&p.hp,'Recovering')
 if(a==='scan'){
 check(playing||phase==='Deploy','Wait for deployment')
 let i=open.findIndex(x=>x.key===b.key)
 check(i>=0,'Unknown or closed checkpoint')
 check(phase!=='Deploy'||t.spawn===i,'Visit your assigned spawn')
 p.zone=i;p.until=Math.max(clock,g.start)+300
 if(i===t.spawn&&!p.ready){p.ready=true;t.points+=10}
 return {note:'Checked in · '+open[i].name}
 }
 check(playing&&valid(p),'Check in at an open station first')
 if(a==='event'){
 check(phase==='Live'&&t.event!==round&&b.round===round,'Transmission expired')
 check(b.answer===String(event()[1]),'Try again')
 t.event=round;t.points+=60;return {note:'Signal decoded +60'}
 }
 if(a==='solve'){
 check(!t.done.includes(z)||phase==='Core'&&!t.core,'Already solved')
 check(phase!=='Core'||!t.core)
 check(b.answer===puzzle().answer,'Try again')
 let points=phase==='Core'?300:z===boost?150:100
 if(phase==='Core')t.core=true;else t.done.push(z)
 t.points+=points;for(let x of members(t)){x.ammo=8;if(x.hp)x.hp=Math.min(100,x.hp+20)}
 return {note:'Vault opened +'+points}
 }
 if(a==='heal'){
 let x=members(t).find(x=>x.role===b.target)
 check(p.role==='Medic'&&clock>=p.skill&&x&&x.zone===z&&x.hp<100,'Cannot heal now')
 x.hp=Math.min(100,x.hp+50);p.skill=clock+45;return {note:'Restored 50 HP'}
 }
 check(p.role==='Gunner','Gunner only')
 if(a==='reload'){check(clock>=p.last);p.last=clock+4;p.ammo=8;return {note:'Reloading · 4s'}}
 check(a==='fire'&&p.ammo&&clock>=p.last,'Reload or wait')
 let x=g.players.find(x=>x.badge===b.key)
 check(valid(x)&&x.zone===z&&x.team!==p.team&&x.hp,'No eligible opponent')
 p.ammo--;p.last=clock+2;x.hp=Math.max(0,x.hp-25)
 if(!x.hp){x.back=clock+45;t.points+=20}
 return {note:x.user+' · '+x.hp+' HP'}
 }
 let board=g.teams.map(x=>({title:x.title,count:members(x).length,points:x.points,core:x.core})).sort((a,b)=>b.points-a.points)
 let out={board,phase,clock,remaining:g.start?Math.max(0,elapsed<0?-elapsed:g.duration-elapsed):0,zones:open.map(x=>x.name),boost:playing?boost:-1}
 if(admin)out.stations=g.zones
 if(p&&!admin){
 Object.assign(out,{p,t,roster:members(t).map(({user,role,hp,zone,ready})=>({user,role,hp,zone,ready})),active:playing&&valid(p)})
 if(out.active){
 if(phase==='Live'&&t.event!==round){out.event=event()[0];out.round=round}
 
 if(phase==='Core'?!t.core:!t.done.includes(z)){
 const d=puzzle().digits
 out.clues=roles.map((r,i)=>r===p.role||!members(t).some(x=>x.role===r)?d[i]:null)
 }
 if(p.role==='Scout')out.signals=g.players.filter(x=>x.team!==p.team&&valid(x)&&x.zone===z&&x.hp).length
 }}
 return out
}
const files={'/':'index.html','/jsQR.js':'jsQR.js'}
function server(){return http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 try{
 if(req.method==='GET'&&Object.hasOwn(files,req.url)){
 res.setHeader('Content-Type',req.url==='/'?'text/html; charset=utf-8':'application/javascript')
 return res.end(fs.readFileSync(files[req.url]))}
 check(req.method==='POST'&&req.url==='/game'&&req.headers['content-type']==='application/json')
 let raw='';req.setEncoding('utf8');for await(let part of req){raw+=part;check(raw.length<4096)}
 let b=JSON.parse(raw),result
 if(b.action==='qr'){
 check(/^[A-F0-9]{6,12}$/.test(b.key))
 let q=new QR(1,1);q.addData(b.key);q.make()
 result=q.modules.map(row=>row.map(Number).join(''))
 }else{result=action(b);if(b.action!=='state')save()}
 res.end(JSON.stringify(result))
 }catch(e){res.statusCode=400;res.end(JSON.stringify({error:e.message}))}
})}
if(require.main===module)server().listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000),'Host PIN',host))
module.exports={action,server}
