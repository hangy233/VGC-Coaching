import {ShowdownClient, FORMAT} from './client.mjs';
import {AgentSession} from './agent-session.mjs';
import {reserveSessionStartup,serveLocalSession} from './local-bridge.mjs';
import {createTTYBroker} from './tty-login.mjs';
import {createWindowsCredentialBroker} from './windows-credential-login.mjs';
import {attachTerminalLog} from './terminal-log.mjs';
import {attachMetricsRecorder} from '../metrics/recorder.mjs';
import {saveDecisionNote} from './decision-notes.mjs';
import {recreateDeletedMetricsTeam} from '../metrics/catalog.mjs';
import {verifySetReplayPreservation} from './replay-preservation.mjs';
import {loadRestoredSetProof} from './restored-set.mjs';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve, join, basename, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const workspace = fileURLToPath(new URL('..',import.meta.url));

function opponentForSession({username,challengeOpponent,acceptIncomingChallenge,friendRequest,excludeBots,recoverSet}) {
  if(typeof acceptIncomingChallenge!=='boolean')throw new Error('Incoming challenge mode must be explicitly enabled or disabled');
  if(typeof friendRequest!=='boolean')throw new Error('Friend request must be explicitly enabled or disabled');
  if(challengeOpponent===undefined){
    if(acceptIncomingChallenge)throw new Error('Incoming challenge mode needs --challenge-opponent USER');
    if(friendRequest)throw new Error('A friend request needs --challenge-opponent USER');
    return undefined;
  }
  if(typeof challengeOpponent!=='string' || !/^[a-zA-Z0-9 _-]{1,18}$/.test(challengeOpponent)){
    throw new Error('Supply a valid Showdown challenge opponent');
  }
  const id=challengeOpponent.toLowerCase().replace(/[^a-z0-9]/g,'');
  if(!id || id===username.toLowerCase().replace(/[^a-z0-9]/g,''))throw new Error('The challenge opponent must be a different Showdown account');
  if(excludeBots)throw new Error('Bot exclusion applies only to ladder matchmaking');
  if(recoverSet)throw new Error('Start the named challenge separately from restored-set recovery');
  return id;
}

function eventOnce(client,event,predicate,timeoutMs) {
  let timer, onEvent, onLoss;
  const cleanup=()=>{clearTimeout(timer);client.off(event,onEvent);client.off('disconnected',onLoss);};
  const promise=new Promise((resolvePromise,reject)=>{
    onEvent=value=>{if(predicate(value)){cleanup();resolvePromise(value);}};
    onLoss=()=>{cleanup();reject(new Error('Connection lost'));};
    client.on(event,onEvent);client.on('disconnected',onLoss);
    timer=setTimeout(()=>{cleanup();reject(new Error('Session setup timed out'));},timeoutMs);
  });
  promise.catch(()=>{});return {promise,cancel:cleanup};
}

/** The explicit saved-login option does not grant permission to queue battles. */
export function parseSessionArgs(argv) {
  const args=[...argv], username=args.shift();let teamFile,authorizedSets=1,autoReady=true,loginMethod='terminal',saveReplays=false,battleTimer=false,excludeBots=false,recoverSet,challengeOpponent,acceptIncomingChallenge=false,friendRequest=false;
  const valueFor=()=>{const value=args.shift();if(!value || value.startsWith('--'))throw new Error('Missing session option value');return value;};
  while(args.length){
    const key=args.shift();
    if(key==='--team')teamFile=valueFor();
    else if(key==='--sets')authorizedSets=Number(valueFor());
    else if(key==='--manual-ready')autoReady=false;
    else if(key==='--saved-login')loginMethod='windows-credential-manager';
    else if(key==='--save-replays')saveReplays=true;
    else if(key==='--battle-timer')battleTimer=true;
    else if(key==='--exclude-bots')excludeBots=true;
    else if(key==='--challenge-opponent'){
      if(challengeOpponent!==undefined)throw new Error('Supply only one challenge opponent');
      challengeOpponent=valueFor();
    }
    else if(key==='--accept-incoming-challenge')acceptIncomingChallenge=true;
    else if(key==='--friend-request')friendRequest=true;
    else if(key==='--recover-set'){if(recoverSet)throw new Error('Supply only one restored set');recoverSet=valueFor();}
    else throw new Error('Unknown session option');
  }
  if(!/^[A-Za-z0-9 _-]{1,18}$/.test(username || '') || !teamFile || !Number.isInteger(authorizedSets) || authorizedSets<1 || authorizedSets>100)
    throw new Error('Usage: node --use-env-proxy showdown/session.mjs USERNAME --team TEAM_FILE [--sets 1] [--manual-ready] [--saved-login] [--save-replays] [--battle-timer] [--exclude-bots] [--recover-set CANONICAL_PARENT] [--challenge-opponent USER [--accept-incoming-challenge] [--friend-request]]');
  if(recoverSet&&(!/^game-bestof3-gen9championsvgc2026regmcbo3-[1-9]\d*$/u.test(recoverSet)||autoReady))throw new Error('Restored-set recovery needs a canonical M-C parent and --manual-ready');
  const opponent=opponentForSession({username,challengeOpponent,acceptIncomingChallenge,friendRequest,excludeBots,recoverSet});
  return {username,teamFile:resolve(teamFile),authorizedSets,autoReady,loginMethod,saveReplays,battleTimer,excludeBots,...(recoverSet?{recoverSet}:{}),...(opponent?{challengeOpponent:opponent}:{}),...(acceptIncomingChallenge?{acceptIncomingChallenge:true}:{}),...(friendRequest?{friendRequest:true}:{})};
}

