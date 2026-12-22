const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path')
process.chdir(fs.mkdtempSync(path.join(os.tmpdir(),'shadow-')))
process.env.HOST_PIN='test'
let time=100000
Date.now=()=>time*1000
const {action}=require('./server')
const host=(a,b={})=>action({action:a,pin:'test',...b})
const call=(token,a='state',b={})=>action({action:a,token,...b})
let players=[]
for(let i=0;i<25;i++){
 let code
 for(let role of ['Gunner','Scout','Decoder','Medic']){
 let token=action({action:'join',user:role,title:'T'+i,code,role}).token
 players.push(token);code=call(token).t.code
 if(role==='Gunner')assert.throws(()=>action({action:'join',code,user:'Extra',role}))
 }}
assert.equal(host('state').board.length,25)
host('start',{minutes:75})
let [a,s,d,m,b]=players
assert.equal(call(a).phase,'Deploy');time+=420
let key=host('state').stations[0].key
for(let x of players)call(x,'scan',{key})
let answer=players.slice(0,4).map((x,i)=>call(x).clues[i]).join('')
call(a,'solve',{answer});assert.throws(()=>call(a,'solve',{answer}))
function fire(x,y){call(x,'fire',{key:call(y).p.badge})}
assert.throws(()=>fire(s,b));assert.throws(()=>fire(a,m))
fire(b,a);assert.throws(()=>fire(b,a));call(m,'heal',{target:'Gunner'});assert.equal(call(a).p.hp,100)
for(let x of [a,s,d,m]){
 if(call(b).p.ammo<4){time+=2;call(b,'reload');time+=4}
 for(let j=0;j<4;j++){time+=2;fire(b,x)}
}
assert(call(a).roster.every(x=>!x.hp))
host('pause');time+=500;assert.equal(call(a).p.hp,0);host('resume');time+=46
assert(call(a).roster.every(x=>x.hp===50))
time+=3600;assert.equal(call(a).phase,'Core')
for(let x of [a,s,d,m])call(x,'scan',{key})
call(d,'solve',{answer:[a,s,d,m].map((x,i)=>call(x).clues[i]).join('')})
assert(call(d).t.core);time+=900;assert.equal(call(d).phase,'Results')
const QR=require('./QRCode'),decode=require('./jsQR')
for(let data of [key,call(b).p.badge]){
 const q=new QR(1,1);q.addData(data);q.make()
 const rgba=new Uint8ClampedArray(290*290*4).fill(255)
 for(let i=0;i<290*290;i++)if(q.modules[Math.floor(i/2900)-4]?.[Math.floor(i%290/10)-4])rgba.fill(0,i*4,i*4+3)
 assert.equal(decode(rgba,290,290).data,data)
}
console.log('PASS 100 simulated participants, 25 squads, roles, puzzle, combat, wipe, pause, recovery, finale, QR round trips')
