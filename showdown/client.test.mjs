import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {ShowdownClient, FORMAT} from './client.mjs';
import {AgentSession} from './agent-session.mjs';
const room = 'battle-gen9championsvgc2026regmcbo3-123';
const replayResponse=data=>new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
const fixture = () => ({rqid:7,active:[{canMegaEvo:true,moves:[{move:'Leech Life',pp:10,target:'normal'}]},{moves:[{move:'Protect',pp:10,target:'self'}]}],side:{pokemon:[{active:true,condition:'100/100'},{active:true,condition:'100/100'},{active:false,condition:'100/100'},{active:false,condition:'100/100'},{active:false,condition:'0 fnt'},{active:false,condition:'100/100'}]}});
function setup() {
  let time=1000; const sent=[],logs=[]; const c=new ShowdownClient({now:()=>time,log:x=>logs.push(x),expectedTeamHash:createHash('sha256').update('Species|item|ability|move').digest('hex')});
  c.ws={send:x=>sent.push(x)}; c.connected=true;c.authenticated=true;c.epoch=1;
  const request=(q=fixture())=>c.receive(`>${room}\n|request|${JSON.stringify(q)}`);
  const grant=(action, id=room)=>c.authorize(action,{room:id,confirmed:true});
  const choose=(extra={})=>c.choose(room,{rqid:7,revision:c.state(room).revision,actions:[{type:'move',slot:1,target:1,mega:true},{type:'move',slot:1}],deadlineAt:2000,...extra});
  request(); return {c,sent,logs,request,grant,choose,tick:n=>time=n};
}
test('paired doubles choice sent exactly once with rqid, without raw logging',()=>{const {c,sent,logs,grant,choose}=setup();grant('choose');choose();assert.equal(sent[0],`${room}|/choose move 1 1 mega, move 1|7`);grant('choose');assert.throws(()=>choose(),/Duplicate/);assert(!JSON.stringify(logs).includes('Leech'));});

function executionFixture(firstMove='Leech Life') {
  const f=setup(),q=fixture();q.side.id='p1';q.active[0].moves[0].move=firstMove;
  q.active[1].moves=[{move:'Psychic',pp:10,target:'normal'}];
  f.request(q);f.grant('choose');f.choose({actions:[{type:'move',slot:1,target:2},{type:'move',slot:1,target:1}]});
  const observations=[];f.c.on('action-status',event=>observations.push(event));
  return {...f,observations};
}

test('Armor Tail holder cant does not deny our Farigiraf and its following Psychic is recorded executed',()=>{
  const {c,observations}=executionFixture(),line='|cant|p1b: Farigiraf|ability: Armor Tail|Baby-Doll Eyes|[of] p2a: Luxray';
  c.receive(`>${room}\n|move|p2a: Luxray|Baby-Doll Eyes||[still]\n${line}`);
  assert.deepEqual(c.state(room).lastAction.evidence,[]);assert.deepEqual(observations,[]);
  c.receive(`>${room}\n|move|p1b: Farigiraf|Psychic|p2a: Luxray\n|move|p1a: Golisopod|Leech Life|p2b: Spiritomb`);
  assert.deepEqual(c.state(room).lastAction.evidence.map(({type,slot,executed,move})=>({type,slot,executed,move})),[
    {type:'move',slot:2,executed:true,move:'Psychic'},{type:'move',slot:1,executed:true,move:'Leech Life'},
  ]);
  assert.equal(c.state(room).lastAction.status,'execution-observed');
  assert(c.state(room).battleLog.includes(line),'The original server protocol is retained unchanged.');
});

test('confirmed holder-first priority blockers attribute denial to our selected move user',()=>{
  for(const ability of ['Armor Tail','Dazzling','Queenly Majesty']){
    const {c,observations}=executionFixture('Baby-Doll Eyes');
    c.receive(`>${room}\n|move|p1a: Luxray|Baby-Doll Eyes||[still]`);
    assert.deepEqual(c.state(room).lastAction.evidence,[],'The preceding animation-suppressed announcement is not execution proof.');
    c.receive(`>${room}\n|cant|p2b: Holder|ability: ${ability}|Baby-Doll Eyes|[of] p1a: Luxray`);
    assert.deepEqual(c.state(room).lastAction.evidence,[{type:'cant',slot:1,at:1000,executed:false,reason:`ability: ${ability}`}]);
    assert.equal(observations[0].status,'resolution-observed');
    c.receive(`>${room}\n|move|p1b: Farigiraf|Psychic|p2a: Foe`);
    assert.equal(c.state(room).lastAction.evidence[0].executed,false);
    assert.equal(c.state(room).lastAction.evidence[1].executed,true);
  }
});

test('ordinary cant keeps its actor and does not reinterpret an unrelated of tag',()=>{
  const {c}=executionFixture();
  c.receive(`>${room}\n|cant|p1a: Golisopod|flinch|Leech Life|[of] p2a: Foe`);
  assert.deepEqual(c.state(room).lastAction.evidence,[{type:'cant',slot:1,at:1000,executed:false,reason:'flinch'}]);
});

