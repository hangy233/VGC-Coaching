import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {spawnSync} from 'node:child_process';
import {Writable} from 'node:stream';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {runSession,parseSessionArgs} from './session.mjs';
import {ShowdownClient} from './client.mjs';
import {callLocalSession,reserveSessionStartup} from './local-bridge.mjs';

// Self-contained native Champions team; no dependence on a user's untracked files.
const TEAM = `Golisopod-Mega @ Golisopite
Ability: Emergency Exit
Level: 50
EVs: 32 HP / 32 Atk / 2 SpD
Brave Nature
- Sucker Punch
- Iron Head
- Leech Life
- Protect

Kommo-o @ Sitrus Berry
Ability: Soundproof
Level: 50
EVs: 32 HP / 12 Def / 22 SpA
Modest Nature
- Clangorous Soul
- Clanging Scales
- Aura Sphere
- Protect

Rillaboom @ Miracle Seed
Ability: Grassy Surge
Level: 50
EVs: 25 HP / 32 Atk / 1 Def / 6 SpD / 2 Spe
Adamant Nature
- Wood Hammer
- Grassy Glide
- High Horsepower
- Fake Out

Politoed @ Leftovers
Ability: Drizzle
Level: 50
EVs: 32 HP / 2 Def / 32 SpA
Modest Nature
- Weather Ball
- Muddy Water
- Ice Beam
- Protect

Farigiraf @ Grassy Seed
Ability: Armor Tail
Level: 50
EVs: 32 HP / 16 Def / 18 SpD
Sassy Nature
- Psychic
- Helping Hand
- Trick Room
- Protect

Sylveon @ Fairy Feather
Ability: Pixilate
Level: 50
EVs: 32 HP / 2 Def / 32 SpA
Quiet Nature
- Hyper Voice
- Hyper Beam
- Calm Mind
- Protect
`;
const ASSERTION = 'synthetic-assertion-not-a-real-credential';
const CHALLENGE = '1|synthetic-challenge';
const deadline = (promise,ms=3000) => {
  let timer;
  return Promise.race([promise,new Promise((_resolve,reject)=>{timer=setTimeout(()=>reject(new Error('Synthetic session lifecycle timed out')),ms);})]).finally(()=>clearTimeout(timer));
};

function terminal() {
  let rendered = '';
  const updates = new EventEmitter();
  const output = new Writable({write(chunk,_encoding,done) { rendered+=chunk;updates.emit('text');done(); }});
  output.isTTY=true;
  const input = Object.assign(new EventEmitter(),{isTTY:true,setRawMode(){}});
  const until = pattern => {
    if(pattern.test(rendered))return Promise.resolve();
    return new Promise(resolve=>{const onText=()=>{if(pattern.test(rendered)){updates.off('text',onText);resolve();}};updates.on('text',onText);});
  };
  return {input,output,rendered:()=>rendered,until};
}

class SyntheticClient extends ShowdownClient {
  constructor(options) {
    super(options);this.connectCalls=0;this.closeCalls=0;this.commands=[];
    // This transport never opens a socket. The real authenticate implementation
    // still exercises broker handoff and server identity acknowledgment.
    this.ws={readyState:1,send:command=>{
      if(command.startsWith('|/trn '))queueMicrotask(()=>this.receive('|updateuser|FixturePlayer|1|1'));
      else this.commands.push(command);
    },close:()=>this.close()};
  }
  async connect() {
    this.connectCalls++;this.connected=true;this.epoch++;
    this.formats='[Gen 9] Champions VGC 2026 Reg M-C (Bo3),e';
    queueMicrotask(()=>this.receive('|challstr|'+CHALLENGE));
  }
  close() {this.closeCalls++;this.connected=false;this.authenticated=false;this.emit('disconnected');}
}

