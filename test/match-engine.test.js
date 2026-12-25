const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const tmp=path.join('/tmp',`krikbuzz-stage1-${process.pid}.json`);
process.env.KRIKBUZZ_STORE_FILE=tmp;
const store=require('../src/store');
const engine=require('../src/match-engine');

async function setup(maxOvers=50){
  store.reset();
  await store.mutate(s=>{s.matches.demo=store.makeMatch(maxOvers);s.matches.demo.status='LIVE';s.matches.demo.inningsState='IN_PROGRESS';s.matches.demo.simulationPaused=false;});
}
async function ball(input){return engine.processDelivery('demo',input);}
async function match(){return (await store.get()).matches.demo;}
test.after(()=>{try{fs.unlinkSync(tmp);}catch{}});

test('dot and boundary deliveries update totals, balls and batter stats',async()=>{
  await setup();
  const dot=await ball({kind:'run',runs:0});
  const four=await ball({kind:'run',runs:4});
  const six=await ball({kind:'run',runs:6});
  assert.equal(dot.seq,1);assert.equal(four.seq,2);assert.equal(six.seq,3);
  const m=await match();assert.equal(m.score.runs,10);assert.equal(m.score.legalBalls,3);
  assert.equal(m.batterStats['Rohit Sharma'].runs,10);
  assert.equal(m.batterStats['Rohit Sharma'].balls,3);
  assert.equal(m.batterStats['Rohit Sharma'].fours,1);assert.equal(m.batterStats['Rohit Sharma'].sixes,1);
});

test('odd batter runs rotate strike and even runs do not',async()=>{
  await setup();
  assert.equal((await match()).striker,'Rohit Sharma');assert.equal((await match()).nonStriker,'Shubman Gill');
  await ball({kind:'run',runs:1});
  assert.equal((await match()).striker,'Shubman Gill');assert.equal((await match()).nonStriker,'Rohit Sharma');
  await ball({kind:'run',runs:2});
  assert.equal((await match()).striker,'Shubman Gill');assert.equal((await match()).nonStriker,'Rohit Sharma');
});

test('wide and no-ball are stored as illegal and score extras correctly',async()=>{
  await setup();
  const wide=await ball({kind:'wide',completedRuns:2});
  const noBall=await ball({kind:'no-ball',batterRuns:4});
  assert.equal(wide.totalRuns,3);assert.equal(wide.extraRuns,3);assert.equal(wide.legal,false);
  assert.equal(noBall.totalRuns,5);assert.equal(noBall.batterRuns,4);assert.equal(noBall.extraRuns,1);assert.equal(noBall.legal,false);
  const m=await match();assert.equal(m.score.runs,8);assert.equal(m.score.legalBalls,0);
  assert.equal(m.bowlerFigures['David Warner'].runs,8);assert.equal(m.bowlerFigures['David Warner'].wides,1);assert.equal(m.bowlerFigures['David Warner'].noBalls,1);
});

test('bye and leg-bye add team runs without batter or bowler runs',async()=>{
  await setup();
  await ball({kind:'bye',runs:3});assert.equal((await match()).striker,'Shubman Gill');await ball({kind:'leg-bye',runs:1});
  const m=await match();assert.equal(m.score.runs,4);assert.equal(m.score.legalBalls,2);
  assert.equal(m.batterStats['Rohit Sharma'].runs,0);assert.equal(m.bowlerFigures['David Warner'].runs,0);
  assert.equal(m.striker,'Rohit Sharma');
});

test('six legal balls complete one over and illegal balls do not count',async()=>{
  await setup();
  await ball({kind:'run',runs:0});await ball({kind:'wide'});await ball({kind:'run',runs:1});await ball({kind:'no-ball',batterRuns:0});await ball({kind:'run',runs:4});await ball({kind:'run',runs:0});await ball({kind:'run',runs:2});
  const last=await ball({kind:'run',runs:1});
  assert.equal(last.over,0);assert.equal(last.overComplete,true);assert.equal(last.legal,true);
  const m=await match();assert.equal(m.score.legalBalls,6);assert.equal(m.completedOvers,1);assert.equal(m.overDeliveryCount,0);
});

test('wickets record dismissal and credit bowler only for bowler dismissals',async()=>{
  await setup();
  const caught=await ball({kind:'wicket',dismissalType:'caught',dismissedBatter:'Rohit Sharma',incomingBatter:'Virat Kohli'});
  const runOut=await ball({kind:'wicket',dismissalType:'run-out',dismissedBatter:'Shubman Gill',incomingBatter:'Shreyas Iyer'});
  assert.equal(caught.wicket,true);assert.equal(caught.dismissalType,'caught');assert.equal(runOut.dismissalType,'run-out');
  const m=await match();assert.equal(m.score.wickets,2);assert.equal(m.batterStats['Rohit Sharma'].dismissed,true);assert.equal(m.batterStats['Rohit Sharma'].dismissal,'caught');
  assert.equal(m.bowlerFigures['David Warner'].wickets,1);assert.equal(m.dismissals.length,2);
});

test('innings transitions to a chase after the configured overs',async()=>{
  await setup(1);
  for(let i=0;i<6;i++)await ball({kind:'run',runs:i===0?2:0});
  const m=await match();assert.equal(m.innings,2);assert.equal(m.target,3);assert.equal(m.score.runs,0);assert.equal(m.inningsTotals[0],2);assert.equal(m.inningsSnapshots[0].score.runs,2);
  const chase=await ball({kind:'run',runs:3});
  assert.equal(chase.innings,2);assert.equal(chase.inningsComplete,true);assert.equal(m.status,'COMPLETED');assert.equal(m.result,'Australia won');
});

test('second innings exhaustion produces a tie',async()=>{
  await setup(1);for(let i=0;i<6;i++)await ball({kind:'run',runs:0});
  for(let i=0;i<6;i++)await ball({kind:'run',runs:0});
  const m=await match();assert.equal(m.status,'COMPLETED');assert.equal(m.result,'Match tied');
});

test('ten wickets complete the match without inventing an eleventh batter',async()=>{
  await setup();
  const names=Array.from({length:11},(_,i)=>`Batter ${i}`);await store.mutate(s=>{s.matches.demo.players.India=names;s.matches.demo.striker=names[0];s.matches.demo.nonStriker=names[1];});
  for(let i=0;i<10;i++)await ball({kind:'wicket',striker:names[i],nonStriker:names[(i+1)%11],dismissalType:'bowled',dismissedBatter:names[i],incomingBatter:names[(i+2)%11]});
  const m=await match();assert.equal(m.score.wickets,0);assert.equal(m.innings,2);assert.equal(m.inningsTotals[0],0);assert.equal(m.inningsSnapshots[0].score.wickets,10);
});