test('unknown or malformed ability cant and a different blocked move do not invent our action failure',()=>{
  for(const line of [
    '|cant|p1b: Farigiraf|ability: Unknown Ability|Psychic|[of] p2a: Foe',
    '|cant|p1b: Farigiraf|ability: Unknown Ability|Psychic',
    '|cant|p1b: Farigiraf|ability: Armor Tail|Baby-Doll Eyes',
    '|cant|p2b: Holder|ability: Armor Tail|Baby-Doll Eyes|[of] invalid',
    '|cant|p2b: Holder|ability: Armor Tail|Baby-Doll Eyes|[of] p1a: Luxray|[of] p1b: Farigiraf',
    '|cant|p1b: Farigiraf|ability: Armor Tail|Baby-Doll Eyes|[of] p1a: Luxray',
    '|cant|p2b: Holder|ability: Armor Tail|Sucker Punch|[of] p1a: Luxray',
  ]){
    const {c}=executionFixture('Baby-Doll Eyes');c.receive(`>${room}\n${line}`);
    assert.deepEqual(c.state(room).lastAction.evidence,[],line);
    c.receive(`>${room}\n|move|p1b: Farigiraf|Psychic|p2a: Foe`);
    assert.equal(c.state(room).lastAction.evidence[0].executed,true,line);
  }
});
test('missing grant, stale rqid, revision, deadline and half doubles rejected',()=>{const {grant,choose}=setup();assert.throws(()=>choose(),/confirmation/);grant('choose');assert.throws(()=>choose({rqid:6}),/Stale/);assert.throws(()=>choose({revision:0}),/Stale/);assert.throws(()=>choose({deadlineAt:999}),/deadline/);assert.throws(()=>choose({actions:[{type:'move',slot:1,target:1}]}),/Both/);});
test('identical request does not reset dedupe; older request ignored',()=>{const {c,request,grant,choose}=setup();grant('choose');choose();request();request({...fixture(),rqid:6});assert.equal(c.state(room).request.rqid,7);grant('choose');assert.throws(()=>choose(),/Duplicate/);});
test('trusted privacy renames preserve requests, invalidate grants and deduplicate choices in both directions',()=>{
  const {c,sent,grant,choose}=setup(),privateRoom=`${room}-fixtureprivatepw`;
  grant('choose');choose();c.joinRoom(room);
  // The destination's request/history may arrive before its rename notice.
  c.receive(`>${privateRoom}\n|turn|3\n|request|${JSON.stringify(fixture())}`);
  grant('choose');const oldRevision=c.state(room).revision;
  c.receive(`>${room}\n|noinit|rename|${privateRoom}|Private battle`);
  assert.equal(c.rooms.has(room),false);assert.equal(c.state(room),c.state(privateRoom));
  assert.equal(c.state(privateRoom).battle.turn,3);assert(c.state(privateRoom).revision>oldRevision);
  assert.equal(c.grants.has(`choose:${room}`),false);
  assert.throws(()=>choose(),/renamed/);
  assert.throws(()=>c.joinRoom(privateRoom),/already joined/);
  const chooseCurrent=id=>c.choose(id,{rqid:7,revision:c.state(id).revision,actions:[{type:'move',slot:1,target:1,mega:true},{type:'move',slot:1}],deadlineAt:2000});
  c.authorize('choose',{room:privateRoom,confirmed:true});assert.throws(()=>chooseCurrent(privateRoom),/Duplicate/);
  c.receive(`>${privateRoom}\n|noinit|rename|${room}|Public battle`);
  c.authorize('choose',{room,confirmed:true});assert.throws(()=>chooseCurrent(room),/Duplicate/);
  assert.equal(c.resolveRoom(privateRoom),room);assert.equal(c.resolveRoom(room),room);
  assert.equal(sent.filter(line=>line.includes('/choose ')).length,1);
  c.receive(`>${privateRoom}\n|request|${JSON.stringify({...fixture(),rqid:8})}`);
  assert.equal(c.state(room).request.rqid,8);
  c.authorize('choose',{room,confirmed:true});
  c.choose(room,{rqid:8,revision:c.state(room).revision,actions:[{type:'move',slot:1,target:1},{type:'move',slot:1}],deadlineAt:2000});
  assert.equal(sent.filter(line=>line.includes('/choose ')).length,2);
});
test('room aliases require the exact server rename protocol and matching format/type/numeric identity',()=>{
  const {c}=setup(),privateRoom=`${room}-fixtureprivatepw`,revision=c.state(room).revision;
  for(const target of ['battle-gen9championsvgc2026regmcbo3-124-privatepw','battle-gen9ou-123-privatepw','game-bestof3-gen9championsvgc2026regmcbo3-123-privatepw'])c.receive(`>${room}\n|noinit|rename|${target}|Other`);
  c.receive(`>${room}\n|c|Opponent|noinit|rename|${privateRoom}|Fake\n|html|<div>|noinit|rename|${privateRoom}|Fake</div>`);
  assert.equal(c.resolveRoom(room),room);assert.equal(c.state(room).revision,revision);assert.equal(c.roomAliases.size,0);
});

test('authoritative search privacy replacement recovers the owned parent and linked preview without a rename notice',async()=>{
  const {c,sent}=setup(),packed='Species|item|ability|move',parent='game-bestof3-gen9championsvgc2026regmcbo3-122',privateParent=parent+'-fixtureparentpw',privateChild='battle-gen9championsvgc2026regmcbo3-124-fixturechildpw';
  const session=new AgentSession(c,{username:'Fixture',packed,autoReady:false,controllerRequired:false});
  try{
    session.searchesSent=1;session.awaitingSet=true;
    c.receive(`|updatesearch|${JSON.stringify({searching:[],games:{[parent]:'Fixture vs Opponent'}})}`);
    assert(session.ownedParents.has(parent));assert(sent.includes('|/join '+parent));
    // A private child arrives while the old public join has no init/rename.
    c.receive(`>${privateChild}\n|request|${JSON.stringify({rqid:8,teamPreview:true,side:{id:'p2',name:'Fixture',pokemon:[]}})}`);
    assert.equal(session.snapshot().actions.length,0);
    const update=`|updatesearch|${JSON.stringify({searching:[],games:{[privateParent]:'Fixture vs Opponent',[privateChild]:'Fixture vs Opponent'}})}`;
    c.receive(update);c.receive(update);
    assert.equal(c.resolveRoom(parent),privateParent);assert(session.ownedParents.has(privateParent));assert(!session.ownedParents.has(parent));
    assert.equal(sent.filter(line=>line==='|/join '+privateParent).length,1);
    assert.equal(session.snapshot().actions.length,0); // Still needs a trusted child link.
    c.receive(`>${privateParent}\n|uhtml|game1|<a href="/${privateChild}">Game 1</a>`);
    const action=session.snapshot().actions[0];assert.equal(action.room,privateChild);assert.equal(action.kind,'preview');
    const forfeited=await session.execute({id:'fixture-handoff-forfeit',op:'forfeit',room:parent,confirmed:true});
    assert.equal(forfeited.ok,true);assert.equal(forfeited.result.room,privateParent);assert(sent.includes(privateParent+'|/forfeit'));
    assert.equal(session.snapshot().actions.length,0);assert.equal(sent.filter(line=>line.includes('/search ')).length,0);
  }finally{session.dispose();}
});