async function fixture({login=async()=>ASSERTION,disconnectDuringSetup=false,autoReady=true,loginMethod='terminal',challengeOpponent,friendRequest=false,onLifecycle=()=>{}}={}) {
  const directory=await mkdtemp(join(tmpdir(),'vgc-session-'));
  const teamFile=join(directory,'team.txt'),descriptorPath=join(directory,'control.json');
  await writeFile(teamFile,TEAM);
  const tty=terminal(),signals=new EventEmitter(),loginCalls=[],brokerOptions=[];let client;
  const options={username:'FixturePlayer',teamFile,descriptorPath,authorizedSets:1,autoReady,loginMethod,challengeOpponent,friendRequest,input:tty.input,output:tty.output,signals,onLifecycle,
    brokerFactory:configuration=>{brokerOptions.push(configuration);return {login:async context=>{loginCalls.push({username:context.username,origin:context.origin});assert.equal(context.challenge,CHALLENGE);return login(context);}};},
    clientFactory:configuration=>{
      client=new SyntheticClient(configuration);
      if(disconnectDuringSetup){
        let connect=client.connect;
        Object.defineProperty(client,'connect',{configurable:true,get:()=>connect,set:value=>{
          connect=value;
          // runSession disables reconnection immediately before asynchronous
          // bridge creation. Disconnect precisely across that setup boundary.
          if(client.authenticated)queueMicrotask(()=>client.close());
        }});
      }
      return client;
    }};
  const running=runSession(options);running.catch(()=>{});
  const cleanup=async()=>{
    client?.close();
    await deadline(running).catch(()=>{});
    await rm(directory,{recursive:true,force:true});
  };
  return {directory,teamFile,descriptorPath,tty,signals,loginCalls,brokerOptions,options,running,client:()=>client,cleanup};
}

test('requires a genuine user TTY before constructing a broker, client, or connection',async()=>{
  for(const loginMethod of ['terminal','windows-credential-manager'])for(const change of [({input})=>{input.isTTY=false;},({output})=>{output.isTTY=false;},({input})=>{delete input.setRawMode;}]){
    const tty=terminal();change(tty);let touched=false;
    await assert.rejects(runSession({username:'FixturePlayer',teamFile:'unused-before-TTY-check',loginMethod,input:tty.input,output:tty.output,
      clientFactory:()=>{touched=true;throw new Error('Must not construct');},brokerFactory:()=>{touched=true;throw new Error('Must not construct');}}),/visible user-operated terminal/);
    assert.equal(touched,false);
  }
});

test('rejects invalid teams before authentication or connection',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'vgc-invalid-team-')),teamFile=join(directory,'team.txt'),tty=terminal();let touched=false;
  try{
    await writeFile(teamFile,'Pikachu\n- Protect\n');
    await assert.rejects(runSession({username:'FixturePlayer',teamFile,input:tty.input,output:tty.output,
      clientFactory:()=>{touched=true;},brokerFactory:()=>{touched=true;}}),/six-Pokémon team/);
    assert.equal(touched,false);
  }finally{await rm(directory,{recursive:true,force:true});}
});

