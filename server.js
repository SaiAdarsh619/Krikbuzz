const fs=require('node:fs');
const path=require('node:path');
try{for(const line of fs.readFileSync('.env','utf8').split(/\r?\n/)){const x=line.match(/^\s*([A-Za-z_][\w]*)\s*=\s*(.*)\s*$/);if(x&&!process.env[x[1]])process.env[x[1]]=x[2].replace(/^['"]|['"]$/g,'');}}catch{}
const http=require('node:http');
const store=require('./src/store');const identity=require('./src/identity');const engine=require('./src/match-engine');const sim=require('./src/simulator');const pred=require('./src/predictions');const chat=require('./src/chat');const ai=require('./src/ai');const realtime=require('./src/realtime');
const PORT=Number(process.env.PORT)||3000;
function json(res,status,data){res.writeHead(status,{'content-type':'application/json; charset=utf-8','access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type,x-admin-bootstrap-token','access-control-allow-methods':'GET,POST,OPTIONS'});res.end(JSON.stringify(data));}
function body(req){return new Promise((resolve,reject)=>{let data='';req.on('data',chunk=>{data+=chunk;if(data.length>1e6)reject(Object.assign(Error('Request too large'),{status:413}));});req.on('end',()=>{try{resolve(data?JSON.parse(data):{});}catch{reject(Object.assign(Error('Invalid JSON'),{status:400}));}});});}
async function auth(req,roles){const match=(req.headers.authorization||'').match(/^Bearer\s+(.+)$/);const user=match&&await identity.authenticate(match[1]);if(!user)throw Object.assign(Error('Sign in to continue.'),{status:401});if(roles&&!roles.includes(user.role))throw Object.assign(Error('You do not have permission for this action.'),{status:403});return user;}
async function matchDto(m){const state=await store.get();return {id:m.id,name:m.name,shortName:m.shortName,venue:m.venue,status:m.status,innings:m.innings,inningsState:m.inningsState,batting:m.batting,bowling:m.bowling,teams:m.teams,players:m.players,striker:m.striker,nonStriker:m.nonStriker,currentBowler:m.currentBowler,maxOvers:m.maxOvers,target:m.target,result:m.result,score:m.score,batterStats:m.batterStats,bowlerFigures:m.bowlerFigures,balls:m.balls,commentary:state.commentary.filter(c=>c.matchId===m.id).slice(-30),chat:state.chat.filter(c=>c.matchId===m.id).slice(-50)};}
async function route(req,res){
  if(req.method==='OPTIONS')return json(res,204,{});
  const url=new URL(req.url,'http://localhost'),pathname=url.pathname;
  try{
    if(req.method==='GET'&&pathname==='/api/health'){await store.initialize();return json(res,200,{status:'ok',ai:ai.unavailable()?'unavailable':'ready',database:store.usesPostgres()?'postgres':'file'});}
    if(req.method==='POST'&&pathname==='/api/auth/signup')return json(res,201,await identity.signup(await body(req)));
    if(req.method==='POST'&&pathname==='/api/auth/bootstrap-admin'){const input=await body(req);return json(res,201,await identity.bootstrap(input,req.headers['x-admin-bootstrap-token']));}
    if(req.method==='POST'&&pathname==='/api/auth/login')return json(res,200,await identity.login(await body(req)));
    if(req.method==='GET'&&pathname==='/api/matches'){const state=await store.get();return json(res,200,await Promise.all(Object.values(state.matches).map(matchDto)));}
    const matchPath=pathname.match(/^\/api\/matches\/([^/]+)(?:\/(.*))?$/);
    if(matchPath){
      const id=decodeURIComponent(matchPath[1]),action=matchPath[2]||'',state=await store.get(),match=state.matches[id];
      if(!match)return json(res,404,{error:'Match not found.'});
      if(req.method==='GET'&&!action)return json(res,200,await matchDto(match));
      if(req.method==='GET'&&action==='balls'){const since=Math.max(0,Number(url.searchParams.get('since'))||0);return json(res,200,{balls:match.balls.filter(b=>b.seq>since)});}
      if(req.method==='GET'&&action==='leaderboard')return json(res,200,{leaderboard:await pred.leaderboard(id)});
      if(req.method==='POST'&&action==='predictions')return json(res,201,await pred.submit(id,await auth(req,['fan']),await body(req)));
      if(req.method==='POST'&&action==='chat')return json(res,201,await chat.send(id,await auth(req,['fan']),(await body(req)).text));
      if(req.method==='POST'&&action==='ask'){await auth(req);const input=await body(req);return json(res,200,{answer:await ai.ask(id,String(input.question||''))});}
      if(req.method==='POST'&&action==='simulate'){
        await auth(req,['admin']);const input=await body(req);const actionName=input.action||'delivery';
        if(actionName==='pause'||actionName==='stop'){await sim.pause(id);return json(res,200,{status:'PAUSED'});}
        if(actionName==='resume'||actionName==='start'){await sim.resume(id);sim.start(3000,id);return json(res,200,{status:'LIVE'});}
        if(actionName==='reset'){const resetMatch=await sim.resetMatch(id);realtime.publishChat(id,{type:'match-reset'});return json(res,200,{status:'SCHEDULED',match:await matchDto(resetMatch)});}
        if(actionName==='configure'){const configured=await sim.configure(id,input.match||{});return json(res,200,{match:await matchDto(configured)});}
        return json(res,200,{ball:await engine.processDelivery(id,input)});
      }
    }
    if(req.method==='GET'&&(pathname==='/'||pathname==='/index.html')){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return fs.createReadStream(path.join(__dirname,'public','index.html')).pipe(res);}
    if(req.method==='GET'&&pathname==='/runtime-config.js'){res.writeHead(200,{'content-type':'application/javascript; charset=utf-8','cache-control':'no-store'});return fs.createReadStream(path.join(__dirname,'public','runtime-config.js')).pipe(res);}
    return json(res,404,{error:'Not found.'});
  }catch(error){return json(res,error.status||500,{error:error.message||'Server error.'});}
}
function createServer(){const server=http.createServer(route);realtime.attach(server);return server;}
function start(){const server=createServer();store.initialize().then(async()=>{await identity.provisionFromEnv();await sim.pause('demo');}).catch(error=>console.error(`Startup initialization failed: ${error.message}`)).finally(()=>server.listen(PORT,()=>{console.log(`Krikbuzz Live running at http://localhost:${PORT}`);}));return server;}
if(require.main===module)start();
module.exports={createServer,start,route,auth};