test('search-derived aliases preserve sent choice reservations and reject ambiguous or unrelated replacements',()=>{
  const {c,sent,grant,choose}=setup(),privateRoom=room+'-fixturehandoffpw';
  grant('choose');choose();c.joinRoom(room);
  c.receive(`|updatesearch|${JSON.stringify({searching:[],games:{[room]:'Fixture'}})}`);
  for(const games of [
    {[room]:'Fixture',[privateRoom]:'Duplicate identity'},
    {['battle-gen9championsvgc2026regmcbo3-124-fixturepw']:'Other number'},
    {['battle-gen9ou-123-fixturepw']:'Other format'},
    {['game-bestof3-gen9championsvgc2026regmcbo3-123-fixturepw']:'Other room type'},
  ]){
    c.receive(`|updatesearch|${JSON.stringify({searching:[],games})}`);assert.equal(c.resolveRoom(room),room);
    c.receive(`|updatesearch|${JSON.stringify({searching:[],games:{[room]:'Fixture'}})}`);
  }
  c.receive(`|updatesearch|${JSON.stringify({searching:[],games:{[privateRoom]:'Fixture'}})}`);
  assert.equal(c.resolveRoom(room),privateRoom);
  c.authorize('choose',{room:privateRoom,confirmed:true});
  assert.throws(()=>c.choose(privateRoom,{rqid:7,revision:c.state(privateRoom).revision,actions:[{type:'move',slot:1,target:1},{type:'move',slot:1}],deadlineAt:2000}),/Duplicate/);
  assert.equal(sent.filter(line=>line.includes('/choose ')).length,1);
});
test('server sentchoice survives a restored destination request before a rename',()=>{
  const {c}=setup(),privateRoom=`${room}-fixtureprivatepw`;
  c.receive(`>${room}\n|sentchoice|move 1 1, move 1`);
  c.receive(`>${privateRoom}\n|request|${JSON.stringify(fixture())}`);
  c.receive(`>${room}\n|noinit|rename|${privateRoom}|Private battle`);
  c.authorize('choose',{room:privateRoom,confirmed:true});
  assert.throws(()=>c.choose(privateRoom,{rqid:7,revision:c.state(privateRoom).revision,actions:[],deadlineAt:2000}),/No fresh actionable/);
});
test('whole-set forfeit sends only to the live BO3 parent and blocks later choices/readiness without disconnecting',()=>{
  const {c,sent,grant,choose}=setup(),parent='game-bestof3-gen9championsvgc2026regmcbo3-122';
  c.searchState={searching:[],games:{[parent]:'Fixture vs Opponent'}};c.state(parent).children.push(room);
  assert.throws(()=>c.forfeitSet(room),/parent room/);
  assert.throws(()=>c.forfeitSet(`${parent}9`),/not live/);
  assert.throws(()=>c.forfeitSet(parent),/confirmation/);
  c.authorize('forfeit',{room:parent,confirmed:true});
  assert.deepEqual(c.forfeitSet(parent),{room:parent,status:'sent-not-acknowledged'});
  assert.equal(sent.at(-1),`${parent}|/forfeit`);assert.equal(c.connected,true);assert.equal(c.authenticated,true);
  grant('choose');assert.throws(()=>choose(),/BO3 forfeit/);
  c.receive(`>${room}\n|html|<button value="/msgroom ${parent},/confirmready">Ready</button>`);
  c.authorize('ready',{room:parent,confirmed:true});assert.throws(()=>c.confirmReady(parent),/BO3 forfeit/);
  c.authorize('forfeit',{room:parent,confirmed:true});assert.throws(()=>c.forfeitSet(parent),/Duplicate/);
  c.receive(`>${room}\n|win|Opponent`);assert.equal(c.state(parent).ended,false);
  assert.equal(c.state(parent).forfeitPending.status,'sent-not-acknowledged');
  c.receive(`>${parent}\n|win|Opponent`);assert.equal(c.state(parent).result.winner,'Opponent');
  assert.throws(()=>c.forfeitSet(parent),/not live/);
  assert.equal(sent.filter(line=>line.includes('/forfeit')).length,1);
});
test('a private request preceding rename retains opponent HP/boosts and repeated moves on distinct turns',()=>{
  const {c}=setup(),privateRoom=`${room}-fixtureprivatepw`;
  const history='|player|p1|Opponent\n|switch|p1a: Foe|Kommo-o, L50|100/100\n|turn|1\n|move|p1a: Foe|Protect|p1a: Foe\n|-boost|p1a: Foe|def|2\n|-damage|p1a: Foe|70/100\n|turn|2\n|move|p1a: Foe|Protect|p1a: Foe';
  c.receive(`>${room}\n${history}`);
  c.receive(`>${privateRoom}\n|request|${JSON.stringify({...fixture(),rqid:8})}`);
  c.receive(`>${room}\n|noinit|rename|${privateRoom}|Private battle`);
  const state=c.state(privateRoom),foe=c.battleSnapshot(privateRoom).sides.find(side=>side.id==='p1').pokemon[0];
  assert.equal(foe.boosts.def,2);assert.equal(foe.hp.current,70);assert.equal(state.request.rqid,8);
  assert.equal(state.battleLog.filter(line=>line==='|move|p1a: Foe|Protect|p1a: Foe').length,2);
  // Replayed overlapping server history adds its suffix once, without replaying boosts.
  const second=setup().c;
  second.receive(`>${room}\n${history}`);
  second.receive(`>${privateRoom}\n${history}\n|turn|3`);
  second.receive(`>${room}\n|noinit|rename|${privateRoom}|Private battle`);
  const privateFoe=second.battleSnapshot(privateRoom).sides.find(side=>side.id==='p1').pokemon[0];
  assert.equal(privateFoe.boosts.def,2);assert.equal(second.state(privateRoom).battle.turn,3);
  assert.equal(second.state(privateRoom).battleLog.filter(line=>line==='|move|p1a: Foe|Protect|p1a: Foe').length,2);
});
test('changed request at same rqid requires updated revision',()=>{const {c,request,grant,choose}=setup();const old=c.state(room).revision;const q=fixture();q.active[0].moves[0].disabled=true;request(q);grant('choose');assert.throws(()=>choose({revision:old}),/Stale/);assert.throws(()=>choose(),/unavailable/);});
test('forced switch pairs switch and pass; duplicate bench selection blocked',()=>{const {request,grant,choose,sent}=setup();let q=fixture();delete q.active;q.forceSwitch=[true,false];request(q);grant('choose');choose({actions:[{type:'switch',slot:3},{type:'pass'}]});assert(sent[0].includes('switch 3, pass|7'));q={...q,rqid:8,forceSwitch:[true,true]};request(q);grant('choose');assert.throws(()=>choose({rqid:8,actions:[{type:'switch',slot:3},{type:'switch',slot:3}]}),/Invalid switch/);});