test('login is terminal-only, publishes local controls afterward, streams events, and stops cleanly over IPC',async()=>{
  let finishLogin;
  const f=await fixture({login:()=>new Promise(resolve=>{finishLogin=resolve;})});
  try{
    await deadline(f.tty.until(/Sign in as FixturePlayer/));
    await assert.rejects(readFile(f.descriptorPath),/ENOENT/);
    assert(!f.tty.rendered().includes('MCP battle controls are ready'));
    finishLogin(ASSERTION);
    await deadline(f.tty.until(/MCP battle controls are ready/));
    assert.equal(f.client().connectCalls,1);
    assert.deepEqual(f.loginCalls,[{username:'FixturePlayer',origin:'https://play.pokemonshowdown.com'}]);
    assert.deepEqual(f.brokerOptions,[{username:'FixturePlayer',loginMethod:'terminal'}]);
    const descriptor=JSON.parse(await readFile(f.descriptorPath,'utf8'));
    assert.equal(descriptor.version,1);
    assert.equal(typeof descriptor.address,'string');
    assert(!('port' in descriptor));
    const reply=await callLocalSession(f.descriptorPath,{id:'status',op:'status'});
    assert.equal(reply.ok,true);assert.equal(reply.result.username,'FixturePlayer');
    assert.equal(reply.result.authenticated,true);assert.equal(reply.result.searchesSent,0);
    assert.equal(reply.result.controller.required,true);assert.equal(reply.result.controller.owner,null);
    assert.equal(reply.result.authorizedSets,1);assert.equal(reply.result.autoReady,true);
    assert.match(reply.result.teamSha256,/^[a-f0-9]{64}$/);
    assert.equal(reply.result.metrics.enabled,true);assert.equal(reply.result.metrics.teamId,reply.result.teamSha256);
    const synced=await callLocalSession(f.descriptorPath,{id:'metrics-initialize',op:'metrics-sync'});
    assert.equal(synced.ok,true,JSON.stringify(synced));assert.equal(synced.result.state,'ready');assert.equal(synced.result.stableReport.games,0);
    assert.match(await readFile(synced.result.stableReport.path,'utf8'),/<!doctype html>/i);
    assert.deepEqual(f.client().commands,[]); // Signing in must not search or upload.
    await assert.rejects(f.client().connect(),/new user-operated login/);
    const room='battle-gen9championsvgc2026regmcbo3-321';
    f.client().receive(`>${room}\n|turn|1\n|move|p1a: Kommo-o|Aura Sphere|p2a: Archaludon\n|-damage|p2a: Archaludon|28/100\n|win|FixturePlayer`);
    assert.match(f.tty.rendered(),/\[Battle 321\] Turn 1/);
    assert.match(f.tty.rendered(),/Kommo-o used Aura Sphere/);
    assert.match(f.tty.rendered(),/Archaludon HP → 28\/100/);
    assert.match(f.tty.rendered(),/Winner: FixturePlayer/);
    for(const entry of await readdir(f.directory,{withFileTypes:true}))if(entry.isFile()){
      const saved=await readFile(join(f.directory,entry.name),'utf8');
      assert(!saved.includes(ASSERTION));assert(!saved.includes(CHALLENGE));assert(!saved.includes('password'));
    }
    assert(!f.tty.rendered().includes(ASSERTION));assert(!f.tty.rendered().includes(CHALLENGE));
    const missingLease=await callLocalSession(f.descriptorPath,{id:'stop-without-lease',op:'stop',confirmed:true});assert.equal(missingLease.ok,false);assert.equal(f.client().connected,true);
    const claimed=await callLocalSession(f.descriptorPath,{id:'claim-stop',op:'control-claim',confirmed:true,controllerId:'session-fixture'});assert.equal(claimed.ok,true);
    assert.match(claimed.result.controllerLease,/^[a-f0-9]{64}$/);
    const stopped=await callLocalSession(f.descriptorPath,{id:'stop',op:'stop',confirmed:true,controllerLease:claimed.result.controllerLease});
    assert.equal(stopped.ok,true);assert.equal(stopped.result.stopped,true);
    await deadline(f.running);
    assert.equal(f.client().connected,false);
    await assert.rejects(readFile(f.descriptorPath),/ENOENT/);
    for(const signal of ['SIGINT','SIGTERM','SIGHUP'])assert.equal(f.signals.listenerCount(signal),0);
    assert.equal(f.client().listenerCount('battle-event'),0);
    assert.equal(f.client().listenerCount('disconnected'),0);
    assert.match(f.tty.rendered(),/Connection closed/);
  }finally{await f.cleanup();}
});

test('manual readiness preference reaches the local session and Ctrl-C closes without queuing',async()=>{
  const f=await fixture({autoReady:false});
  try{
    await deadline(f.tty.until(/MCP battle controls are ready/));
    assert.match(f.tty.rendered(),/Auto-ready within the authorized set: off/);
    const status=await callLocalSession(f.descriptorPath,{id:'status',op:'status'});
    assert.equal(status.result.autoReady,false);
    f.signals.emit('SIGINT');
    await deadline(f.running);
    assert.equal(f.client().commands.length,0);
    await assert.rejects(readFile(f.descriptorPath),/ENOENT/);
    assert.equal(f.signals.eventNames().length,0);
  }finally{await f.cleanup();}
});

