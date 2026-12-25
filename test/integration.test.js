const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const WebSocket=require('ws');
const file=path.join('/tmp',`krikbuzz-integration-${process.pid}.json`);
process.env.KRIKBUZZ_STORE_FILE=file;process.env.JWT_SECRET='integration-secret';process.env.ADMIN_BOOTSTRAP_TOKEN='integration-bootstrap';delete process.env.GROQ_API_KEY;
const store=require('../src/store');const ai=require('../src/ai');const engine=require('../src/match-engine');const predictions=require('../src/predictions');const chat=require('../src/chat');const sim=require('../src/simulator');const {createServer}=require('../server');
let server,base,fan,admin;
async function resetMatch(overLimit=50){return store.mutate(s=>{s.matches.demo=store.makeMatch(overLimit);s.matches.demo.status='LIVE';s.matches.demo.inningsState='IN_PROGRESS';s.matches.demo.simulationPaused=false;s.predictions=[];s.chat=[];s.commentary=[];});}
async function request(path,options={}){const r=await fetch(base+path,{...options,headers:{'content-type':'application/json',...(options.headers||{})}});let data={};try{data=await r.json();}catch{}return {status:r.status,data};}
async function start(){server=createServer();await new Promise(resolve=>server.listen(0,resolve));base=`http://127.0.0.1:${server.address().port}`;ai.setProvider(async ({system})=>system.includes('Classify')?'ALLOW':'Grounded commentary from supplied facts.');await resetMatch();}
async function stop(){sim.reset();await new Promise(resolve=>server.close(resolve));}
test.before(async()=>{await start();const signup=await request('/api/auth/signup',{method:'POST',body:JSON.stringify({email:'fan@example.com',password:'password123',name:'Fan',role:'admin'})});assert.equal(signup.status,201);fan=signup.data;});
test.after(async()=>{await stop();try{fs.unlinkSync(file);}catch{}});

test('health, public signup role stripping and secure admin bootstrap',async()=>{
  const health=await request('/api/health');assert.equal(health.status,200);assert.equal(health.data.status,'ok');
  assert.equal(fan.user.role,'fan');
  const bad=await request('/api/auth/bootstrap-admin',{method:'POST',headers:{'x-admin-bootstrap-token':'wrong'},body:JSON.stringify({email:'admin@example.com',password:'password123',name:'Admin'})});assert.equal(bad.status,403);
  const created=await request('/api/auth/bootstrap-admin',{method:'POST',headers:{'x-admin-bootstrap-token':'integration-bootstrap'},body:JSON.stringify({email:'admin@example.com',password:'password123',name:'Admin'})});assert.equal(created.status,201);admin=created.data;
  const fanLogin=await request('/api/auth/login',{method:'POST',body:JSON.stringify({email:'fan@example.com',password:'password123'})});assert.equal(fanLogin.status,200);assert.equal(fanLogin.data.user.role,'fan');
  const adminLogin=await request('/api/auth/login',{method:'POST',body:JSON.stringify({email:'admin@example.com',password:'password123'})});assert.equal(adminLogin.status,200);assert.equal(adminLogin.data.user.role,'admin');admin=adminLogin.data;
  const duplicate=await request('/api/auth/bootstrap-admin',{method:'POST',headers:{'x-admin-bootstrap-token':'integration-bootstrap'},body:JSON.stringify({email:'other@example.com',password:'password123',name:'Other'})});assert.equal(duplicate.status,409);
});

test('server enforces fan/admin authorization and rejects invalid tokens',async()=>{
  const noAuth=await request('/api/matches/demo/simulate',{method:'POST',body:JSON.stringify({action:'pause'})});assert.equal(noAuth.status,401);
  const fanDenied=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${fan.token}`},body:JSON.stringify({action:'pause'})});assert.equal(fanDenied.status,403);
  const adminAllowed=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${admin.token}`},body:JSON.stringify({action:'pause'})});assert.equal(adminAllowed.status,200);
  const resumed=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${admin.token}`},body:JSON.stringify({action:'resume'})});assert.equal(resumed.status,200);
  const malformed=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:'Bearer nope'},body:JSON.stringify({action:'pause'})});assert.equal(malformed.status,401);
  const expired=require('../src/identity').issueToken({id:'expired',email:'e',role:'admin',name:'E'},-1);const expiredResult=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${expired}`},body:JSON.stringify({action:'pause'})});assert.equal(expiredResult.status,401);
});