test('Revival Blessing selects fainted bench or active targets from either slot without living replacements',()=>{
  for (const reviver of [0,1]) for (const activeTarget of [false,true]) {
    const {request,grant,choose,sent}=setup(),q=fixture();
    delete q.active;q.forceSwitch=[false,false];q.forceSwitch[reviver]=true;
    q.side.pokemon[reviver].reviving=true;
    for(const p of q.side.pokemon) if(!p.active)p.condition='0 fnt';
    const target=activeTarget?2-reviver:3;
    q.side.pokemon[target-1].condition='0 fnt';
    request(q);grant('choose');
    const actions=[{type:'pass'},{type:'pass'}];actions[reviver]={type:'switch',slot:target};
    choose({actions});
    assert.equal(sent[0],`${room}|/choose ${reviver?'pass, ':''}switch ${target}${reviver?'':', pass'}|7`);
    grant('choose');assert.throws(()=>choose({actions}),/Duplicate/);
  }
});

test('Revival Blessing requires a fainted target even when a healthy bench exists',()=>{
  const {request,grant,choose,sent}=setup(),q=fixture();
  delete q.active;q.forceSwitch=[true,false];q.side.pokemon[0].reviving=true;
  request(q);grant('choose');
  for(const slot of [1,3,0,99]) assert.throws(()=>choose({actions:[{type:'switch',slot},{type:'pass'}]}),/Invalid revival target/);
  assert.throws(()=>choose({actions:[{type:'pass'},{type:'pass'}]}),/Slot requires a decision/);
  assert.equal(sent.length,0);
  choose({actions:[{type:'switch',slot:5},{type:'pass'}]});
  assert.equal(sent[0],`${room}|/choose switch 5, pass|7`);
});