test('authentication failure closes client and never leaves controls or lifecycle listeners',async()=>{
  const f=await fixture({login:async()=>{throw new Error('Synthetic login declined');}});
  try{
    await assert.rejects(deadline(f.running),/Synthetic login declined/);
    assert.equal(f.client().connected,false);
    await assert.rejects(readFile(f.descriptorPath),/ENOENT/);
    assert.equal(f.signals.eventNames().length,0);
    assert.equal(f.client().listenerCount('challenge'),0);
    assert.equal(f.client().listenerCount('identity'),0);
    assert.equal(f.client().listenerCount('disconnected'),0);
    assert(!f.tty.rendered().includes('MCP battle controls are ready'));
  }finally{await f.cleanup();}
});

test('disconnect during asynchronous bridge setup is observed and removes the descriptor',async()=>{
  const f=await fixture({disconnectDuringSetup:true});
  try{
    await deadline(f.running);
    assert.equal(f.client().connected,false);
    assert.equal(f.client().commands.length,0);
    await assert.rejects(readFile(f.descriptorPath),/ENOENT/);
    assert(!f.tty.rendered().includes('MCP battle controls are ready'));
    assert.equal(f.signals.eventNames().length,0);
    assert.equal(f.client().listenerCount('battle-event'),0);
    assert.equal(f.client().listenerCount('disconnected'),0);
  }finally{await f.cleanup();}
});