/** Login stays in a visible user terminal; MCP controls only the authenticated object. */
export async function runSession({username,teamFile,authorizedSets=1,autoReady=true,loginMethod='terminal',saveReplays=false,battleTimer=false,excludeBots=false,recoverSet,challengeOpponent,acceptIncomingChallenge=false,friendRequest=false,input=process.stdin,output=process.stderr,signals=process,clientFactory=options=>new ShowdownClient(options),brokerFactory,descriptorPath=join(workspace,'cache','showdown-session.json'),metrics=true,metricsWorkspace,onLifecycle=()=>{}}={}) {
  if(!/^[A-Za-z0-9 _-]{1,18}$/.test(username || '') || !teamFile || !Number.isInteger(authorizedSets) || authorizedSets<1 || authorizedSets>100) throw new Error('Supply a valid username, team file and set limit (1–100)');
  if(!['terminal','windows-credential-manager'].includes(loginMethod))throw new Error('Unsupported login method');
  if(typeof saveReplays!=='boolean'||saveReplays&&!metrics)throw new Error('Authorized replay policy requires enabled local metrics recording');
  if(typeof battleTimer!=='boolean')throw new Error('Battle timer policy must be explicitly enabled or disabled');
  if(typeof excludeBots!=='boolean')throw new Error('Bot-exclusion policy must be explicitly enabled or disabled');
  const opponent=opponentForSession({username,challengeOpponent,acceptIncomingChallenge,friendRequest,excludeBots,recoverSet});
  if(typeof onLifecycle!=='function')throw new Error('A synchronous lifecycle observer is required');
  const lifecycle=phase=>{const result=onLifecycle(phase);if(result&&typeof result.then==='function')throw new Error('Lifecycle observers must be synchronous');};
  if(!input.isTTY || !output.isTTY || typeof input.setRawMode!=='function')throw new Error('Run this command in a visible user-operated terminal; password pipes and redirects are not supported');
  const {Teams,TeamValidator}=require('pokemon-showdown');
  const team=Teams.import(await readFile(teamFile,'utf8'));
  if(!team || team.length!==6)throw new Error('Expected a six-Pokémon team');
  const problems=new TeamValidator('gen9championsvgc2026regmc').validateTeam(team);
  if(problems?.length)throw new Error('Team validation failed: '+problems.join('; '));
  const packed=Teams.pack(team), expectedTeamHash=createHash('sha256').update(packed).digest('hex');
  if(recoverSet&&(!metrics||autoReady))throw new Error('Restored-set recovery requires metrics and manual readiness');
  const metricRoot=metricsWorkspace||(basename(dirname(descriptorPath))==='cache'?resolve(dirname(descriptorPath),'..'):dirname(descriptorPath));
  // Validate retained ownership before constructing a broker or opening a socket.
  const restoredSetProof=recoverSet?await loadRestoredSetProof({workspace:metricRoot,parentId:recoverSet,teamId:expectedTeamHash,username}):undefined;
  const broker=brokerFactory ? brokerFactory({username,loginMethod}) : loginMethod==='windows-credential-manager' ? createWindowsCredentialBroker({username}) : createTTYBroker();
  const client=clientFactory({expectedTeamHash,broker,challengeOpponent:opponent,acceptIncomingChallenge,log:()=>{}});
  let session, bridge, startup, challenge, identity, recorder, detachLog=()=>{};
  let stopRequested=false;
  const stop=()=>{stopRequested=true;client.close();};
  for(const signal of ['SIGINT','SIGTERM','SIGHUP'])signals.on(signal,stop);
  try {
    startup=await reserveSessionStartup(descriptorPath);
    if(stopRequested)return;
    challenge=eventOnce(client,'challenge',()=>!!client.challenge,25000);
    lifecycle('before-connect');
    if(stopRequested)return;
    await client.connect();await challenge.promise;
    output.write(`Sign in as ${username}${loginMethod==='windows-credential-manager' ? ' using Windows Credential Manager' : ''}. Team validated for M-C; set limit: ${authorizedSets}. Signing in does not queue.\n`);
    identity=eventOnce(client,'identity',()=>client.authenticated,150000);
    lifecycle('before-authenticate');
    if(stopRequested)return;
    await client.authenticate(username,{approved:true});await identity.promise;
    lifecycle('after-authenticate');
    if(friendRequest && !stopRequested && client.connected && client.authenticated){
      client.authorize('friend-request',{confirmed:true});
      client.addChallengeOpponentFriend();
      output.write(`Friend request command sent to ${opponent}.\n`);
    }
    const recorderFactory=async({team,teamId,name,session:owner,approvedTeamChange=false})=>{
      if(approvedTeamChange)await recreateDeletedMetricsTeam({workspace:metricRoot,teamId});
      let warned=false;
      return attachMetricsRecorder(client,{workspace:metricRoot,username,teamId,team,name,session:owner,onError:()=>{if(!warned){warned=true;output.write('Team metrics could not be saved; battle controls remain available.\n');}}});
    };
    session=new AgentSession(client,{username,packed,authorizedSets,autoReady,excludeBots,challengeOpponent:opponent,acceptIncomingChallenge,recorderFactory,decisionNoteWriter:args=>saveDecisionNote({workspace:metricRoot,...args}),replayPolicy:saveReplays,timerPolicy:battleTimer,restoredSetProof,replayPreservationVerifier:args=>verifySetReplayPreservation({workspace:metricRoot,...args})});
    if(metrics){
      recorder=await recorderFactory({team,teamId:expectedTeamHash,name:basename(teamFile,'.txt'),session});
      session.attachMetricsRecorder(recorder);
    }
    session.enableRestoredSetObservation();
    let onDisconnected;
    const disconnected=new Promise(resolvePromise=>{onDisconnected=resolvePromise;client.once('disconnected',onDisconnected);});
    // Credentials and login events never enter the terminal battle formatter.
    detachLog=attachTerminalLog(client,{output});
    // Never permit hidden reconnect/authentication through the control interface.
    client.connect=async()=>{throw new Error('Start a new user-operated login after disconnect');};
    try {
      lifecycle('before-bridge');
      bridge=await serveLocalSession(session,{descriptorPath});
      startup.close();startup=undefined;
      if(client.connected && client.authenticated){
        output.write(`Signed in. MCP battle controls are ready; live battle events will appear here.\nFormat: ${FORMAT}. Auto-ready within the authorized set: ${autoReady ? 'on' : 'off'}. Save completed BO3 replays with existing privacy: ${saveReplays?'authorized/on':'off'}. Timer after the first sent choice of each child: ${battleTimer?'authorized/on':'off'}.\nBefore any control mutation, claim exclusive control with battle_control_claim. Deadline protection starts off: configure battle_set_control_policy while idle within your battle/forfeit authorization, then stage a fresh complete fallback on each request before optional analysis. Signing in, claiming and enabling protection never queue. Ctrl-C closes the session.\n`);
        if(opponent)output.write(`Direct challenges are restricted to ${opponent}.\n`);
        else output.write(`Server ladder-bot exclusion required: ${excludeBots?'on; confirm battle_set_matchmaking_policy before searching':'off'}. Only authenticated server settings confirm this preference; no human-only guarantee is inferred.\n`);
        await disconnected;
      }
    }finally{client.off('disconnected',onDisconnected);}
    // Allow the local stop RPC to flush its result before shutting down the listener.
    await new Promise(resolvePromise=>setTimeout(resolvePromise,50));
  } finally {
    startup?.close();
    challenge?.cancel();identity?.cancel();
    await bridge?.close();detachLog();await (session?.metricsRecorder||recorder)?.close();session?.dispose();client.close();
    for(const signal of ['SIGINT','SIGTERM','SIGHUP'])signals.off(signal,stop);
    lifecycle('end');
  }
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    await runSession(parseSessionArgs(process.argv.slice(2)));
  }catch(error){process.stderr.write(`Battle session stopped: ${error.message}\n`);process.exitCode=1;}
}