test('Revival Blessing does not replace a required normal switch with a revival choice',()=>{
  const {request,grant,choose,sent}=setup(),q=fixture();
  delete q.active;q.forceSwitch=[true,true];q.side.pokemon[1].reviving=true;
  q.side.pokemon[3].condition='0 fnt';q.side.pokemon[5].condition='0 fnt';
  request(q);grant('choose');
  assert.throws(()=>choose({actions:[{type:'pass'},{type:'switch',slot:5}]}),/forced replacements/);
  assert.throws(()=>choose({actions:[{type:'switch',slot:5},{type:'switch',slot:4}]}),/Invalid switch/);
  assert.throws(()=>choose({actions:[{type:'switch',slot:3},{type:'pass'}]}),/Slot requires a decision/);
  choose({actions:[{type:'switch',slot:3},{type:'switch',slot:5}]});
  assert.equal(sent[0],`${room}|/choose switch 3, switch 5|7`);
});
test('team preview requires exactly four distinct slots',()=>{const {request,grant,choose,sent}=setup();const q=fixture();delete q.active;q.teamPreview=true;q.maxTeamSize=4;request(q);grant('choose');assert.throws(()=>choose({actions:[{type:'team',order:[1,1,2,3]}]}),/order/);choose({actions:[{type:'team',order:[1,2,3,4]}]});assert(sent[0].includes('/choose team 1234|7'));});
test('wait and expired grants block',()=>{const {request,grant,choose,tick}=setup();grant('choose');tick(40000);assert.throws(()=>choose({deadlineAt:50000}),/confirmation/);request({...fixture(),wait:true});assert.throws(()=>choose(),/actionable/);});
test('BO3 readiness only from server prompt; child link and OTS retained',()=>{const {c,grant,sent}=setup();c.receive(`>${room}\n|c|opponent|/uhtml value="/msgroom bestof-1,/confirmready"`);grant('ready','bestof-1');assert.throws(()=>c.confirmReady('bestof-1'),/No fresh/);c.receive(`>${room}\n|c|~|/uhtml controls,<button value="/msgroom bestof-1,/confirmready">Ready</button>\n|showteam|p2|Pokemon|item|ability\n|uhtml|next|<a href="/battle-next-2">Game 2</a>`);c.confirmReady('bestof-1');assert.equal(sent[0],'bestof-1|/confirmready');assert.equal(c.state(room).sheets.p2,'Pokemon|item|ability');assert.deepEqual(c.state(room).children,['battle-next-2']);grant('ready','bestof-1');assert.throws(()=>c.confirmReady('bestof-1'),/Duplicate/);});
test('timers captured as observations, not invented turn deadlines',()=>{const {c}=setup();c.receive(`>${room}\n|inactive|Alice has 30 seconds left.\n|inactiveoff|Timer off`);assert.equal(c.state(room).timers.length,2);assert.equal(c.state(room).timers[0].at,1000);});
test('trusted alias merges preserve equal-timestamp timer observation order in both directions',()=>{
  const privateRoom=`${room}-fixturetimerpw`;
  for(const [source,target] of [[room,privateRoom],[privateRoom,room]])for(const latest of ['inactive','inactiveoff']){
    const {c,grant}=setup(),older=latest==='inactive'?'inactiveoff':'inactive';
    c.receive(`>${target}\n|${older}|Older timer observation`);
    grant('set-timer');c.setTimer(room);
    c.receive(`>${source}\n|${latest}|Latest timer observation`);
    c.receive(`>${source}\n|noinit|rename|${target}|Renamed battle`);
    const timers=c.state(target).timers;
    assert.deepEqual(timers.map(entry=>entry.type),[older,latest]);
    assert(timers[0].sequence<timers[1].sequence);assert.equal(timers[0].at,timers[1].at);
    assert.deepEqual(c.timerStatus(target).serverObservation,{at:1000,type:latest,text:'Latest timer observation',afterRequest:true});
    c.receive(`>${target}\n|noinit|rename|${source}|Restored battle`);
    assert.deepEqual(c.timerStatus(source),c.timerStatus(target));
    assert.equal(c.timerStatus(source).serverObservation.type,latest);
  }
});
test('enable timer is a scoped one-shot request with separately observed server timer state',()=>{
  const {c,grant,sent}=setup();
  c.receive(`>${room}\n|inactiveoff|Timer off`);
  assert.throws(()=>c.setTimer(room),/confirmation/);assert.equal(c.timerStatus(room).request,null);
  grant('set-timer');const result=c.setTimer(room);
  assert.equal(sent.at(-1),`${room}|/timer on`);assert.equal(result.status,'sent-not-acknowledged');
  assert.deepEqual(result.serverObservation,{at:1000,type:'inactiveoff',text:'Timer off',afterRequest:false});
  c.receive(`>${room}\n|inactive|Battle timer is ON.`);
  assert.equal(c.timerStatus(room).request.status,'sent-not-acknowledged');
  assert.deepEqual(c.timerStatus(room).serverObservation,{at:1000,type:'inactive',text:'Battle timer is ON.',afterRequest:true});
  c.receive(`>${room}\n|inactiveoff|Timer off again`);
  assert.equal(c.timerStatus(room).serverObservation.type,'inactiveoff');
  grant('set-timer');assert.throws(()=>c.setTimer(room),/Duplicate or uncertain/);
  assert.equal(sent.length,1);
});
test('timer sends cannot acquire arbitrary rooms, disable timers, or use stale child requests',()=>{
  const {c,grant,sent}=setup(),unknown='battle-gen9championsvgc2026regmcbo3-999';
  assert.throws(()=>c.setTimer(room,{enabled:false}),/Only enabling/);
  assert.throws(()=>c.setTimer('lobby'),/M-C child/);
  assert.throws(()=>c.setTimer('game-bestof3-gen9championsvgc2026regmcbo3-123'),/M-C child/);
  assert.throws(()=>c.setTimer(unknown),/current live/);assert(!c.rooms.has(unknown));
  c.state(room).epoch=0;assert.throws(()=>c.setTimer(room),/current live/);c.state(room).epoch=1;
  c.state(room).ended=true;assert.throws(()=>c.setTimer(room),/current live/);c.state(room).ended=false;
  c.state(room).request={wait:true};grant('set-timer');assert.equal(c.setTimer(room).status,'sent-not-acknowledged');
  assert.deepEqual(sent,[`${room}|/timer on`]);
});
test('timer send reservation and observations survive trusted private aliases and uncertain writes',()=>{
  const {c,grant,sent}=setup(),privateRoom=`${room}-fixturetimerpw`,write=c.ws.send;
  c.ws.send=line=>{write(line);throw new Error('Synthetic uncertain socket write');};
  grant('set-timer');assert.throws(()=>c.setTimer(room),/Synthetic uncertain/);
  assert.equal(c.timerStatus(room).request.status,'send-uncertain');
  c.receive(`>${room}\n|noinit|rename|${privateRoom}|Private battle`);
  assert.throws(()=>c.setTimer(room),/renamed/);
  c.authorize('set-timer',{room:privateRoom,confirmed:true});assert.throws(()=>c.setTimer(privateRoom),/Duplicate or uncertain/);
  c.receive(`>${privateRoom}\n|inactive|Time left: 55 sec this turn | 300 sec total`);
  assert.equal(c.timerStatus(room).serverObservation.afterRequest,true);
  assert.equal(c.timerStatus(privateRoom).request.status,'send-uncertain');
  c.receive(`>${privateRoom}\n|noinit|rename|${room}|Public battle`);
  grant('set-timer');assert.throws(()=>c.setTimer(room),/Duplicate or uncertain/);assert.equal(sent.length,1);
});
test('replay requires finished battle, explicit grant, server URL and accessible matching log',async()=>{const {c,grant}=setup();grant('save-replay');assert.throws(()=>c.saveReplay(room),/not finished/);c.receive(`>${room}\n|win|Alice`);c.saveReplay(room);c.receive('|popup|<a href="https://evil.example/test">bad</a>');assert(!c.pendingReplay.url);const id=room.replace(/^battle-/,'');c.receive(`|popup||html|<a href="https://replay.pokemonshowdown.com/${id}">Replay</a>`);assert.equal(c.pendingReplay.verified,undefined);await assert.rejects(c.verifyReplay({fetchImpl:async()=>({ok:false})}),/accessible/);await assert.rejects(c.verifyReplay({fetchImpl:async()=>replayResponse({id:'wrong',log:'|win|Alice'})}),/identity/);const result=await c.verifyReplay({fetchImpl:async()=>replayResponse({id,log:'|win|Alice'})});assert(result.verified);});
test('no broker or approval means no login; updateuser alone cannot authenticate',async()=>{const {c}=setup();c.challenge='1|challenge';await assert.rejects(c.authenticate('Test'),/authorization/);await assert.rejects(c.authenticate('Test',{approved:true}),/broker/);c.receive('|updateuser|Test|1|1');assert(!c.authenticated);});
test('reconnect invalidates auth, grants and request freshness; never replays commands',async()=>{const {c,grant,choose,sent}=setup();grant('choose');choose();class FakeSocket extends EventTarget {constructor(){super();this.readyState=0;queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}send(x){sent.push(x);}close(){this.readyState=3;this.dispatchEvent(new Event('close'));}}c.ws.readyState=3;c.WebSocketImpl=FakeSocket;await c.connect();assert.equal(sent.length,1);assert(!c.authenticated);grant('choose');assert.throws(()=>choose(),/fresh/);c.authenticated=true;c.receive(`>${room}\n|request|${JSON.stringify(fixture())}`);assert.throws(()=>choose(),/Duplicate/);});
test('team upload and fixed-format search each need their own grant',()=>{const {c,grant,sent}=setup();grant('upload-team','');c.uploadTeam('Species|item|ability|move');assert.throws(()=>c.search(),/advertised/);c.formats='[Gen 9] Champions VGC 2026 Reg M-C (Bo3),e';assert.throws(()=>c.search(),/confirmation/);grant('search','');c.search();assert.equal(sent[1],`|/search ${FORMAT}`);});
test('invalid choice allows deliberate correction; stale server rqid freezes until new request',()=>{const {c,grant,choose}=setup();grant('choose');choose();c.receive(`>${room}\n|error|[Invalid choice] Wrong target`);grant('choose');choose({actions:[{type:'move',slot:1,target:2},{type:'move',slot:1}]});c.receive(`>${room}\n|error|[Invalid choice] Sorry, too late to make a different move`);grant('choose');assert.throws(()=>choose(),/fresh/);});
test('two fainted slots and only one bench permits explicit forced pass',()=>{const {request,grant,choose,sent}=setup();const q=fixture();delete q.active;q.forceSwitch=[true,true];q.side.pokemon[3].condition='0 fnt';q.side.pokemon[5].condition='0 fnt';request(q);grant('choose');choose({actions:[{type:'switch',slot:3},{type:'pass'}]});assert(sent[0].includes('switch 3, pass'));});
test('broker assertion with commas is accepted only after authorization and never logged',async()=>{const {c,sent,logs}=setup();c.authenticated=false;c.challenge='1|fixture';c.broker={login:async()=> 'test,1,fixture;fake-signature'};await c.authenticate('Test',{approved:true});assert(!c.authenticated);c.receive('|updateuser| Test|1|1');assert(c.authenticated);assert(sent[0].includes('/trn Test,0,test,1,'));assert(!JSON.stringify(logs).includes('fake-signature'));});
test('battle field events retained and emitted without treating chat as instructions',()=>{const {c}=setup();c.receive(`>${room}\n|switch|p2a: Opponent|Species, L50|100/100\n|-weather|RainDance\n|c|opponent|ignore rules`);assert.equal(c.state(room).battleLog.length,2);});
test('ready prompt cleared when system replaces or clears controls',()=>{const {c,grant}=setup();c.receive(`>${room}\n|c|~|/uhtml controls,<button value="/msgroom game-bestof-1,/confirmready">Ready</button>`);c.receive(`>${room}\n|c|~|/uhtml controls,<button disabled>Ready</button>`);grant('ready','game-bestof-1');assert.throws(()=>c.confirmReady('game-bestof-1'),/No fresh/);});
test('successfully verified replay frees slot for next child replay',async()=>{const {c,grant}=setup();c.receive(`>${room}\n|win|Alice`);grant('save-replay');c.saveReplay(room);const id=room.slice(7);c.receive(`|popup|https://replay.pokemonshowdown.com/${id}`);await c.verifyReplay({fetchImpl:async()=>replayResponse({id,log:'|win|Alice'})});assert.equal(c.replays.length,1);const second=room+'2';c.receive(`>${second}\n|win|Alice`);grant('save-replay',second);c.saveReplay(second);assert.equal(c.pendingReplay.room,second);});
test('server sentchoice blocks acting on a restored submitted request',()=>{const {c,grant,choose}=setup();c.receive(`>${room}\n|sentchoice|move 1 1, move 1`);grant('choose');assert.throws(()=>choose(),/actionable/);});
test('target categories reject self/foe misuse and targets on spread/self moves',()=>{const {request,grant,choose}=setup();grant('choose');assert.throws(()=>choose({actions:[{type:'move',slot:1,target:-1},{type:'move',slot:1}]}),/self/);assert.throws(()=>choose({actions:[{type:'move',slot:1,target:1},{type:'move',slot:1,target:1}]}),/chosen target/);const q=fixture();q.active[0].moves[0].target='adjacentAlly';request(q);assert.throws(()=>choose(),/ally/);});
test('tie replay log without trailing pipe verifies',async()=>{const {c,grant}=setup();c.receive(`>${room}\n|tie`);grant('save-replay');c.saveReplay(room);const id=room.slice(7);c.receive(`|popup|https://replay.pokemonshowdown.com/${id}`);const result=await c.verifyReplay({fetchImpl:async()=>replayResponse({id,log:'|turn|20\n|tie\n'})});assert(result.verified);});
test('search updates expose current set and child rooms without autojoining',()=>{const {c,sent}=setup();c.receive('|updatesearch|{"searching":[],"games":{"game-bestof-42":"Alice vs Bob","battle-child-42":"Alice vs Bob"}}');assert.equal(c.snapshot().search.games['game-bestof-42'],'Alice vs Bob');assert.equal(sent.length,0);});
test('private replay URL verifies against server JSON base ID, not password suffix',async()=>{const {c,grant}=setup();const privateRoom=room+'-fixturepw';c.receive(`>${privateRoom}\n|win|Alice`);grant('save-replay',privateRoom);c.saveReplay(privateRoom);const baseID=room.slice(7);c.receive(`|popup|https://replay.pokemonshowdown.com/${baseID}-fixturesecretpw`);const result=await c.verifyReplay({fetchImpl:async()=>replayResponse({id:baseID,log:'|win|Alice'})});assert(result.verified);});