test('stale, live and unidentifiable descriptors are preserved before saved authentication',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'vgc-preauth-session-'));
  const teamFile=join(directory,'team.txt'),descriptorPath=join(directory,'control.json');
  try {
    await writeFile(teamFile,TEAM);
    const child=spawnSync(process.execPath,['-e',''],{windowsHide:true});
    assert.equal(child.status,0);
    const address=process.platform==='win32'?'\\\\.\\pipe\\vgc-battle-'+'a'.repeat(32):join(directory,'.vgc-'+'a'.repeat(16)+'.sock');
    const previous={version:1,sessionId:'fixture',address,capability:'b'.repeat(64)};
    for (const [bytes,code] of [
      [JSON.stringify({...previous,pid:child.pid}),'STALE_SESSION_DESCRIPTOR'],
      [JSON.stringify({...previous,pid:process.pid}),'EEXIST'],
      ['{"sessionId":"partial","pid":12345}','EEXIST'],
      ['{','EEXIST'],
    ]) {
      const tty=terminal(),signals=new EventEmitter(),phases=[];let client,loginCalls=0;
      await writeFile(descriptorPath,bytes);
      await assert.rejects(deadline(runSession({username:'FixturePlayer',teamFile,descriptorPath,loginMethod:'windows-credential-manager',
        input:tty.input,output:tty.output,signals,onLifecycle:phase=>phases.push(phase),
        clientFactory:options=>(client=new SyntheticClient(options)),brokerFactory:()=>({login:async()=>{loginCalls++;return ASSERTION;}})})),{code});
      assert.equal(await readFile(descriptorPath,'utf8'),bytes);
      assert.equal(client.connectCalls,0);assert.equal(loginCalls,0);assert.equal(client.commands.length,0);
      assert.equal(client.connected,false);assert.equal(signals.eventNames().length,0);
      assert.equal(client.listenerCount('disconnected'),0);assert.deepEqual(phases,['end']);
      assert(!tty.rendered().includes('MCP battle controls are ready'));
    }
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('a second starter cannot authenticate while the first login is pending',async()=>{
  let finishLogin;
  const f=await fixture({loginMethod:'windows-credential-manager',login:()=>new Promise(resolve=>{finishLogin=resolve;})});
  try {
    await deadline(f.tty.until(/Sign in as FixturePlayer/));
    let secondClient,secondLogins=0;
    await assert.rejects(deadline(runSession({...f.options,
      clientFactory:options=>(secondClient=new SyntheticClient(options)),
      brokerFactory:()=>({login:async()=>{secondLogins++;return ASSERTION;}})})),{code:'SESSION_STARTING'});
    assert.equal(secondClient.connectCalls,0);assert.equal(secondLogins,0);assert.equal(secondClient.commands.length,0);
    await assert.rejects(readFile(f.descriptorPath),/ENOENT/);
    finishLogin(ASSERTION);
    await deadline(f.tty.until(/MCP battle controls are ready/));
    assert.equal(f.loginCalls.length,1);assert.equal(f.client().commands.length,0);
  } finally { await f.cleanup(); }
});

test('cancellation during reservation and at setup boundaries prevents subsequent connection or credential use',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'vgc-cancel-startup-'));
  const teamFile=join(directory,'team.txt'),descriptorPath=join(directory,'control.json');
  try {
    await writeFile(teamFile,TEAM);
    for(const boundary of ['reservation','before-connect','before-authenticate']){
      const signals=new EventEmitter(),tty=terminal(),phases=[];let client,logins=0;
      await deadline(runSession({username:'FixturePlayer',teamFile,descriptorPath,loginMethod:'windows-credential-manager',input:tty.input,output:tty.output,signals,
        clientFactory:options=>{
          client=new SyntheticClient(options);
          if(boundary==='reservation')queueMicrotask(()=>signals.emit('SIGTERM'));
          return client;
        },
        brokerFactory:()=>({login:async()=>{logins++;return ASSERTION;}}),
        onLifecycle:phase=>{phases.push(phase);if(phase===boundary)signals.emit('SIGTERM');},
      }));
      assert.equal(client.connectCalls,boundary==='before-authenticate'?1:0);
      assert.equal(logins,0);assert.equal(client.commands.length,0);
      assert.equal(phases.at(-1),'end');assert(!phases.includes('after-authenticate'));
      if(boundary==='reservation')assert.deepEqual(phases,['end']);
      assert.equal(signals.eventNames().length,0);
      await assert.rejects(readFile(descriptorPath),/ENOENT/);
      const next=await reserveSessionStartup(descriptorPath);
      next.close();
    }
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('an exited startup owner releases the operating-system lock without publishing controls',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'vgc-abandoned-startup-'));
  const descriptorPath=join(directory,'control.json');
  try {
    const source="const {reserveSessionStartup}=await import(process.argv[1]);globalThis.pending=await reserveSessionStartup(process.argv[2]);process.exit(0)";
    const child=spawnSync(process.execPath,['--input-type=module','-e',source,new URL('./local-bridge.mjs',import.meta.url).href,descriptorPath],{windowsHide:true,encoding:'utf8'});
    assert.equal(child.status,0,child.stderr);
    await assert.rejects(readFile(descriptorPath),/ENOENT/);
    const next=await reserveSessionStartup(descriptorPath);
    next.close();
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('existing session descriptor is preserved and failed setup still closes the new client',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'vgc-existing-session-')),teamFile=join(directory,'team.txt'),descriptorPath=join(directory,'control.json');
  const previous='{"sessionId":"previous-session","pid":12345}',tty=terminal(),signals=new EventEmitter();let client;
  try{
    await writeFile(teamFile,TEAM);await writeFile(descriptorPath,previous);
    await assert.rejects(deadline(runSession({username:'FixturePlayer',teamFile,descriptorPath,input:tty.input,output:tty.output,signals,
      clientFactory:options=>(client=new SyntheticClient(options)),brokerFactory:()=>({login:async()=>ASSERTION})})),/descriptor already exists/);
    assert.equal(await readFile(descriptorPath,'utf8'),previous);
    assert.equal(client.connected,false);assert.equal(client.commands.length,0);
    assert.equal(signals.eventNames().length,0);
    assert.equal(client.listenerCount('disconnected'),0);
    assert(!tty.rendered().includes('MCP battle controls are ready'));
  }finally{client?.close();await rm(directory,{recursive:true,force:true});}
});

