import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {AgentSession} from './agent-session.mjs';
import {FORMAT,ShowdownClient} from './client.mjs';

const opponent='fixturepartner',account='fixturetrainer',packed='Species|item|ability|move';
const expectedTeamHash=createHash('sha256').update(packed).digest('hex');
const parent='game-bestof3-'+FORMAT+'-201',child='battle-'+FORMAT+'-202';
const offer=(from=opponent,to=account,format=FORMAT)=>'|pm| '+from+'| '+to+'|/challenge '+format+'|'+format+'|||';
async function fixture(t){
  const sent=[],client=new ShowdownClient({expectedTeamHash,challengeOpponent:opponent,acceptIncomingChallenge:true});
  client.connected=true;client.authenticated=true;client.expectedUser=account;client.epoch=1;
  client.formats='[Gen 9] Champions VGC 2026 Reg M-C (Bo3),e';client.ws={send:line=>sent.push(line),close(){}};
  client.receive('|updatesearch|{"searching":[],"games":null}');
  const session=new AgentSession(client,{username:account,packed,challengeOpponent:opponent,acceptIncomingChallenge:true,autoReady:false});
  t.after(()=>session.dispose());
  const owner=await session.execute({id:'owner',op:'control-claim',confirmed:true,controllerId:'fixture-controller'});
  assert.equal(owner.ok,true);
  const controllerLease=owner.result.controllerLease;
  const command=(id,op,args={})=>session.execute({confirmed:true,controllerLease,id,op,...args});
  assert.equal((await command('enable','set-control-policy',{enabled:true,forfeitIfStuck:false})).ok,true);
  const start=(id='start',args={})=>command(id,'start',{challengeOpponent:opponent,acceptIncomingChallenge:true,...args});
  return {client,session,sent,start,command};
}

test('only an outstanding plain offer from the bound opponent to the authenticated account is visible',async t=>{
  const {session,client,sent,start}=await fixture(t);
  for(const line of [offer('wrong'),offer(opponent,'wrong'),offer(account,opponent),offer(opponent,account,'gen9ou'),
    '>lobby\n'+offer(),offer().replace(/\|\|\|$/,'|custom|go|no'),offer().replace(/\|\|\|$/,'')]){
    client.receive(line);assert.equal(session.snapshot().incomingChallenge,null);
  }
  assert.equal((await start('missing')).ok,false);
  assert.equal(session.searchesSent,0);assert.deepEqual(sent,[]);
  client.receive(offer());const state=session.snapshot();
  assert.equal(state.acceptIncomingChallenge,true);
  assert.deepEqual(session.turnSnapshot().incomingChallenge,state.incomingChallenge);
  assert.equal(state.incomingChallenge.opponent,opponent);assert.equal(state.incomingChallenge.format,FORMAT);
  assert.equal(state.incomingChallenge.account,account);assert.equal(state.incomingChallenge.epoch,1);
  assert.equal(Number.isFinite(state.incomingChallenge.observedAt),true);
  assert.equal((await start('wrong-mode',{acceptIncomingChallenge:false})).ok,false);
  assert.equal((await start('wrong-owner',{controllerLease:'a'.repeat(64)})).ok,false);
  assert.equal((await start('wrong-target',{challengeOpponent:'different'})).ok,false);
  assert.deepEqual(sent,[]);
});

test('new server evidence, identity change, epoch change, and local close invalidate an offer',async t=>{
  const {client,session,sent,start}=await fixture(t);
  const removed='|pm| '+account+'| '+opponent+'|/challenge';
  client.receive(offer());client.receive(offer('stranger'));assert.ok(session.snapshot().incomingChallenge);
  for(const line of [removed,offer(opponent,account,'gen9ou'),offer(account,opponent),'|updateuser|Other|1|0|{}']){
    client.receive(offer());client.receive(line);assert.equal(session.snapshot().incomingChallenge,null);
  }
  client.receive('|updateuser|FixtureTrainer|1|0|{}');assert.equal(session.snapshot().incomingChallenge,null);
  client.receive(offer());client.epoch++;assert.equal(session.snapshot().incomingChallenge,null);
  client.receive(offer());client.close();assert.equal(session.snapshot().incomingChallenge,null);
  assert.equal((await start('closed')).ok,false);assert.deepEqual(sent,[]);
});

test('explicit native start accepts once, then exact parent/child data admits the normal preview',async t=>{
  const {client,session,sent,start,command}=await fixture(t);
  client.receive(offer());
  assert.equal((await start()).ok,true);
  assert.deepEqual(sent,['|/utm '+packed,'|/accept '+opponent]);
  assert.equal(session.snapshot().challengeStatus,'accept-sent-not-acknowledged');
  assert.equal(session.snapshot().incomingChallenge,null);
  client.receive(offer());assert.equal(session.snapshot().incomingChallenge,null);
  assert.equal((await start()).ok,true);assert.equal((await start('again')).ok,false);
  assert.equal((await command('cancel','cancel-search')).ok,false);
  client.receive('|pm| '+account+'| '+opponent+'|/challenge');
  assert.equal(session.snapshot().challengeStatus,'invite-cleared-awaiting-match');assert.equal(client.searchPending,true);
  client.receive('|updatesearch|'+JSON.stringify({searching:[],games:{[parent]:'format'}}));
  client.receive('>'+parent+'\n|init|battle\n|title|Fixture Partner vs. Fixture Trainer\n|uhtml|game1|<a href="/'+child+'">Game 1</a>');
  client.receive('>'+child+'\n|init|battle\n|player|p1|Fixture Partner|1|\n|player|p2|Fixture Trainer|2|\n|request|'+JSON.stringify({rqid:1,teamPreview:true,side:{id:'p2',name:account,pokemon:[]}}));
  assert.equal(session.snapshot().actions[0]?.kind,'preview');assert.equal(session.snapshot().challengeStatus,'matched');
  assert.equal(sent.filter(line=>line==='|/accept '+opponent).length,1);
  assert(!sent.some(line=>/^\|\/(challenge|search|cancelchallenge|cancelsearch|choose|confirmready)\b/u.test(line)));
});

test('an offer removed during team upload prevents accept and preserves the set allowance',async t=>{
  const {client,session,sent,start}=await fixture(t);
  client.receive(offer());
  client.ws.send=line=>{sent.push(line);client.receive('|pm| '+opponent+'| '+account+'|/challenge');};
  assert.equal((await start()).ok,false);assert.deepEqual(sent,['|/utm '+packed]);assert.equal(session.searchesSent,0);
});

test('an uncertain acceptance remains reserved, with no duplicate or outbound fallback',async t=>{
  const {client,session,sent,start}=await fixture(t);client.receive(offer());
  client.ws.send=line=>{sent.push(line);if(line.startsWith('|/accept '))throw Error('uncertain send');};
  assert.equal((await start()).ok,false);assert.equal(session.snapshot().challengeStatus,'send-uncertain');
  client.receive(offer());client.receive('|updatesearch|{"searching":[],"games":null}');
  assert.equal((await start('retry')).ok,false);assert.equal(session.searchesSent,1);
  assert.deepEqual(sent,['|/utm '+packed,'|/accept '+opponent]);
  client.receive('|popup|'+opponent+' is not challenging you. Maybe they cancelled before you accepted?');
  assert.equal(session.snapshot().challengeStatus,'incoming-offer-unavailable');assert.equal(client.searchPending,false);
});