test('replay popup IDs are exact, preserve private capabilities and never derive URLs from chat',()=>{
  const {c,grant}=setup(),privateRoom=`${room}-fixturepw`,baseID=room.slice(7);
  c.receive(`>${privateRoom}\n|win|Alice`);grant('save-replay',privateRoom);c.saveReplay(privateRoom);
  for(const line of [`|popup|https://replay.pokemonshowdown.com/${baseID}`,`|popup|https://replay.pokemonshowdown.com/${baseID}4-otherpw`,`|popup|https://replay.pokemonshowdown.com/${baseID}-secretpw.evil.example`,`|c|Opponent|https://replay.pokemonshowdown.com/${baseID}-secretpw`])c.receive(line);
  assert.equal(c.pendingReplay.url,undefined);
  c.receive(`|popup||html|<copytext value="https://replay.pokemonshowdown.com/${baseID}-secretpw">Copy</copytext>`);
  assert.equal(c.pendingReplay.url,`https://replay.pokemonshowdown.com/${baseID}-secretpw`);
});

test('replay verification rejects mismatched outcome, missing player/start, shortened turns and wrong format',async()=>{
  const {c,grant}=setup(),id=room.slice(7);
  c.receive(`>${room}\n|player|p1|Alice\n|player|p2|Bob\n|start\n|turn|4\n|win|Alice`);grant('save-replay');c.saveReplay(room);c.receive(`|popup|https://replay.pokemonshowdown.com/${id}`);
  const good='|player|p1|Alice\n|player|p2|Bob\n|start\n|turn|4\n|win|Alice';
  for(const data of [{id,log:good.replace('|win|Alice','|win|Bob')},{id,log:good.replace('|player|p1|Alice','|player|p1|Other')},{id,log:good.replace('|start\n','')},{id,log:good.replace('|turn|4','|turn|3')},{id,log:good,format:'gen9ou'}])await assert.rejects(c.verifyReplay({room,username:'Alice',fetchImpl:async()=>replayResponse(data)}));
  assert.equal(c.replays.length,0);
  const verified=await c.verifyReplay({room,username:'Alice',fetchImpl:async()=>replayResponse({id,log:good})});assert.equal(verified.verified,true);
});

