import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ShowdownClient,FORMAT} from './client.mjs';
import {AgentSession} from './agent-session.mjs';

const account='Fixture Trainer', opponent='practicepartner', packed='Species|item|ability|move';
const teamHash=createHash('sha256').update(packed).digest('hex');
const parent='game-bestof3-'+FORMAT+'-101', child='battle-'+FORMAT+'-102', other='game-bestof3-'+FORMAT+'-999';
function fixture(t){
  const sent=[],client=new ShowdownClient({expectedTeamHash:teamHash,challengeOpponent:opponent});
  client.epoch=1;client.connected=true;client.authenticated=true;client.expectedUser='fixturetrainer';
  client.formats='[Gen 9] Champions VGC 2026 Reg M-C (Bo3),e';client.ws={send:line=>sent.push(line)};
  const games=(...ids)=>client.receive('|updatesearch|'+JSON.stringify({searching:[],games:ids.length?Object.fromEntries(ids.map(id=>[id,'[Gen 9] Champions VGC 2026 Reg M-C (Bo3) (Best-of-3)'])):null}));
  games();
  const session=new AgentSession(client,{username:account,challengeOpponent:opponent,packed,authorizedSets:2,autoReady:false,controllerRequired:false});
  t.after(()=>session.dispose());
  const command=(id,op,extra={})=>session.execute({id,op,confirmed:true,...extra});
  const start=()=>command('start-one','start',{challengeOpponent:opponent});
  const room=(id,...lines)=>client.receive('>'+id+'\n'+lines.join('\n'));
  return {client,session,sent,games,command,start,room};
}

test('only an exact opponent-bound start can send the challenge, once',async t=>{
  const f=fixture(t);
  assert.equal(f.session.snapshot().challengeOpponent,opponent);
  assert.equal((await f.command('ladder','start')).ok,false);
  assert.equal((await f.command('wrong','start',{challengeOpponent:'someoneelse'})).ok,false);
  assert.deepEqual(f.sent,[]);
  assert.equal((await f.start()).ok,true);
  assert.deepEqual(f.sent,['|/utm '+packed,'|/challenge '+opponent+', '+FORMAT]);
  assert.throws(()=>f.client.search(),/named challenge/);
  assert.throws(()=>f.client.cancelSearch(),/named challenge/);
  assert.equal((await f.start()).ok,true);
  assert.equal((await f.command('again','start',{challengeOpponent:opponent})).ok,false);
  assert.equal((await f.command('cancel','cancel-search')).ok,true);
  assert.equal((await f.command('cancel-again','cancel-search')).ok,false);
  assert.deepEqual(f.sent.slice(2),['|/cancelchallenge '+opponent]);
  f.games(other);f.games();
  assert.equal(f.session.awaitingSet,true);assert.equal(f.client.searchPending,true);
});

test('uncertain challenge write remains reserved through unrelated rooms, removal and idle',async t=>{
  const f=fixture(t);
  f.client.ws.send=line=>{f.sent.push(line);if(line.includes('/challenge '))throw Error('Uncertain write');};
  assert.equal((await f.start()).ok,false);
  assert.equal(f.session.snapshot().challengeStatus,'send-uncertain');
  f.client.receive('|pm| Practice Partner| Fixture Trainer|/challenge');
  f.games(other);f.games();
  assert.equal(f.session.searchesSent,1);
  assert.equal((await f.command('after-uncertain','start',{challengeOpponent:opponent})).ok,false);
  assert.equal(f.client.searchPending,true);
  assert.equal(f.sent.filter(line=>line.startsWith('|/challenge ')).length,1);
});

test('unrelated cases cannot settle a pending invitation; paired server decline can',async t=>{
  const f=fixture(t);await f.start();
  f.client.receive('|pm| Fixture Trainer| Practice Partner|/challenge '+FORMAT+'|'+FORMAT+'|||');
  assert.equal(f.session.snapshot().challengeStatus,'invite-observed');
  f.room('lobby','|pm| Practice Partner| Fixture Trainer|/nonotify Practice Partner rejected the challenge.');
  f.client.receive('|pm| Stranger| Fixture Trainer|/nonotify Practice Partner rejected the challenge.');
  f.client.receive('|pm| Practice Partner| Fixture Trainer|/challenge');
  assert.equal(f.session.awaitingSet,true);assert.equal(f.client.searchPending,true);
  f.client.receive('|pm| Practice Partner| Fixture Trainer|/nonotify Practice Partner rejected the challenge.');
  f.client.receive('|pm| Practice Partner| Fixture Trainer|/challenge');
  assert.equal(f.session.snapshot().challengeStatus,'opponent-declined');assert.equal(f.session.awaitingSet,false);
  assert.equal(f.session.searchesSent,1);
});

test('target-specific offline popup settles once without selecting a fallback opponent',async t=>{
  const f=fixture(t);await f.start();
  f.client.receive("|popup|The user 'Offline Stranger' was not found.");assert.equal(f.session.awaitingSet,true);
  f.client.receive("|popup|The user 'Practice Partner' was not found.");assert.equal(f.session.awaitingSet,false);
  assert.equal(f.session.snapshot().challengeStatus,'opponent-offline');
  assert(f.sent.every(line=>!line.includes('/search ')));
});

for(const ownSide of ['p1','p2'])test('only exact current participants and a linked private side can act with own side '+ownSide,async t=>{
  const f=fixture(t),otherSide=ownSide==='p1'?'p2':'p1';
  await f.start();
  f.games(other,parent);
  f.room(other,'|init|battle','|title|Fixture Trainer vs. Other Player');
  f.room(parent,'|init|battle','|c|Practice Partner|Fixture Trainer vs. Practice Partner');
  assert.equal(f.session.ownedParents.size,0);
  f.room(parent,'|title|Practice Partner vs. Fixture Trainer');
  assert.deepEqual([...f.session.ownedParents],[parent]);
  f.room(parent,'|uhtml|game1|<a href="/'+child+'">Fixture Trainer vs. Practice Partner</a>');
  const preview={rqid:1,teamPreview:true,side:{id:ownSide,name:account,pokemon:[]}};
  f.room(child,'|init|battle','|player|'+ownSide+'|Fixture Trainer|1|','|request|'+JSON.stringify(preview));
  assert.equal(f.session.actions().length,0);
  assert.equal(f.session.ownedRooms.has(child),false);
  f.room(child,'|player|'+otherSide+'|Practice Partner|2|');
  assert.equal(f.session.actions()[0]?.kind,'preview');
  assert.equal(f.session.ownedRooms.has(child),true);
  f.room(child,'|player|'+otherSide+'|Wrong Player|2|');
  assert.equal(f.session.actions().length,0);
  assert.throws(()=>f.client.send('set-timer',child,'/timer on','forged'),/participants/);
  f.room(child,'|win|Fixture Trainer');f.games();assert.equal(f.client.searchPending,true);
  f.room(parent,'|win|Fixture Trainer');assert.equal(f.client.searchPending,false);
  assert.equal(f.session.snapshot().challengeStatus,'complete');
});