test('saved login is explicit in CLI parsing; default and unrelated controls are unchanged',()=>{
  const defaults=parseSessionArgs(['FixturePlayer','--team','approved-team.txt']);
  assert.deepEqual(defaults,{username:'FixturePlayer',teamFile:resolve('approved-team.txt'),authorizedSets:1,autoReady:true,loginMethod:'terminal',saveReplays:false,battleTimer:false,excludeBots:false});
  assert.equal(parseSessionArgs(['FixturePlayer','--team','approved-team.txt','--exclude-bots']).excludeBots,true);
  const saved=parseSessionArgs(['FixturePlayer','--saved-login','--team','approved-team.txt','--sets','2','--manual-ready']);
  assert.deepEqual(saved,{...defaults,authorizedSets:2,autoReady:false,loginMethod:'windows-credential-manager'});
  for(const args of [
    ['FixturePlayer','--team','approved-team.txt','--password','do-not-echo-me'],
    ['FixturePlayer','--team','approved-team.txt','--saved-login=do-not-echo-me'],
    ['FixturePlayer','--team','--saved-login'],
    ['FixturePlayer','--team','approved-team.txt','--sets'],
    ['FixturePlayer','--team','approved-team.txt','--sets','0'],
    ['FixturePlayer','--team','approved-team.txt','--sets','1.5'],
    ['FixturePlayer','--team','approved-team.txt','--sets','101'],
  ])assert.throws(()=>parseSessionArgs(args),error=>!error.message.includes('do-not-echo-me'));
});

test('unknown login methods fail before any broker, client, or connection',async()=>{
  const tty=terminal();let touched=false;
  await assert.rejects(runSession({username:'FixturePlayer',teamFile:'unused-team.txt',loginMethod:'automatic',input:tty.input,output:tty.output,
    brokerFactory:()=>{touched=true;},clientFactory:()=>{touched=true;}}),/Unsupported login method/);
  assert.equal(touched,false);
});

test('named session validates its opponent and separate friend request before startup',async()=>{
  const base=['FixturePlayer','--team','approved-team.txt','--manual-ready'];
  assert.equal(parseSessionArgs([...base,'--challenge-opponent','Fixture Opponent']).challengeOpponent,'fixtureopponent');
  const options=parseSessionArgs([...base,'--friend-request','--challenge-opponent','Other_Trainer']);
  assert.equal(options.challengeOpponent,'othertrainer');
  assert.equal(options.friendRequest,true);
  const incoming=parseSessionArgs([...base,'--accept-incoming-challenge','--challenge-opponent','Other_Trainer']);
  assert.equal(incoming.challengeOpponent,'othertrainer');
  assert.equal(incoming.acceptIncomingChallenge,true);
  for(const args of [
    ['--friend-request'],
    ['--accept-incoming-challenge'],
    ['--challenge-opponent'],
    ['--challenge-opponent','Fixture Player'],
    ['--challenge-opponent','---'],
    ['--challenge-opponent','Other,Trainer'],
    ['--challenge-opponent','Other\nTrainer'],
    ['--challenge-opponent','Other','--challenge-opponent','Third'],
    ['--challenge-opponent','Other','--exclude-bots'],
    ['--challenge-opponent','Other','--recover-set','game-bestof3-gen9championsvgc2026regmcbo3-123'],
  ])assert.throws(()=>parseSessionArgs([...base,...args]));
  await assert.rejects(runSession({username:'FixturePlayer',teamFile:'unused.txt',friendRequest:true}),/needs --challenge-opponent/);
  await assert.rejects(runSession({username:'FixturePlayer',teamFile:'unused.txt',acceptIncomingChallenge:true}),/needs --challenge-opponent/);
});

test('named session signs in without starting a match and sends only an explicitly requested friend command',async()=>{
  for(const friendRequest of [false,true]){
    const f=await fixture({challengeOpponent:'Fixture Opponent',friendRequest,autoReady:false});
    try{
      await deadline(f.tty.until(/Direct challenges are restricted to fixtureopponent/));
      const status=await callLocalSession(f.descriptorPath,{id:'named-status',op:'status'});
      assert.equal(status.ok,true);
      assert.equal(status.result.challengeOpponent,'fixtureopponent');
      assert.equal(status.result.searchesSent,0);
      assert.equal(f.client().challengeOpponent,'fixtureopponent');
      assert.deepEqual(f.client().commands,friendRequest?['|/friend add fixtureopponent']:[]);
      assert.equal(f.tty.rendered().includes('Friend request command sent'),friendRequest);
    }finally{await f.cleanup();}
  }
});