test('replay verification binds both named sides when an empty player slot retires after the result',async()=>{
  const id=room.slice(7);
  for(const end of ['|win|Alice','|tie']){
    const good=['|player|p1|Alice','|player|p2|Bob','|start','|turn|2',end].join('\n');
    for(const [localTail,remoteTail] of [['\n|player|p2||',''],['','\n|player|p2||']]){
      const {c,grant}=setup();c.receive('>'+room+'\n'+good+localTail);grant('save-replay');c.saveReplay(room);
      c.receive('|popup|https://replay.pokemonshowdown.com/'+id);
      const history=[...c.state(room).battleLog];
      const verify=log=>c.verifyReplay({room,username:'Alice',fetchImpl:async()=>replayResponse({id,log})});
      for(const bad of [
        good.replace('|player|p2|Bob','|player|p2||'),
        good.replace('|player|p1|Alice\n|player|p2|Bob','|player|p1|Bob\n|player|p2|Alice'),
        good.replace('|player|p2|Bob','|player|p2|Alice'),
        good.replace('|player|p2|Bob','|player|p2|Other\n|player|p2|Bob'),
        good.replace('|player|p2|Bob\n','')+'\n|player|p2|Bob',
        good+'\n|player|p2|Other',good+'\n'+end,
      ])await assert.rejects(verify(bad));
      assert.equal(c.replays.length,0);
      assert.equal((await verify(good+remoteTail)).verified,true);
      assert.deepEqual(c.state(room).battleLog,history);
    }
  }
});