test('required REST contracts expose matches, replay and admin configuration',async()=>{
  await resetMatch();
  const list=await request('/api/matches');assert.equal(list.status,200);assert.equal(list.data[0].id,'demo');
  const empty=await request('/api/matches/demo/balls?since=0');assert.equal(empty.status,200);assert.deepEqual(empty.data,{balls:[]});
  const configured=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${admin.token}`},body:JSON.stringify({action:'configure',match:{venue:'Test Ground',maxOvers:2}})});assert.equal(configured.status,200);assert.equal(configured.data.match.venue,'Test Ground');
  assert.equal(configured.data.match.status,'SCHEDULED');assert.equal(configured.data.match.maxOvers,2);await sim.resume('demo');
  const delivery=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${admin.token}`},body:JSON.stringify({kind:'run',runs:4})});assert.equal(delivery.status,200);assert.equal(delivery.data.ball.type,'ball');
  const replay=await request('/api/matches/demo/balls?since=0');assert.equal(replay.data.balls[0].seq,1);assert.equal(replay.data.balls[0].runs,4);
});
test('admin can reset match state to zero while fan and user data stay protected',async()=>{
  await resetMatch(3);await engine.processDelivery('demo',{kind:'run',runs:4});
  await store.mutate(s=>{s.predictions.push({id:'old-prediction',matchId:'demo',userId:'fan-id',innings:1,over:1,bucket:'0-5',points:0});s.chat.push({id:'old-chat',matchId:'demo',text:'old'});s.commentary.push({id:'old-commentary',matchId:'demo',text:'old'});});
  const beforeUsers=(await store.get()).users.length;
  const denied=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${fan.token}`},body:JSON.stringify({action:'reset'})});assert.equal(denied.status,403);
  const result=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${admin.token}`},body:JSON.stringify({action:'reset'})});assert.equal(result.status,200);assert.equal(result.data.match.score.runs,0);assert.equal(result.data.match.score.deliveries,0);assert.equal(result.data.match.balls.length,0);
  const state=await store.get();assert.equal(state.matches.demo.maxOvers,3);assert.equal(state.matches.demo.status,'SCHEDULED');assert.equal(state.matches.demo.simulationPaused,true);assert.equal(state.users.length,beforeUsers);assert.equal(state.predictions.some(p=>p.id==='old-prediction'),false);assert.equal(state.chat.some(c=>c.id==='old-chat'),false);assert.equal(state.commentary.some(c=>c.id==='old-commentary'),false);assert.equal(sim._timers.has('demo'),false);
  const configured=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${admin.token}`},body:JSON.stringify({action:'configure',match:{name:'Tigers vs Bengals',venue:'Test Oval',maxOvers:5,teams:['Tigers','Bengals'],players:{Tigers:Array.from({length:11},(_,i)=>`T${i}`),Bengals:Array.from({length:11},(_,i)=>`B${i}`)},batting:'Tigers',bowling:'Bengals',striker:'T0',nonStriker:'T1',currentBowler:'B0'}})});assert.equal(configured.status,200);assert.equal(configured.data.match.status,'SCHEDULED');assert.deepEqual(configured.data.match.teams,['Tigers','Bengals']);assert.equal(configured.data.match.striker,'T0');assert.equal(sim._timers.has('demo'),false);assert.equal(await sim.next('demo'),null);
  await sim.resume('demo');const first=await sim.next('demo');assert.equal(first.seq,1);assert.equal(first.batter,'T0');assert.equal(first.bowler,'B0');
});
test('environment admin settings update Neon credentials and revoke previous admin access',async()=>{
  const before={email:process.env.ADMIN_EMAIL,password:process.env.ADMIN_PASSWORD,name:process.env.ADMIN_NAME,sync:process.env.ADMIN_SYNC_ON_STARTUP};
  try{
    process.env.ADMIN_EMAIL='admin@example.com';process.env.ADMIN_PASSWORD='rotated-password-123';process.env.ADMIN_NAME='Deployed Admin';process.env.ADMIN_SYNC_ON_STARTUP='false';
    assert.equal(await require('../src/identity').provisionFromEnv(),null);
    assert.equal((await request('/api/auth/login',{method:'POST',body:JSON.stringify({email:'admin@example.com',password:'password123'})})).status,200);
    process.env.ADMIN_SYNC_ON_STARTUP='true';
    await require('../src/identity').provisionFromEnv();
    await assert.rejects(()=>require('../src/identity').login({email:'admin@example.com',password:'password123'}),/incorrect/i);
    const rotated=await request('/api/auth/login',{method:'POST',body:JSON.stringify({email:'admin@example.com',password:'rotated-password-123'})});assert.equal(rotated.status,200);assert.equal(rotated.data.user.name,'Deployed Admin');
    const stale=await request('/api/matches/demo/simulate',{method:'POST',headers:{authorization:`Bearer ${admin.token}`},body:JSON.stringify({action:'pause'})});assert.equal(stale.status,401);
    process.env.ADMIN_EMAIL='render-admin@example.com';process.env.ADMIN_PASSWORD='render-password-123';process.env.ADMIN_NAME='Render Admin';
    await require('../src/identity').provisionFromEnv();
    const prior=await request('/api/auth/login',{method:'POST',body:JSON.stringify({email:'admin@example.com',password:'rotated-password-123'})});assert.equal(prior.status,200);assert.equal(prior.data.user.role,'fan');
    const current=await request('/api/auth/login',{method:'POST',body:JSON.stringify({email:'render-admin@example.com',password:'render-password-123'})});assert.equal(current.status,200);assert.equal(current.data.user.role,'admin');
  }finally{for(const [key,value] of Object.entries({ADMIN_EMAIL:before.email,ADMIN_PASSWORD:before.password,ADMIN_NAME:before.name,ADMIN_SYNC_ON_STARTUP:before.sync})){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});

test('simulator generates valid persisted sequence events and pause/resume works',async()=>{
  await resetMatch();sim.reset();
  const first=await sim.next('demo');assert.equal(first.type,'ball');assert.equal(first.seq,1);assert.equal((await store.get()).matches.demo.balls.length,1);
  await sim.pause('demo');assert.equal(await sim.next('demo'),null);await sim.resume('demo');const second=await sim.next('demo');assert.equal(second.seq,2);assert.equal((await store.get()).matches.demo.balls[1].seq,2);
  sim.start(20,'demo');assert.equal(sim.start(20,'demo'),false);await new Promise(r=>setTimeout(r,70));sim.stop('demo');const balls=(await store.get()).matches.demo.balls;assert.ok(balls.length>=3);assert.deepEqual(balls.map(b=>b.seq),balls.map((b,i)=>i+1));
});

test('predictions lock, score and order leaderboard',async()=>{
  await resetMatch();const u1={sub:'u1',name:'Alpha'},u2={sub:'u2',name:'Beta'};
  await predictions.submit('demo',u1,{innings:1,over:1,bucket:'0-5'});await assert.rejects(()=>predictions.submit('demo',u1,{innings:1,over:1,bucket:'6-10'}),/already/i);
  await predictions.submit('demo',u2,{innings:1,over:1,bucket:'6-10'});
  await engine.processDelivery('demo',{kind:'run',runs:1});await assert.rejects(()=>predictions.submit('demo',{sub:'u4',name:'Late'}, {innings:1,over:1,bucket:'0-5'}),/next over/i);await predictions.submit('demo',{sub:'u3',name:'Next Over'}, {innings:1,over:2,bucket:'0-5'});for(let i=1;i<6;i++)await engine.processDelivery('demo',{kind:'run',runs:1});
  await predictions.evaluate('demo',1,0,'6-10');const board=await predictions.leaderboard('demo');assert.equal(board[0].name,'Beta');assert.equal(board[0].points,10);assert.equal(board[1].points,3);
});

test('chat rate limit and mocked moderation reject without persistence',async()=>{
  await resetMatch();const user={sub:'chat-user',name:'Chat Fan'},realModerate=ai.moderate;ai.moderate=async()=>false;
  for(let i=0;i<5;i++)await chat.send('demo',user,`hello ${i}`);await assert.rejects(()=>chat.send('demo',user,'sixth'),e=>e.status===429);
  ai.moderate=async()=>true;const count=(await store.get()).chat.length;await assert.rejects(()=>chat.send('demo',{sub:'abuser',name:'Abuser'},'bad'),e=>e.status===422);assert.equal((await store.get()).chat.length,count);
  ai.moderate=async()=>{throw Object.assign(Error('no key'),{code:'AI_UNAVAILABLE',status:503});};await assert.rejects(()=>chat.send('demo',{sub:'no-key',name:'No Key'},'hello'),e=>e.status===503&&/GROQ_API_KEY/.test(e.message));
  ai.moderate=async()=>{throw Object.assign(Error('limited'),{status:429});};await assert.rejects(()=>chat.send('demo',{sub:'limited',name:'Limited'},'hello'),e=>e.status===503&&/rate limit/.test(e.message));assert.equal((await store.get()).chat.length,count);ai.moderate=realModerate;
});

test('mocked Groq provider produces commentary and grounded Ask the match',async()=>{
  await resetMatch();let calls=0;ai.setProvider(async ({system,user})=>{calls++;if(system.includes('Answer only'))return 'Rohit Sharma is the top scorer with 4 runs.';return 'A grounded one-line call from the supplied ball facts.';});
  await engine.processDelivery('demo',{kind:'run',runs:4});await new Promise(r=>setTimeout(r,10));assert.equal((await store.get()).commentary.at(-1).line,'A grounded one-line call from the supplied ball facts.');const answer=await ai.ask('demo','Who is the top scorer?');assert.match(answer,/Rohit Sharma/);assert.ok(calls>=2);
  ai.setProvider(async()=>{throw Error('timeout');});await assert.rejects(()=>ai.ask('demo','What is the weather?'),/timeout/);ai.setProvider(async()=> 'ALLOW');
});

test('Ask the match falls back to stored facts during provider rate limiting',async()=>{
  await resetMatch();await engine.processDelivery('demo',{kind:'run',runs:4});ai.setProvider(async()=>{throw Object.assign(Error('rate limited'),{status:429});});
  assert.equal(await ai.ask('demo','Who is the top scorer?'),'Rohit Sharma is the top scorer with 4 runs.');
  assert.match(await ai.ask('demo','What is the weather?'),/can’t answer/i);
});

test('WebSocket replay and 50-client live fanout are ordered and measured',async()=>{
  await resetMatch();for(let i=0;i<2;i++)await engine.processDelivery('demo',{kind:'run',runs:i});
  const wsUrl=`ws://127.0.0.1:${server.address().port}/ws?matchId=demo&since=0`;const replay=await new Promise((resolve,reject)=>{const ws=new WebSocket(wsUrl),got=[];ws.on('message',d=>{got.push(JSON.parse(d));if(got.length===2){ws.close();resolve(got);}});ws.on('error',reject);});assert.deepEqual(replay.map(x=>x.seq),[1,2]);
  const clients=Array.from({length:50},()=>new WebSocket(`ws://127.0.0.1:${server.address().port}/ws?matchId=demo&since=2`));await Promise.all(clients.map(ws=>new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);})));const started=performance.now();const waits=clients.map(ws=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('client timeout')),1000);ws.on('message',d=>{const event=JSON.parse(d);if(event.seq===3){clearTimeout(timer);resolve(performance.now()-started);}});ws.on('error',reject);}));await engine.processDelivery('demo',{kind:'run',runs:1});const latencies=await Promise.all(waits);const max=Math.max(...latencies);console.log(`50-client max fanout latency: ${max.toFixed(2)}ms`);assert.ok(max<1000,`max fanout latency ${max}ms`);for(const ws of clients)ws.close();
});