test('explicit saved-login selection passes approved account to its broker and still never searches on login',async()=>{
  const f=await fixture({loginMethod:'windows-credential-manager'});
  try{
    await deadline(f.tty.until(/MCP battle controls are ready/));
    assert.deepEqual(f.brokerOptions,[{username:'FixturePlayer',loginMethod:'windows-credential-manager'}]);
    assert.equal(f.loginCalls.length,1);
    assert.match(f.tty.rendered(),/Sign in as FixturePlayer using Windows Credential Manager/);
    assert(!f.tty.rendered().includes('password'));
    const status=await callLocalSession(f.descriptorPath,{id:'saved-status',op:'status'});
    assert.equal(status.ok,true);assert.equal(status.result.authenticated,true);assert.equal(status.result.searchesSent,0);
    assert.deepEqual(f.client().commands,[]);
    assert(!JSON.stringify(status).includes(ASSERTION));assert(!f.tty.rendered().includes(ASSERTION));
    const descriptor=await readFile(f.descriptorPath,'utf8');
    assert(!descriptor.includes(ASSERTION));assert(!descriptor.includes(CHALLENGE));
    const claimed=await callLocalSession(f.descriptorPath,{id:'saved-claim-stop',op:'control-claim',confirmed:true,controllerId:'saved-session-fixture'});assert.equal(claimed.ok,true);
    await callLocalSession(f.descriptorPath,{id:'saved-stop',op:'stop',confirmed:true,controllerLease:claimed.result.controllerLease});
    await deadline(f.running);
    assert.equal(f.client().connected,false);
    await assert.rejects(readFile(f.descriptorPath),/ENOENT/);
  }finally{await f.cleanup();}
});

test('saved-login failure makes one attempt without falling back to terminal login',async()=>{
  const f=await fixture({loginMethod:'windows-credential-manager',login:async()=>{throw new Error('Synthetic saved login unavailable');}});
  try{
    await assert.rejects(deadline(f.running),/Synthetic saved login unavailable/);
    assert.deepEqual(f.brokerOptions,[{username:'FixturePlayer',loginMethod:'windows-credential-manager'}]);
    assert.equal(f.loginCalls.length,1);assert.equal(f.client().connectCalls,1);
    assert.equal(f.client().connected,false);
    assert(!f.tty.rendered().includes('MCP battle controls are ready'));
    await assert.rejects(readFile(f.descriptorPath),/ENOENT/);
    assert.equal(f.signals.eventNames().length,0);
  }finally{await f.cleanup();}
});

test('lifecycle observer records exact normal boundaries with no broker payload',async()=>{
  const phases=[],f=await fixture({loginMethod:'windows-credential-manager',onLifecycle:phase=>phases.push(phase)});
  try{
    await deadline(f.tty.until(/MCP battle controls are ready/));
    assert.deepEqual(phases,['before-connect','before-authenticate','after-authenticate','before-bridge']);
    f.client().close();await deadline(f.running);
    assert.deepEqual(phases,['before-connect','before-authenticate','after-authenticate','before-bridge','end']);
    assert(!JSON.stringify(phases).includes(ASSERTION));assert(!JSON.stringify(phases).includes(CHALLENGE));
  }finally{await f.cleanup();}
});

test('failed pre-auth lifecycle persistence prevents broker authentication and still closes',async()=>{
  const phases=[],f=await fixture({loginMethod:'windows-credential-manager',onLifecycle:phase=>{phases.push(phase);if(phase==='before-authenticate')throw new Error('Synthetic audit unavailable');}});
  try{
    await assert.rejects(deadline(f.running),/Synthetic audit unavailable/);
    assert.deepEqual(phases,['before-connect','before-authenticate','end']);
    assert.equal(f.loginCalls.length,0);assert.equal(f.client().connected,false);
    await assert.rejects(readFile(f.descriptorPath),/ENOENT/);
  }finally{await f.cleanup();}
});