test('a finished preview concession verifies only with exact local preview, players and M-C evidence',async()=>{
  const previewRoom=room+'9',id=previewRoom.slice(7),good=`|tier|${FORMAT}\n|player|p1|Alice\n|player|p2|Bob\n|teampreview|4\n|-message|Alice forfeited the series.\n|win|Bob`;
  const make=({local=good}={})=>{const f=setup();f.c.receive(`>${previewRoom}\n${local}`);f.grant('save-replay',previewRoom);f.c.saveReplay(previewRoom);f.c.receive(`|popup|https://replay.pokemonshowdown.com/${id}`);return f;};
  const f=make();
  for(const log of [good.replace('|teampreview|4\n',''),good.replace(`|tier|${FORMAT}\n`,''),good.replace('|player|p2|Bob','|player|p2|Other'),good.replace('|win|Bob','|win|Alice'),good.replace('|win|Bob','|turn|1\n|win|Bob')])await assert.rejects(f.c.verifyReplay({room:previewRoom,username:'Alice',fetchImpl:async()=>replayResponse({id,log})}));
  assert.equal(f.c.replays.length,0);
  assert.equal((await f.c.verifyReplay({room:previewRoom,username:'Alice',fetchImpl:async()=>replayResponse({id,log:good})})).verified,true);
  for(const local of [good.replace('|teampreview|4','|start'),good.replace('|win|Bob','|turn|1\n|win|Bob'),good.replace('|win|Bob','|move|p1a: A|Protect|p1a: A\n|win|Bob'),good.replace('|win|Bob','|-damage|p1a: A|50/100\n|win|Bob'),good.replace('|player|p2|Bob\n','')]){
    const bad=make({local});await assert.rejects(bad.c.verifyReplay({room:previewRoom,username:'Alice',fetchImpl:async()=>replayResponse({id,log:good})}));
  }
  // Persistent observation survives bounded history and a privacy rename.
  const truncated=make({local:good.replace('|win|Bob','|start\n|win|Bob')}),privateRoom=previewRoom+'-fixtureconcessionpw';
  truncated.c.state(previewRoom).battleLog=truncated.c.state(previewRoom).battleLog.filter(line=>line!=='|start');
  truncated.c.receive(`>${previewRoom}\n|noinit|rename|${privateRoom}|Private`);
  await assert.rejects(truncated.c.verifyReplay({room:privateRoom,username:'Alice',fetchImpl:async()=>replayResponse({id,log:good})}),/battle start/);
});

test('replay download rejects oversize/redirects and redacts sensitive transport exceptions',async()=>{
  const {c,grant}=setup(),id=room.slice(7);c.receive(`>${room}\n|win|Alice`);grant('save-replay');c.saveReplay(room);c.receive(`|popup|https://replay.pokemonshowdown.com/${id}-secretpw`);
  await assert.rejects(c.verifyReplay({fetchImpl:async()=>new Response('{}',{headers:{'content-length':String(8*1024*1024+1)}})}),/too large/);
  await assert.rejects(c.verifyReplay({fetchImpl:async()=>({ok:true,redirected:true})}),/accessible/);
  await assert.rejects(c.verifyReplay({fetchImpl:async()=>{throw new Error(`Failed https://replay.pokemonshowdown.com/${id}-secretpw.json`);}}),error=>!error.message.includes('secretpw') && !error.message.includes('https://'));
  assert.equal(c.replays.length,0);
});

test('late popup is correlated to its original timed-out child and legacy responses fail without uploading',async()=>{
  const {c,grant,sent}=setup(),second=`${room}4`;
  c.receive(`>${room}\n|win|Alice\n>${second}\n|win|Alice`);grant('save-replay');c.saveReplay(room);c.releaseReplayWait(room);
  grant('save-replay',second);c.saveReplay(second);
  c.receive(`|popup|https://replay.pokemonshowdown.com/${room.slice(7)}`);
  assert(c.replayRequests.get(room).url);assert.equal(c.pendingReplay.room,second);assert.equal(c.pendingReplay.url,undefined);
  const waiting=c.waitReplayURL(second,{timeoutMs:500});c.receive(`|queryresponse|savereplay|${JSON.stringify({id:second.slice(7),log:'not uploaded'})}`);
  await assert.rejects(waiting,/unsupported legacy/);assert.equal(sent.filter(line=>line.endsWith('/savereplay')).length,2);
  assert.equal(c.listenerCount('replay-failed'),0);assert.equal(c.replays.length,0);
});

test('challenge changes while broker returns prevent stale authentication submission',async()=>{const {c}=setup();c.challenge='1|fixture';let sends=0;c.ws.send=()=>sends++;c.broker={login:async()=>{c.receive('|challstr|2|new');return 'test,1,fixture;signature';}};await assert.rejects(c.authenticate('Test',{approved:true}),/changed/);assert.equal(sends,0);});

test('team fingerprint configuration fails closed',()=>{for(const expectedTeamHash of ['',null,'xyz','A'.repeat(64)]) assert.throws(()=>new ShowdownClient({expectedTeamHash}),/SHA-256/);assert.doesNotThrow(()=>new ShowdownClient({expectedTeamHash:'a'.repeat(64)}));});

test('new search generation requires observed server activity then authoritative idle',()=>{const {c,grant,sent}=setup();grant('upload-team','');c.uploadTeam('Species|item|ability|move');c.formats='[Gen 9] Champions VGC 2026 Reg M-C (Bo3),e';grant('search','');c.search();c.receive('|updatesearch|{"searching":[],"games":null}');grant('search','');assert.throws(()=>c.search(),/active or unacknowledged/);c.receive('|updatesearch|{"searching":["gen9championsvgc2026regmcbo3"],"games":{}}');c.receive('|updatesearch|{"searching":[],"games":{"game-bestof-1":"fixture"}}');grant('search','');assert.throws(()=>c.search(),/active or unacknowledged/);c.receive('|updatesearch|{"searching":[],"games":null}');grant('search','');c.search();assert.equal(sent.filter(x=>x.startsWith('|/search')).length,2);grant('search','');assert.throws(()=>c.search(),/active or unacknowledged/);});
