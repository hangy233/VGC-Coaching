import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {stripVTControlCharacters} from 'node:util';
import {createBattleState,reduceBattleLine,reduceBattleRequest,battleStateSnapshot,invalidateOwnPpObservation} from './battle-state.mjs';
import {validateChoice as compileChoice} from './choice-validation.mjs';
import {cantActionAttribution,ordinaryMoveExecution,UNRECONCILED_ROOM_HISTORY} from './protocol-action.mjs';
export const FORMAT = 'gen9championsvgc2026regmcbo3';
export const FIXED_TEAM_SHA256 = 'e80b1aaaf56dff7456904ca7fe54ff5e8048fe541031b76ad50cbe96e34f68b2';
export const SOCKET = 'wss://sim3.psim.us/showdown/websocket';
const check = (ok, msg) => { if (!ok) throw new Error(msg); };
const roomID = id => typeof id === 'string' && /^[a-z0-9-]+$/.test(id);
const userID = name => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const digest = value => createHash('sha256').update(value).digest('hex');
export function compareTimerObservations(a,b) {
  if(Number.isSafeInteger(a.epoch) && Number.isSafeInteger(b.epoch)) {
    if(a.epoch!==b.epoch)return a.epoch-b.epoch;
    if(Number.isSafeInteger(a.sequence) && Number.isSafeInteger(b.sequence))return a.sequence-b.sequence;
  }
  return a.at-b.at;
}
const digestMove = value => typeof value==='string' ? value.toLowerCase().replace(/[^a-z0-9]/g,'') : null;
const replayID = value => battleRoomIdentity(value)?.replace(/^battle-/, '');
function replayParticipants(history) {
  const participants = {};
  let finished = false;
  for (const line of history) {
    if (/^\|(?:win\|[^|\r\n]+|tie\|?)$/.test(line)) finished = true;
    const player = /^\|player\|(p[12])\|([^|]*)/.exec(line);
    // Empty player rows announce a vacant slot, including departures after a result.
    if (!player || !player[2]) continue;
    const [, side, name] = player, id = userID(name);
    check(id && (participants[side] === id || (!finished && !participants[side])), 'Replay player identity changed or was only recorded after the result');
    participants[side] = id;
  }
  check(participants.p1 && participants.p2 && participants.p1 !== participants.p2, 'Replay lacks distinct players on both sides');
  return participants;
}
const MAX_REPLAY_BYTES = 8 * 1024 * 1024;
const isMcFormat = value => ['gen9championsvgc2026regmc', FORMAT].includes(userID(value));
const OUTGOING_ACTIONS = new Set(['authenticate','join-room','upload-team','search','cancel-search','challenge-opponent','accept-challenge','cancel-challenge','friend-request','choose','ready','forfeit','set-timer','save-replay','set-matchmaking-policy']);
const emptyTransport = () => ({incomingFrames:0,lastIncomingAt:null,outgoingAttempts:0,lastOutgoingAt:null,lastOutgoingAction:null});
const SEARCH_MAINTENANCE_REJECTIONS = new Set([
  'The server will be restarting soon. Best-of-3 battles cannot be started at this time.',
  'The server is restarting. Battles will be available again in a few minutes.',
]);
export function safeServerNotice(value, {authenticated=false}={}) {
  // Server errors can echo authentication input or private access URLs. Retain
  // only bounded plain text after login; sensitive payloads stay metadata-only.
  if(!authenticated || typeof value!=='string')return {text:null,textSuppressed:true,truncated:false};
  const normalized=stripVTControlCharacters(value),text=normalized.replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim();
  const sensitive=/\b(?:password|passwd|assertion|credential|authorization|capability|controllerLease|readReceipt|challstr|access[ _-]?token|auth[ _-]?token)\b|\/(?:trn|utm)\b|https?:\/\/|\||[<>]|\b[a-f0-9]{32,}\b|\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b|\b[A-Za-z0-9_-]{40,}\b/i;
  if([value,text,normalized.replace(/[\p{Cc}\p{Cf}]/gu,'')].some(candidate=>sensitive.test(candidate)))return {text:null,textSuppressed:true,truncated:false};
  return {text:text.slice(0,512),textSuppressed:false,truncated:text.length>512};
}
function abortable(promise, signal) {
  if(signal.aborted){Promise.resolve(promise).catch(()=>{});return Promise.reject(new Error('Replay operation timed out'));}
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(new Error('Replay operation timed out'));
    signal.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}
async function replayJSON(response, signal) {
  const length=response.headers?.get?.('content-length');
  check(!length || !/^\d+$/.test(length) || Number(length)<=MAX_REPLAY_BYTES,'Replay response is too large');
  check(typeof response.body?.getReader==='function','Replay response is not a bounded JSON stream');
  const reader=response.body.getReader(),chunks=[];let bytes=0,complete=false;
  try {
    for(;;){const {done,value}=await abortable(reader.read(),signal);if(done)break;check(value instanceof Uint8Array,'Invalid replay response');bytes+=value.byteLength;check(bytes<=MAX_REPLAY_BYTES,'Replay response is too large');chunks.push(value);}
    complete=true;return JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));
  } finally {if(!complete)Promise.resolve(reader.cancel()).catch(()=>{});reader.releaseLock();}
}
// Room privacy changes preserve this identity; unrelated rooms never become aliases.
const battleRoomIdentity = value => /^(game-bestof3-gen9championsvgc2026regmcbo3-\d+|battle-gen9championsvgc2026regmcbo3-\d+)(?:-[a-z0-9]+pw)?$/.exec(value)?.[1] || null;
const readyContent = value => value.replace(/(?:game-bestof3-|battle-)gen9championsvgc2026regmcbo3-\d+(?:-[a-z0-9]+pw)?/g, id => battleRoomIdentity(id));
const gameplayLine = line => /^\|(?:start(?:\||$)|turn\||upkeep(?:\||$)|switch\||drag\||replace\||detailschange\||move\||cant\||faint\||swap\||-(?!message\|))/.test(line);
const TRAPPED_CHOICE_ERROR = "[Unavailable choice] Can't switch: The active Pokémon is trapped";
const requestShape = request => JSON.stringify({...request,rqid:null,update:null,active:request.active.map(value=>{if(!value)return value;const {trapped,maybeTrapped,...active}=value;return active;})},(_,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value);
function correctedTrappedRequest(previous,next,actions) {
  // Showdown marks corrected requests update:true and does not advance its
  // timer for that flag (room-battle.ts); ordinary requests cannot carry clocks.
  if(!previous||!next||next.update!==true||previous.wait||next.wait||previous.teamPreview||next.teamPreview||previous.forceSwitch||next.forceSwitch||!Array.isArray(previous.active)||!Array.isArray(next.active)||!previous.active.length||previous.active.length!==next.active.length||!Number.isSafeInteger(next.rqid)||next.rqid<=previous.rqid)return false;
  if(requestShape(previous)!==requestShape(next))return false;
  let corrected=false;
  for(let i=0;i<previous.active.length;i++){
    const before=previous.active[i],after=next.active[i];
    if(!before||!after){if(before!==after)return false;continue;}
    if(before.trapped===after.trapped&&before.maybeTrapped===after.maybeTrapped)continue;
    if(actions[i]?.type!=='switch'||before.trapped===true||after.trapped!==true||after.maybeTrapped!==undefined)return false;
    corrected=true;
  }
  return corrected;
}
function rejectedClockWindow(client,room) {
  const action=room.lastAction,prior=room.rejectedClockWindow;
  if(!client.connected||!client.authenticated||room.epoch!==client.epoch||room.ended||room.confirmedChoice||action?.status!=='sent'||action.boundary||action.acceptedAt!==null||!Array.isArray(action.evidence)||action.evidence.length||!Array.isArray(action.actions)||!Number.isFinite(action.sentAt)||action.sentAt<room.receivedAt||action.rqid!==room.request?.rqid||!Number.isSafeInteger(room.battle.turn)||room.battle.turn<1||!Array.isArray(room.request?.active))return null;
  const receivedAt=prior?.receivedAt??room.receivedAt,sequence=prior?.sequence??room.requestSequence;
  if(!Number.isFinite(receivedAt)||!Number.isSafeInteger(sequence))return null;
  const timers=room.timers.filter(entry=>entry.epoch===client.epoch&&compareTimerObservations(entry,{at:receivedAt,epoch:client.epoch,sequence})>=0);
  // If the bounded history may have lost an earlier deadline, do not guess its
  // minimum. This narrow route supports private Time-left observations only.
  if((!prior&&room.timers.length>=20&&timers.length===room.timers.length)||timers.some(entry=>/ has \d+ seconds left\.$/.test(entry.text)))return null;
  if(timers.some(entry=>entry.type==='inactiveoff'))return null;
  const clocks=timers.filter(entry=>entry.type==='inactive'&&/^Time left: \d+ sec this turn(?: \||$)/.test(entry.text));
  if(!clocks.length)return null;
  const deadlineAt=Math.min(prior?.deadlineAt??Infinity,...clocks.map(entry=>entry.at+Number(entry.text.match(/^Time left: (\d+) sec this turn/)[1])*1000));
  const banks=clocks.flatMap(entry=>{const match=entry.text.match(/\| (\d+) sec total(?: \||$)/);return match?[entry.at+Number(match[1])*1000]:[];});
  const bankDeadlineAt=Math.min(prior?.bankDeadlineAt??Infinity,...banks);
  if(Math.min(deadlineAt,bankDeadlineAt)<=client.now())return null;
  return {epoch:client.epoch,room:room.id,turn:room.battle.turn,receivedAt,sequence,originRqid:prior?.originRqid??action.rqid,rejectedRqid:action.rqid,rejectedAt:client.now(),deadlineAt,bankDeadlineAt:Number.isFinite(bankDeadlineAt)?bankDeadlineAt:null,request:structuredClone(room.request),actions:structuredClone(action.actions)};
}
function mergeHistory(source, target) {
  if(!target.length)return {lines:source,tail:[],reconciled:true};
  if(!source.length)return {lines:target,tail:target,reconciled:true};
  if(target.length<=source.length && target.every((line,index)=>line===source[index]))return {lines:source,tail:[],reconciled:true};
  // A newly delivered history can contain the entire previously observed log.
  for(let start=0;start<=target.length-source.length;start++)if(source.every((line,index)=>line===target[start+index]))return {lines:target,tail:target.slice(start+source.length),reconciled:true};
  for(let overlap=Math.min(source.length,target.length);overlap>0;overlap--)if(source.slice(-overlap).every((line,index)=>line===target[index]))return {lines:[...source,...target.slice(overlap)],tail:target.slice(overlap),reconciled:true};
  return {lines:[...source,...target],tail:[],reconciled:false};
}

/** A protocol transport, never a strategy engine. No automatic decisions or retries. */
export class ShowdownClient extends EventEmitter {
  constructor({WebSocketImpl = globalThis.WebSocket, now = Date.now, log = () => {}, broker = null, expectedTeamHash = FIXED_TEAM_SHA256, challengeOpponent, acceptIncomingChallenge=false} = {}) {
    super(); check(typeof expectedTeamHash === 'string' && /^[a-f0-9]{64}$/.test(expectedTeamHash), 'Expected an approved SHA-256 team hash'); this.WebSocketImpl = WebSocketImpl; this.now = now; this.log = log; this.broker = broker;
    this.expectedTeamHash = expectedTeamHash; this.rooms = new Map(); this.roomAliases = new Map(); this.observationSequence = 0; this.connected = false; this.authenticated = false; this.epoch = 0;
    this.sent = new Set(); this.grants = new Map(); this.pendingReplay = null; this.replayRequests = new Map(); this.replays = []; this.formats = ''; this.searchGeneration = 0; this.searchPending = false; this.searchObservedActive = false;
    this.transport = emptyTransport();this.localCloseRequested=false;
    this.ladderBotSetting=null;this.blockBotsAttempt=null;
    check(challengeOpponent===undefined || typeof challengeOpponent==='string' && /^[a-z0-9]{1,18}$/u.test(challengeOpponent),'Expected a canonical Showdown challenge opponent');
    Object.defineProperty(this,'challengeOpponent',{value:challengeOpponent});
    check(typeof acceptIncomingChallenge==='boolean' && (!acceptIncomingChallenge || challengeOpponent),'Incoming challenge mode requires a named opponent');
    Object.defineProperty(this,'acceptIncomingChallenge',{value:acceptIncomingChallenge});
    this.incomingOffer=null;
    this.challengeAttempt=null;
  }
  audit(event, data = {}) { this.log({time: this.now(), event, ...data}); }
  resolveRoom(id) { return this.roomAliases.get(id) || id; }
  state(id) {
    check(roomID(id), 'Invalid room ID');
    id = this.resolveRoom(id);
    if (!this.rooms.has(id)) this.rooms.set(id, {id, request: null, revision: 0, epoch: -1, ended: false, sheets: {}, children: [], battleLog: [], timers: [], readyPrompt: null, readyRevision:0,battle:createBattleState()});
    return this.rooms.get(id);
  }
  renameRoom(oldRoom, room, {resyncJoin = false} = {}) {
    oldRoom = this.resolveRoom(oldRoom);
    const identity = battleRoomIdentity(oldRoom);
    if (!identity || identity !== battleRoomIdentity(room)) return false;
    if (oldRoom === room) return true;
    const source = this.state(oldRoom);
    const target = this.rooms.get(room), records = [source, target].filter(Boolean);
    const requestRecord = records.reduce((latest, record) => {
      if (record.epoch !== this.epoch || !record.request) return latest;
      if (!latest || (record.request.rqid ?? -1) > (latest.request.rqid ?? -1) || record.request.rqid === latest.request.rqid && (record.requestSequence || 0) > (latest.requestSequence || 0)) return record;
      return latest;
    }, null);
    const chosen = requestRecord && records.some(record => JSON.stringify(record.request) === JSON.stringify(requestRecord.request) && this.sent.has(`choose:${record.id}:${record.request.rqid}:${record.revision}`));
    // A private history/request can precede the old header's rename notice.
    // Reconcile its history without discarding existing opponent observations or
    // applying the same boosts twice. Equal lines on different turns stay intact.
    const current = target && (target.observedSequence || 0) > (source.observedSequence || 0) ? target : source;
    const history=mergeHistory(source.battleLog,target?.battleLog || []);
    const battle=structuredClone(!source.battleLog.length && target?.battleLog.length ? target.battle : source.battle);
    if(source.battleLog.length && target?.battleLog.length) {
      if(history.reconciled)for(const line of history.tail)reduceBattleLine(battle,line,{now:this.now,epoch:this.epoch,connected:this.connected});
      else battle.warnings.push(UNRECONCILED_ROOM_HISTORY);
    }
    invalidateOwnPpObservation(battle,'Room history merged or renamed');
    if(requestRecord)reduceBattleRequest(battle,requestRecord.request,{now:this.now,epoch:this.epoch,connected:this.connected});
    const merged = {...current, id:room, revision:Math.max(...records.map(record => record.revision))+1,
      battle,
      sheets:Object.assign({}, ...records.map(record => record.sheets)),
      children:[...new Set(records.flatMap(record => record.children))],
      battleLog:history.lines.slice(-2000),
      // Receipt sequence preserves observation order when alias events share a timestamp.
      timers:records.flatMap(record => record.timers).sort(compareTimerObservations).slice(-20),
      timerRequest:records.map(record=>record.timerRequest).filter(Boolean).sort((a,b)=>b.requestedAt-a.requestedAt)[0] || null,
      ended:records.some(record=>record.ended),
      previewObserved:records.some(record=>record.previewObserved),
      startedObserved:records.some(record=>record.startedObserved),
      startedObservedEpoch:Math.max(-1,...records.map(record=>record.startedObservedEpoch??-1)),
      lastAction:records.map(record=>record.lastAction).filter(Boolean).sort((a,b)=>b.sentAt-a.sentAt)[0],
      readyRevision:Math.max(...records.map(record=>record.readyRevision)),
      forfeitPending:records.find(record=>record.forfeitPending)?.forfeitPending || null,
      readyPrompt:current.readyPrompt || records.find(record=>record.readyPrompt)?.readyPrompt || null};
    if(this.challengeOpponent){
      merged.challengeTitle=records.map(record=>record.challengeTitle).filter(Boolean).sort((a,b)=>b.sequence-a.sequence)[0];
      merged.challengeLinks=[...new Set(records.flatMap(record=>record.challengeLinks||[]))];
      merged.challengePlayers=Object.assign({},...records.map(record=>record.challengePlayers));
      merged.challengePlayerConflict=records.some(record=>record.challengePlayerConflict ||
        Object.entries(record.challengePlayers||{}).some(([side,name])=>merged.challengePlayers[side]!==name));
    }
    merged.pendingRejectedRequest=null;merged.rejectedClockWindow=null;
    if(requestRecord) {
      for(const key of ['request','epoch','receivedAt','requestSequence','confirmedChoice'])merged[key]=requestRecord[key];
      merged.confirmedChoice ||= records.find(record=>record.confirmedChoice && JSON.stringify(record.request)===JSON.stringify(requestRecord.request))?.confirmedChoice || null;
    }
    if(merged.ended){merged.request=null;merged.result=records.find(record=>record.result)?.result;merged.readyPrompt=null;}
    this.rooms.delete(oldRoom);this.rooms.set(room,merged);
    this.roomAliases.delete(room);
    for(const [alias, canonical] of this.roomAliases)if(canonical===oldRoom)this.roomAliases.set(alias,room);
    this.roomAliases.set(oldRoom,room);
    for(const record of this.rooms.values()){
      record.children=[...new Set(record.children.map(child=>this.resolveRoom(child)))];
      if(record.readyParent)record.readyParent=this.resolveRoom(record.readyParent);
    }
    for(const key of [...this.sent]) {
      for(const prefix of ['choose:','ready:','replay:','forfeit:','timer:'])if(key.startsWith(`${prefix}${oldRoom}:`) || key===`${prefix}${oldRoom}`)this.sent.add(`${prefix}${room}${key.slice(prefix.length+oldRoom.length)}`);
      // An explicit rename moves subscribed connections. A search-list handoff
      // can instead race an unconfirmed public join, so its private destination
      // needs one fresh observation join rather than an assumed subscription.
      if(!resyncJoin && key===`join:${this.epoch}:${oldRoom}`)this.sent.add(`join:${this.epoch}:${room}`);
    }
    if(chosen && merged.request)this.sent.add(`choose:${room}:${merged.request.rqid}:${merged.revision}`);
    if(merged.readyPrompt && records.some(record=>record.readyPrompt?.content===merged.readyPrompt.content && this.sent.has(`ready:${record.id}:${record.readyPrompt.token}`)))this.sent.add(`ready:${room}:${merged.readyPrompt.token}`);
    const invalidatedRooms=new Set([oldRoom,room,...(room.startsWith('game-bestof3-')?merged.children:[])]);
    for(const key of this.grants.keys())if([...invalidatedRooms].some(id=>key.endsWith(`:${id}`)))this.grants.delete(key);
    if(this.pendingReplay?.room===oldRoom)this.pendingReplay.room=room;
    if(this.replayRequests.has(oldRoom)){const replay=this.replayRequests.get(oldRoom);this.replayRequests.delete(oldRoom);replay.room=room;this.replayRequests.set(room,replay);}
    for(const replay of this.replays)if(replay.room===oldRoom)replay.room=room;
    if(this.searchState?.games)this.searchState={...this.searchState,games:Object.fromEntries(Object.entries(this.searchState.games).map(([id,title])=>[this.resolveRoom(id),title]))};
    this.emit('room-renamed',{oldRoom,room});
    if(this.searchState)this.emit('search-state',this.searchState);
    return true;
  }
  async connect({timeoutMs = 15000} = {}) {
    check(!this.ws || this.ws.readyState > 1, 'Socket already open or connecting');
    this.epoch++; this.authenticated = false; this.challenge = null; this.expectedUser = null;
    this.challengeAttempt=null;
    this.incomingOffer=null;
    this.ladderBotSetting=null;this.blockBotsAttempt=null;
    this.transport = emptyTransport();this.localCloseRequested=false;
    this.grants.clear(); this.teamHash = null; this.pendingReplay = null; this.searchState = null; this.searchPending = false; this.searchObservedActive = false;
    for (const r of this.rooms.values()) { r.epoch = -1; r.readyPrompt = null;r.pendingRejectedRequest=null;r.rejectedClockWindow=null; invalidateOwnPpObservation(r.battle,'Connection changed'); }
    const epoch=this.epoch,ws = this.ws = new this.WebSocketImpl(SOCKET);
    ws.addEventListener('message', e => {if(this.ws!==ws||this.epoch!==epoch)return; try { this.receive(String(e.data)); } catch { this.incomingOffer=null;for(const r of this.rooms.values())invalidateOwnPpObservation(r.battle,'Protocol error'); this.audit('protocol-error'); this.emit('protocol-error'); } });
    ws.addEventListener('close', event => {
      if(this.ws!==ws||this.epoch!==epoch)return;
      const closeCode=Number.isInteger(event?.code)&&event.code>=1000&&event.code<=4999?event.code:null;
      const reasonCode=closeCode===1000?'ws-close-normal':closeCode===1001?'ws-close-going-away':closeCode===1006?'ws-close-abnormal':closeCode===1008?'ws-close-policy':closeCode===1011?'ws-close-server-error':'ws-close-unclassified';
      const observation={at:this.now(),closeCode,closeWasClean:typeof event?.wasClean==='boolean'?event.wasClean:null,localCloseRequested:this.localCloseRequested,reasonCode,reasonTextRetained:false};
      this.transport.lastDisconnect=observation;
      this.incomingOffer=null;
      this.connected = false; this.authenticated = false;this.ladderBotSetting=null; this.grants.clear(); for(const r of this.rooms.values()){r.pendingRejectedRequest=null;r.rejectedClockWindow=null;invalidateOwnPpObservation(r.battle,'Disconnected');}
      this.audit('disconnected',observation);this.emit('disconnected',observation);
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws.close(); reject(new Error('Connection timed out; no retry attempted')); }, timeoutMs);
      ws.addEventListener('open', () => { clearTimeout(timer);if(this.ws!==ws||this.epoch!==epoch){reject(new Error('Connection changed before open; no retry attempted'));return;} this.connected = true; this.audit('connected', {epoch:this.epoch}); resolve(); }, {once:true});
      ws.addEventListener('error', () => {clearTimeout(timer);if(this.ws===ws&&this.epoch===epoch){this.incomingOffer=null;for(const r of this.rooms.values())invalidateOwnPpObservation(r.battle,'Transport error');} reject(new Error('WebSocket connection failed; no alternate route attempted')); }, {once:true});
    });
  }
  close() { this.localCloseRequested=true;this.incomingOffer=null;this.ladderBotSetting=null;for(const r of this.rooms.values()){r.pendingRejectedRequest=null;r.rejectedClockWindow=null;invalidateOwnPpObservation(r.battle,'Connection closing');} this.ws?.close(); }
  // An externally approved secure broker must perform login. Never read browser cookies,
  // tokens, environment passwords, command-line secrets, or chat credentials here.
  async authenticate(username, {approved = false} = {}) {
    check(approved, 'Explicit authorization required');
    check(this.connected && this.challenge, 'No live challenge');
    check(this.broker && typeof this.broker.login === 'function', 'Secure authentication broker not configured; user secure handoff required');
    check(/^[A-Za-z0-9 _-]{1,18}$/.test(username), 'Invalid username');
    const epoch = this.epoch;
    const challenge = this.challenge;
    const abort = new AbortController();
    const disconnected = () => abort.abort();
    const challengeChanged = () => { if(this.challenge !== challenge) abort.abort(); };
    this.on('disconnected',disconnected); this.on('challenge',challengeChanged);
    let assertion;
    try {
      assertion = await this.broker.login({username, challenge, origin:'https://play.pokemonshowdown.com',signal:abort.signal,
        isCurrent:()=>this.connected && this.epoch === epoch && this.challenge === challenge});
    } finally { this.off('disconnected',disconnected); this.off('challenge',challengeChanged); }
    check(epoch === this.epoch && this.connected && this.challenge === challenge && !abort.signal.aborted, 'Connection changed during authentication');
    check(typeof assertion === 'string' && assertion.length > 10 && !/[\r\n|]/.test(assertion), 'Invalid broker assertion');
    this.expectedUser = userID(username);
    this.recordOutgoing('authenticate'); this.ws.send(`|/trn ${username},0,${assertion}`); assertion = null;
    this.audit('authentication-submitted');
  }
  receive(frame) {
    this.transport.incomingFrames=Math.min(Number.MAX_SAFE_INTEGER,this.transport.incomingFrames+1);this.transport.lastIncomingAt=this.now();
    let room = '';
    for (const line of frame.split('\n')) {
      if (line.startsWith('>')) { room = line.slice(1); check(roomID(room), 'Invalid room'); room=this.resolveRoom(room); continue; }
      if (!line.startsWith('|')) continue;
      const [, type, ...parts] = line.split('|'); const value = parts.join('|');
      if(type==='noinit' && parts[0]==='rename' && room){if(this.renameRoom(room,parts[1]))room=this.resolveRoom(room);continue;}
      const r = room ? this.state(room) : null;
      if(r)r.observedSequence=++this.observationSequence;
      if(this.challengeOpponent && this.connected && this.authenticated){
        if(!room && type==='pm')this.observeChallengeMessage(parts);
        if(room.startsWith('game-bestof3-') && type==='title'){
          r.challengeTitle={players:value.split(' vs. ').map(userID),epoch:this.epoch,sequence:this.observationSequence};
          this.emit('challenge-evidence',{room});
        }
        if(room.startsWith('battle-') && type==='player' && ['p1','p2'].includes(parts[0]) && parts[1]){
          const player=userID(parts[1]);r.challengePlayers ||= {};
          if(r.challengePlayers[parts[0]] && r.challengePlayers[parts[0]]!==player)r.challengePlayerConflict=true;
          r.challengePlayers[parts[0]]=player;
        }
      }
      if(r && type==='teampreview')r.previewObserved=true;
      if(r && gameplayLine(line)){r.startedObserved=true;r.startedObservedEpoch=this.epoch;r.pendingRejectedRequest=null;r.rejectedClockWindow=null;}
      if(r && type !== 'request') {
        reduceBattleLine(r.battle,line,{now:this.now,epoch:this.epoch,connected:this.connected});
        this.observeAction(r,type,parts);
      }
      if (type === 'challstr') { this.challenge = value; this.emit('challenge'); continue; }
      if (type === 'updateuser') {
        this.authenticated = parts[1] === '1' && !!this.expectedUser && userID(parts[0]) === this.expectedUser;
        if(room || !this.authenticated)this.incomingOffer=null;
        // Retain only this server preference, never arbitrary account settings.
        // Missing/malformed, room-scoped or wrong-identity updates invalidate it.
        this.ladderBotSetting=null;
        const settingsText=parts.slice(3).join('|');
        if(!room&&this.connected&&this.authenticated&&settingsText.length<=65536){
          try{const settings=JSON.parse(settingsText);if(settings&&typeof settings==='object'&&!Array.isArray(settings)&&Object.hasOwn(settings,'allowLadderBots')&&typeof settings.allowLadderBots==='boolean')
            this.ladderBotSetting={value:settings.allowLadderBots,epoch:this.epoch,account:this.expectedUser,observedAt:this.now()};
          }catch{}
        }
        this.emit('matchmaking-settings',this.matchmakingStatus());
        this.emit('identity', {named:parts[1] === '1', authenticated:this.authenticated}); continue;
      }
      if (type === 'formats') { this.formats = value; continue; }
      if (type === 'updatesearch') {
        if(room && this.challengeOpponent)continue;
        const state = JSON.parse(value);
        check(Array.isArray(state.searching) && (state.games === null || (state.games && typeof state.games === 'object' && !Array.isArray(state.games))), 'Invalid search state');
        // The official room rename notice is sent only to connections already
        // in that room. A parent made private while its public join is racing
        // may therefore be visible solely as a replacement in updatesearch.
        // Reconcile only one-to-one replacements of the exact already observed
        // format/type/numeric identity; unrelated rooms grant no authority.
        const previousIds=Object.keys(this.searchState?.games||{}),nextIds=Object.keys(state.games||{});
        for(const oldRoom of previousIds){
          const identity=battleRoomIdentity(oldRoom),current=this.resolveRoom(oldRoom);
          if(!identity||nextIds.includes(current)||previousIds.filter(id=>battleRoomIdentity(id)===identity).length!==1)continue;
          const candidates=nextIds.filter(id=>battleRoomIdentity(id)===identity);
          if(candidates.length===1&&candidates[0]!==current){
            const destination=this.rooms.get(candidates[0]);
            this.renameRoom(current,candidates[0],{resyncJoin:destination?.subscriptionEpoch!==this.epoch});
          }
        }
        if(state.games)state.games=Object.fromEntries(Object.entries(state.games).map(([id,title])=>[this.resolveRoom(id),title]));
        this.searchState = state;
        const active = state.searching.length > 0 || Object.keys(state.games || {}).length > 0;
        if(this.challengeOpponent)this.settleCompletedChallenge();
        else if (active) this.searchObservedActive = true;
        else if (this.searchPending && this.searchObservedActive) { this.searchPending = false; this.searchObservedActive = false; this.searchGeneration++; }
        this.emit('search-state',this.searchState); continue;
      }
      if (type === 'popup' || type === 'error' && !r) {
        this.emit('server-notice',{type,scope:r?'room':'global',...safeServerNotice(value,{authenticated:this.authenticated})});
        // These exact server responses reject battle creation. Other notices,
        // an old idle snapshot, or missing acknowledgment retain the reservation.
        const activeRequest=[...this.rooms.values()].some(state=>!state.ended&&(
          state.request&&state.epoch===this.epoch || state.readyPrompt?.epoch===this.epoch ||
          state.startedObserved&&state.startedObservedEpoch===this.epoch
        ));
        if(type==='popup' && !r && this.challengeOpponent && !activeRequest){
          if(this.acceptIncomingChallenge && value===this.challengeOpponent+' is not challenging you. Maybe they cancelled before you accepted?'){
            this.incomingOffer=null;
            this.rejectChallenge('incoming-offer-unavailable');
          }
          const rejected=/^The user '([^'|]+)' (was not found|is not accepting challenges right now)\.$/u.exec(value);
          if(rejected && userID(rejected[1])===this.challengeOpponent)this.rejectChallenge(rejected[2]==='was not found'?'opponent-offline':'opponent-blocks-challenges');
        }
        if(type==='popup' && !r && !this.challengeOpponent && this.authenticated && this.searchPending && this.searchState && !this.searchState.searching.length && !Object.keys(this.searchState.games||{}).length && !activeRequest && SEARCH_MAINTENANCE_REJECTIONS.has(value)){
          const generation=this.searchGeneration;
          this.searchPending=false;this.searchObservedActive=false;this.searchGeneration++;
          // The popup carries no server attempt ID; correlation is bounded to
          // this pending generation and the last explicitly observed idle state.
          this.emit('search-rejected',{reasonCode:'server-maintenance',generation,at:this.now(),contextBound:true});
        }
      }
      if (type === 'request' && r) {
        let request;
        try { request = value ? JSON.parse(value) : null; }
        catch(error) { for(const record of this.rooms.values())invalidateOwnPpObservation(record.battle,'Malformed private request'); throw error; }
        if (request && request.rqid !== undefined) check(Number.isSafeInteger(request.rqid), 'Invalid rqid');
        if (request && r.request && request.rqid < r.request.rqid) { invalidateOwnPpObservation(r.battle,'Replayed older private request'); this.audit('old-request-ignored',{room}); continue; }
        if (JSON.stringify(r.request) !== JSON.stringify(request)) { r.revision++; r.confirmedChoice = null; }
        const continuation=r.pendingRejectedRequest;
        r.pendingRejectedRequest=null;
        const carriesClock=continuation&&continuation.epoch===this.epoch&&continuation.room===r.id&&continuation.turn===r.battle.turn&&r.lastAction?.status==='rejected'&&r.lastAction.rqid===continuation.rejectedRqid&&correctedTrappedRequest(continuation.request,request,continuation.actions);
        r.rejectedClockWindow=carriesClock?{...continuation,request:undefined,actions:undefined,rqid:request.rqid}:null;
        r.request = request; r.epoch = this.epoch; r.receivedAt = this.now(); r.requestSequence=this.observationSequence;
        if(request?.teamPreview)r.previewObserved=true;
        else if(request && (Array.isArray(request.active) || Array.isArray(request.forceSwitch) || request.side?.pokemon?.some(p=>p.active))){r.startedObserved=true;r.startedObservedEpoch=this.epoch;}
        if(request && !request.wait)for(const parent of this.rooms.values())if(parent.children.includes(room))parent.readyPrompt=null;
        reduceBattleRequest(r.battle,request,{now:this.now,epoch:this.epoch,connected:this.connected});
        if(r.lastAction && request?.rqid !== r.lastAction.rqid)r.lastAction.boundary='next-request';
        this.emit('request', {room, revision:r.revision, request});
      }
      if (type === 'sentchoice' && r) {
        if(value){r.pendingRejectedRequest=null;r.rejectedClockWindow=null;}
        r.confirmedChoice = value || null;
        if(value && r.lastAction){r.lastAction.acceptedAt=this.now();if(!r.lastAction.evidence.length)r.lastAction.status='accepted';this.emit('action-status',{room,status:'accepted'});}
        this.emit('choice-status',{room,submitted:!!value});
      }
      if (type === 'showteam' && r) { r.sheets[parts[0]] = parts.slice(1).join('|'); this.emit('sheet',{room, side:parts[0], packed:r.sheets[parts[0]]}); }
      if (['inactive','inactiveoff'].includes(type) && r) {
        if(type==='inactiveoff'){r.pendingRejectedRequest=null;r.rejectedClockWindow=null;}
        r.timers.push({at:this.now(), type, text:value,epoch:this.epoch,sequence:this.observationSequence}); r.timers = r.timers.slice(-20);
        this.emit('timer',{room,type,text:value});
      }
      if (['win','tie'].includes(type) && r) { r.pendingRejectedRequest=null;r.rejectedClockWindow=null;r.ended = true; r.request = null; r.result = {type, winner:value}; if(r.lastAction){r.lastAction.boundary='battle-ended';r.lastAction.endedAt=this.now();}this.emit('result',{room,...r.result}); }
      if (type === 'error' && r) {
        r.pendingRejectedRequest=value===TRAPPED_CHOICE_ERROR?rejectedClockWindow(this,r):null;
        if(!r.pendingRejectedRequest)r.rejectedClockWindow=null;
        invalidateOwnPpObservation(r.battle,'Server protocol error');
        r.lastError = value;
        if (/^\[(Invalid|Unavailable) choice\]/.test(value)) {
          r.revision++;
          if(r.lastAction){r.lastAction.status='rejected';this.emit('action-status',{room,status:'rejected'});}
          if (/too late|rqid|outdated|stale/i.test(value)) r.epoch = -1;
        }
        this.emit('server-error',{room,text:value,revision:r.revision});
      }
      if (r && ['player','teamsize','gametype','gen','tier','rule','poke','teampreview','start','turn','upkeep','switch','drag','replace','detailschange','move','cant','faint','swap','win','tie'].includes(type) || r && type.startsWith('-')) {
        r.battleLog.push(line); r.battleLog = r.battleLog.slice(-2000);
        this.emit('battle-event',{room,type,data:parts});
      }
      // Parse only official server/system HTML, never opponent chat as commands.
      const trustedHTML = ['html','uhtml','uhtmlchange','controlshtml','fieldhtml'].includes(type) || (type === 'c' && parts[0] === '~');
      // Current-connection room init or official room content proves the
      // destination is already subscribed when a search update beats rename.
      if(r && (type==='init' || trustedHTML))r.subscriptionEpoch=this.epoch;
      if (trustedHTML && r) {
        for (const match of value.matchAll(/href="\/(battle-[a-z0-9-]+)"/g)) {const child=this.resolveRoom(match[1]);if(!r.children.includes(child))r.children.push(child);}
        if(this.challengeOpponent && room.startsWith('game-bestof3-') && ['uhtml','uhtmlchange'].includes(type) && /^game[1-3]$/u.test(parts[0])){
          const link=/^<a href="\/(battle-gen9championsvgc2026regmcbo3-\d+(?:-[a-z0-9]+pw)?)">[^<>]*<\/a>$/u.exec(parts[1]);
          if(link){r.challengeLinks||=[];if(!r.challengeLinks.includes(link[1]))r.challengeLinks.push(link[1]);this.emit('challenge-evidence',{room});}
        }
        const ready = value.match(/value="\/msgroom ([a-z0-9-]+),\/confirmready"/);
        if (!ready && type === 'c' && parts[0] === '~' && parts.slice(1).join('|').startsWith('/uhtml controls,')) {
          if (r.readyParent) this.state(r.readyParent).readyPrompt = null;
          r.readyPrompt = null;
        }
        if (ready) {
          r.readyParent = this.resolveRoom(ready[1]); const s = this.state(r.readyParent);
          const content=digest(readyContent(value));
          if(!s.readyPrompt || s.readyPrompt.content!==content){s.readyRevision++;s.readyPrompt={epoch:this.epoch,at:this.now(),sequence:this.observationSequence,content,token:digest(`${s.readyRevision}:${content}`)};}
          this.emit('ready',{room:s.id});
        }
      }
      if (type === 'popup') {
        // A late response belongs to its exact requested child, never whichever
        // child happens to be waiting now. Opponent chat is not a popup event.
        for(const match of value.matchAll(/https:\/\/replay\.pokemonshowdown\.com\/([a-z0-9-]+)(?=$|[\s"'<>])/g)) {
          for(const pending of this.replayRequests.values()) {
            if(pending.verified || pending.url)continue;
            const expected=replayID(pending.room),accessId=match[1];
            if(accessId!==expected && !new RegExp(`^${expected}-[a-z0-9]+pw$`).test(accessId))continue;
            if(/-[a-z0-9]+pw$/.test(pending.room) && accessId===expected)continue;
            pending.url=match[0];pending.status='url-observed';
            this.emit('replay-url',{room:pending.room,url:pending.url,verified:false});
          }
        }
      }
      if(type==='queryresponse' && parts[0]==='savereplay' && this.pendingReplay) {
        // The pinned server uploads itself and returns a popup. Never POST an
        // unexpected legacy payload or guess a replay URL from it.
        this.pendingReplay.error='Replay server uses an unsupported legacy save response; local evidence must be retained';
        this.emit('replay-failed',{room:this.pendingReplay.room});
      }
      // Uncapped, ordered structural feed for the owned simulation-state
      // tracker. This is local data, never terminal text or an agent command.
      // Emit after reduction so the matching private request is authoritative.
      if(r && /^battle-gen9championsvgc2026regmc(?:bo3)?-\d+(?:-[a-z0-9]+pw)?$/u.test(r.id))
        this.emit('simulation-line',{room:r.id,type,line,epoch:this.epoch,connected:this.connected,observedAt:type==='request'?r.receivedAt:this.now(),
          ...(type==='request'?{request:r.request}:{})});
    }
  }
  observeAction(r,type,parts) {
    const action=r.lastAction;
    if(!action || action.boundary || !['move','cant','switch'].includes(type) || !action.side)return;
    const attribution=type==='cant'?cantActionAttribution(parts):null;
    const match=String(attribution?attribution.actor:parts[0]).match(/^(p[1-4])([ab]):/);
    if(!match || match[1]!==action.side)return;
    const index=match[2]==='a'?0:1, selected=action.actions[index];
    if(!selected || !(selected.type==='move' && ['move','cant'].includes(type) || selected.type==='switch' && type==='switch'))return;
    // Called/forced actions can occur before the submitted choice (Dancer/Instruct).
    // A [still] move announcement may precede a denial; it alone is no execution proof.
    if(type==='move' && (!action.expectedMoves[index] || digestMove(parts[1])!==action.expectedMoves[index] || !ordinaryMoveExecution(parts)))return;
    if(attribution?.kind==='blocked-user'&&(!action.expectedMoves[index]||digestMove(attribution.move)!==action.expectedMoves[index]))return;
    if(action.evidence.some(entry=>entry.slot===index+1))return;
    const evidence={type,slot:index+1,at:this.now(),executed:type!=='cant',...(type==='move'?{move:parts[1]}:{}),...(type==='cant'?{reason:parts[1]}:{})};
    action.evidence.push(evidence);action.status=type==='cant' && !action.evidence.some(entry=>entry.executed)?'resolution-observed':'execution-observed';
    this.emit('action-status',{room:r.id,status:action.status,evidence});
  }
  // Per-connection observations only. Outgoing timestamps/actions describe write
  // attempts before I/O, including throws; they never establish server delivery.
  transportStatus() { return {...this.transport}; }
  recordOutgoing(action) {
    this.transport.outgoingAttempts=Math.min(Number.MAX_SAFE_INTEGER,this.transport.outgoingAttempts+1);this.transport.lastOutgoingAt=this.now();
    this.transport.lastOutgoingAction=OUTGOING_ACTIONS.has(action)?action:'other';
  }
  // One-shot, bounded operator grants. These enforce scope; they do not replace user approval.
  matchmakingStatus(){
    const seen=this.ladderBotSetting,valid=this.connected&&this.authenticated&&!this.localCloseRequested&&seen?.epoch===this.epoch&&seen.account===this.expectedUser;
    const serverAllowLadderBots=valid?seen.value:null;
    return {confirmed:serverAllowLadderBots===false,serverAllowLadderBots,observedAt:valid?seen.observedAt:null,epoch:valid?seen.epoch:null,account:valid?seen.account:null,
      requestStatus:serverAllowLadderBots===false?'confirmed':this.blockBotsAttempt?.epoch===this.epoch?this.blockBotsAttempt.status:'not-requested',
      limitation:'This observes the server ladder-bot preference, not whether an account is automated. Server-designated bot and opt-in matchmaking rules still apply; no human-only guarantee is inferred.'};
  }
  addChallengeOpponentFriend() {
    const opponent = this.challengeOpponent;
    check(typeof opponent === 'string' && /^[a-z0-9]{1,18}$/.test(opponent) && this.expectedUser && this.expectedUser !== opponent, 'Distinct bound challenge opponent required for a friend request');
    this.send('friend-request', '', `/friend add ${opponent}`, `friend-request:${this.expectedUser}:${opponent}`);
    return {opponent, status:'sent-not-acknowledged'};
  }
  blockLadderBots(){
    check(this.connected&&this.authenticated&&typeof this.expectedUser==='string'&&this.expectedUser,'Authenticated account identity required for bot exclusion');
    if(this.matchmakingStatus().confirmed)return {...this.matchmakingStatus(),sent:false};
    check(!this.blockBotsAttempt||this.blockBotsAttempt.epoch!==this.epoch,'Bot-exclusion command already sent or uncertain; inspect server settings without retrying');
    // Reserve before I/O. A timeout, refusal or ambiguous write grants no retry.
    this.blockBotsAttempt={epoch:this.epoch,account:this.expectedUser,status:'reserved'};
    try{this.send('set-matchmaking-policy','','/blockbots',`blockbots:${this.epoch}:${this.expectedUser}`);this.blockBotsAttempt.status='sent-not-acknowledged';}
    catch(error){this.blockBotsAttempt.status='uncertain';throw error;}
    return {...this.matchmakingStatus(),sent:true};
  }
  authorize(action, {room = '', ttlMs = 30000, confirmed = false} = {}) {
    check(confirmed, 'Operator confirmation required'); check(ttlMs > 0 && ttlMs <= 120000, 'Invalid grant lifetime');
    this.grants.set(`${action}:${room}`, {epoch:this.epoch, expires:this.now()+ttlMs});
  }
  send(action, room, command, key) {
    check(this.connected && this.authenticated, 'Authenticated connection required');
    check(!room || room===this.resolveRoom(room), 'Room was renamed; inspect fresh state');
    if(this.challengeOpponent && ['ready','forfeit','choose','set-timer'].includes(action)){
      const attempt=this.currentChallenge();
      const parent=Object.keys(this.searchState?.games||{}).find(id=>battleRoomIdentity(id)===attempt?.parentId);
      check(parent && this.challengeParentMatches(parent) && (['ready','forfeit'].includes(action)?room===parent:this.challengeChildMatches(room,parent)),
        'Current server room and participants must match the bound challenge before battle actions');
    }
    if(['choose','ready'].includes(action))check(!this.pendingForfeit(room), 'BO3 forfeit was sent or is uncertain; await the official parent result');
    check(!room || roomID(room), 'Invalid room'); check(!/[\r\n]/.test(command), 'Invalid command');
    const grantKey = `${action}:${room}`, grant = this.grants.get(grantKey);
    check(grant && grant.epoch === this.epoch && grant.expires > this.now(), 'Fresh scoped operator confirmation required');
    check(!this.sent.has(key), 'Duplicate or uncertain action blocked');
    this.grants.delete(grantKey); this.sent.add(key); // Mark before I/O: ambiguous failures must not retry.
    if(action==='forfeit')this.state(room).forfeitPending={sentAt:this.now(),status:'sent-not-acknowledged'};
    this.recordOutgoing(action); this.ws.send(`${room}|${command}`); this.audit('sent',{action,room,key:digest(key)});
  }
  pendingForfeit(room) {
    room=this.resolveRoom(room);
    return [...this.rooms.values()].some(parent=>parent.forfeitPending && (parent.id===room || parent.children.includes(room)));
  }
  forfeitSet(room) {
    check(battleRoomIdentity(room)?.startsWith('game-bestof3-') && room===this.resolveRoom(room), 'Current BO3 parent room required');
    check(!this.state(room).ended && Object.hasOwn(this.searchState?.games || {},room), 'BO3 parent is not live in the current server search state');
    try{this.send('forfeit',room,'/forfeit',`forfeit:${room}`);}
    finally{if(this.state(room).forfeitPending)this.emit('forfeit-status',{room,status:'sent-not-acknowledged'});}
    return {room,status:'sent-not-acknowledged'};
  }
  timerStatus(room) {
    const r=this.rooms.get(this.resolveRoom(room));
    const observation=r?.timers.findLast(entry=>entry.epoch===this.epoch);
    const request=r?.timerRequest?.epoch===this.epoch?r.timerRequest:null;
    return {request:request?{enabled:request.enabled,requestedAt:request.requestedAt,status:request.status}:null,
      serverObservation:observation?{at:observation.at,type:observation.type,text:observation.text,afterRequest:!!request&&observation.sequence>request.observationSequence}:null};
  }
  setTimer(room,{enabled=true}={}) {
    check(enabled===true,'Only enabling the battle timer is supported');
    check(battleRoomIdentity(room)?.startsWith('battle-'),'M-C child battle required');
    check(room===this.resolveRoom(room),'Room was renamed; inspect fresh state');
    const r=this.rooms.get(room);
    check(r?.epoch===this.epoch && r.request && !r.ended,'No current live child battle request');
    check(!this.pendingForfeit(room),'BO3 forfeit was sent or is uncertain; await the official parent result');
    const key=`timer:${room}:${this.epoch}:on`,previous=r.timerRequest;
    check(!this.sent.has(key),'Duplicate or uncertain timer request blocked');
    r.timerRequest={enabled:true,epoch:this.epoch,requestedAt:this.now(),observationSequence:this.observationSequence,status:'sent-not-acknowledged'};
    try {this.send('set-timer',room,'/timer on',key);}
    catch(error) {
      if(this.sent.has(key))r.timerRequest.status='send-uncertain';else r.timerRequest=previous;
      throw error;
    }
    return {room,enabled:true,status:'sent-not-acknowledged',serverObservation:this.timerStatus(room).serverObservation};
  }
  uploadTeam(packed) {
    check(typeof packed === 'string' && packed.length > 10 && !/[\r\n]/.test(packed), 'Invalid packed team');
    const hash = digest(packed); check(hash === this.expectedTeamHash, 'Team differs from approved fixed team'); this.send('upload-team','',`/utm ${packed}`,`team:${this.epoch}:${hash}`); this.teamHash = hash;
    return {sha256:hash, acknowledged:false};
  }
  search() {
    check(!this.challengeOpponent,'This session is bound to a named challenge');
    check(this.teamHash, 'Upload approved team first');
    check(!this.searchPending && (!this.searchState || (!this.searchState.searching.length && !Object.keys(this.searchState.games || {}).length)), 'Search or set still active or unacknowledged');
    check(this.formats.split('|').some(entry => userID(entry.split(',')[0]) === FORMAT), 'Live server has not advertised requested format');
    this.send('search','',`/search ${FORMAT}`,`search:${this.epoch}:${this.teamHash}:${this.searchGeneration}`);
    this.searchPending = true; this.searchObservedActive = false;
  }
  joinRoom(room) {
    check(this.connected && roomID(room), 'Connected socket and valid room required');
    check(room===this.resolveRoom(room), 'Room was renamed; inspect fresh state');
    const key = `join:${this.epoch}:${room}`; check(!this.sent.has(key), 'Room already joined this connection');
    this.sent.add(key); this.recordOutgoing('join-room'); this.ws.send(`|/join ${room}`); this.audit('joined',{room});
  }
  cancelSearch() {
    check(!this.challengeOpponent,'This session is bound to a named challenge');
    this.send('cancel-search','', `/cancelsearch ${FORMAT}`, `cancel:${this.epoch}:${this.teamHash}:${this.searchGeneration}`);
  }
  startChallenge(opponent) {
    check(this.connected && this.authenticated && this.expectedUser && opponent===this.challengeOpponent && opponent && opponent!==this.expectedUser,'Named challenge identity differs from this session');
    check(this.teamHash===this.expectedTeamHash && this.formats.split('|').some(entry=>userID(entry.split(',')[0])===FORMAT),'Approved team and server-advertised challenge format required');
    check(!this.searchPending && this.searchState && !this.searchState.searching.length && !Object.keys(this.searchState.games||{}).length,'Named challenge requires confirmed idle');
    if(this.acceptIncomingChallenge)check(this.currentIncomingChallenge(),'No current incoming M-C BO3 offer from the bound opponent');
    const key=`challenge:${this.epoch}:${this.teamHash}:${this.searchGeneration}:${opponent}`;
    const attempt={account:this.expectedUser,opponent,epoch:this.epoch,generation:this.searchGeneration,status:'reserved',startSequence:this.observationSequence,
      previousRooms:new Set([...this.rooms.keys()].map(battleRoomIdentity)),parentId:null,cancelReserved:false};
    this.challengeAttempt=attempt;this.searchPending=true;
    if(this.acceptIncomingChallenge)this.incomingOffer=null;
    try {
      if(this.acceptIncomingChallenge)this.send('accept-challenge','',`/accept ${opponent}`,key);
      else this.send('challenge-opponent','',`/challenge ${opponent}, ${FORMAT}`,key);
      if(attempt.status==='reserved')attempt.status=this.acceptIncomingChallenge?'accept-sent-not-acknowledged':'sent-not-acknowledged';
    } catch(error) {
      if(this.sent.has(key)){if(attempt.status==='reserved')attempt.status='send-uncertain';}
      else {this.challengeAttempt=null;this.searchPending=false;}
      throw error;
    }
  }
  currentChallenge() {
    const attempt=this.challengeAttempt;
    return this.connected && this.authenticated && attempt?.epoch===this.epoch && attempt.account===this.expectedUser ? attempt : null;
  }
  challengeParentMatches(room) {
    const attempt=this.currentChallenge(), id=battleRoomIdentity(room), state=this.rooms.get(this.resolveRoom(room)), title=state?.challengeTitle;
    return !!(attempt && id?.startsWith('game-bestof3-') && !attempt.previousRooms.has(id) && (!attempt.parentId || attempt.parentId===id) &&
      title?.epoch===attempt.epoch && title.sequence>attempt.startSequence && title.players.length===2 && title.players.includes(attempt.account) && title.players.includes(attempt.opponent));
  }
  challengeChildMatches(room,parent) {
    const attempt=this.currentChallenge(),record=this.rooms.get(this.resolveRoom(room)),parentRecord=this.rooms.get(this.resolveRoom(parent));
    const side=record?.request?.side, players=record?.challengePlayers;
    return !!(attempt && attempt.parentId===battleRoomIdentity(parent) && this.challengeParentMatches(parent) &&
      parentRecord?.challengeLinks?.some(id=>this.resolveRoom(id)===this.resolveRoom(room)) && !record?.challengePlayerConflict &&
      record?.epoch===this.epoch && ['p1','p2'].includes(side?.id) && userID(String(side.name||''))===attempt.account &&
      players?.[side.id]===attempt.account && players[side.id==='p1'?'p2':'p1']===attempt.opponent);
  }
  bindChallengeParent(room) {
    const attempt=this.currentChallenge();
    check(this.searchPending && Object.hasOwn(this.searchState?.games||{},room) && this.challengeParentMatches(room),'BO3 parent does not match the named challenge');
    attempt.parentId=battleRoomIdentity(room);attempt.status='matched';
  }
  settleCompletedChallenge() {
    const attempt=this.currentChallenge();
    if(!attempt?.parentId || attempt.status!=='matched' || !this.searchState || this.searchState.searching.length || Object.keys(this.searchState.games||{}).length)return;
    if(![...this.rooms.values()].some(room=>battleRoomIdentity(room.id)===attempt.parentId && room.ended))return;
    attempt.status='complete';this.searchPending=false;this.searchGeneration++;
  }
  rejectChallenge(reasonCode) {
    const attempt=this.currentChallenge();
    if(!attempt || !this.searchPending || attempt.parentId || !this.searchState || Object.keys(this.searchState.games||{}).length || this.searchState.searching.length)return;
    attempt.status=reasonCode;this.searchPending=false;this.searchGeneration++;
    this.emit('search-rejected',{reasonCode,generation:attempt.generation,at:this.now(),contextBound:true});
  }
  currentIncomingChallenge() {
    const offer=this.incomingOffer;
    return this.acceptIncomingChallenge && this.connected && this.authenticated && !this.localCloseRequested &&
      offer && offer.epoch===this.epoch && offer.account===this.expectedUser && offer.opponent===this.challengeOpponent ? offer : null;
  }
  observeIncomingChallenge(parts) {
    const [sender,recipient,message]=parts;
    if(parts.length<3 || !(message==='/challenge' || message.startsWith('/challenge ')))return;
    const from=userID(sender),to=userID(recipient);
    const incoming=from===this.challengeOpponent && to===this.expectedUser;
    if(!incoming && !(from===this.expectedUser && to===this.challengeOpponent))return;
    // A plain native battle offer has a format, team format and three empty UI
    // fields. Custom invitations and changed formats replace the old evidence.
    const valid=incoming && !this.searchPending && !this.localCloseRequested && message==='/challenge '+FORMAT &&
      parts[3]===FORMAT && parts.length===7 && parts.slice(4).every(value=>value==='');
    this.incomingOffer=valid?Object.freeze({opponent:from,account:to,format:FORMAT,epoch:this.epoch,observedAt:this.now()}):null;
    this.emit('challenge-evidence',{});
  }
  observeChallengeMessage(parts) {
    if(this.acceptIncomingChallenge)this.observeIncomingChallenge(parts);
    const attempt=this.currentChallenge();
    if(!attempt || !this.searchPending || attempt.parentId || parts.length<3)return;
    const [sender,recipient,message]=parts,from=userID(sender),to=userID(recipient);
    const outgoing=from===attempt.account && to===attempt.opponent;
    if(!outgoing && !(from===attempt.opponent && to===attempt.account))return;
    if(!this.acceptIncomingChallenge && outgoing && message==='/challenge '+FORMAT && parts[3]===FORMAT){
      attempt.status='invite-observed';attempt.inviteObserved=true;
    } else if(parts.length===3 && message==='/challenge'){
      if(attempt.removalReason && attempt.inviteObserved)this.rejectChallenge(attempt.removalReason);
      else attempt.status='invite-cleared-awaiting-match';
    } else if(attempt.inviteObserved && parts.length===3){
      const declined=/^\/nonotify (.+) rejected the challenge\.$/u.exec(message);
      const cancelled=/^\/log (.+) cancelled the challenge\.$/u.exec(message);
      if(!outgoing && declined && userID(declined[1])===attempt.opponent)attempt.removalReason='opponent-declined';
      else if(outgoing && attempt.cancelReserved && cancelled && userID(cancelled[1])===attempt.account)attempt.removalReason='challenge-cancelled';
      else return;
    } else return;
    this.emit('challenge-evidence',{});
  }
  cancelChallenge() {
    check(!this.acceptIncomingChallenge,'An incoming challenge acceptance cannot be cancelled or replayed');
    const attempt=this.currentChallenge();
    check(attempt && this.searchPending && !attempt.parentId && !attempt.cancelReserved,'No uncancelled pending named challenge');
    attempt.cancelReserved=true;
    this.send('cancel-challenge','',`/cancelchallenge ${attempt.opponent}`,`cancel-challenge:${attempt.epoch}:${attempt.generation}:${attempt.opponent}`);
  }
  validateChoice(room, {rqid, revision, actions, deadlineAt}) {
    check(roomID(room), 'Invalid room ID');
    check(room === this.resolveRoom(room), 'Room was renamed; inspect fresh state');
    const r = this.rooms.get(room), q = r?.request;
    check(r?.epoch === this.epoch && q && !q.wait && !r.ended && !r.confirmedChoice, 'No fresh actionable request');
    check(Number.isSafeInteger(rqid) && rqid === q.rqid && revision === r.revision, 'Stale rqid or request revision');
    check(Number.isFinite(deadlineAt) && deadlineAt > this.now(), 'Decision deadline expired or missing');
    return {room, rqid, revision, ...compileChoice(q, actions)};
  }
  choose(room, {rqid, revision, actions, deadlineAt}) {
    const compiled = this.validateChoice(room, {rqid, revision, actions, deadlineAt});
    const r = this.state(room), q = r.request;
    this.send('choose',room,`/choose ${compiled.choice}|${rqid}`,`choose:${room}:${rqid}:${revision}`);
    r.lastAction={rqid,revision,side:q.side?.id || null,actions:structuredClone(compiled.actions),expectedMoves:compiled.actions.map((action,index)=>action.type==='move'?digestMove(q.active?.[index]?.moves?.[action.slot-1]?.move || q.active?.[index]?.moves?.[action.slot-1]?.id):null),sentAt:this.now(),acceptedAt:null,status:'sent',evidence:[],boundary:null};
    this.emit('action-status',{room,status:'sent'});
    return {room,rqid,revision,choice:compiled.choice,status:'sent-not-acknowledged'};
  }
  confirmReady(room) {
    const r = this.state(room); check(r.readyPrompt?.epoch === this.epoch, 'No fresh server readiness prompt');
    this.send('ready',room,'/confirmready',`ready:${room}:${r.readyPrompt.token}`);
  }
  saveReplay(room) {
    check(battleRoomIdentity(room)?.startsWith('battle-'), 'M-C child battle required');
    check(room===this.resolveRoom(room),'Room was renamed; inspect fresh state');
    check(this.state(room).ended, 'Battle not finished'); check(!this.pendingReplay, 'Replay request already pending');
    check(!this.replayRequests.has(room),'Replay was already requested; inspect or verify its existing response');
    const pending={room,status:'sent-not-acknowledged'};
    this.pendingReplay=pending;this.replayRequests.set(room,pending);
    try {this.send('save-replay',room,'/savereplay',`replay:${room}`);}
    catch(error){if(!this.sent.has(`replay:${room}`))this.replayRequests.delete(room);else pending.status='send-uncertain';this.pendingReplay=null;throw error;}
    return pending;
  }
  async waitReplayURL(room,{timeoutMs=5000,signal}={}) {
    const pending=this.replayRequests.get(this.resolveRoom(room));check(pending,'Replay was not requested');
    check(Number.isInteger(timeoutMs) && timeoutMs>0 && timeoutMs<=25000,'Invalid replay wait budget');
    if(pending.url)return pending.url;
    await new Promise((resolve,reject)=>{
      let timer;
      const cleanup=()=>{clearTimeout(timer);this.off('replay-url',observed);this.off('replay-failed',failed);this.off('disconnected',lost);signal?.removeEventListener('abort',lost);};
      const done=error=>{cleanup();error?reject(new Error(error)):resolve();};
      const observed=event=>{if(this.resolveRoom(event.room)===pending.room)done();};
      const failed=event=>{if(this.resolveRoom(event.room)===pending.room)done(pending.error || 'Replay save failed');};
      const lost=()=>done('Replay operation interrupted; local evidence must be retained');
      this.on('replay-url',observed);this.on('replay-failed',failed);this.on('disconnected',lost);signal?.addEventListener('abort',lost,{once:true});
      timer=setTimeout(()=>done('Replay URL was not confirmed in time; local evidence must be retained'),timeoutMs);
      if(pending.error)done(pending.error);else if(pending.url)done();else if(signal?.aborted || !this.connected)lost();
    });
    return pending.url;
  }
  releaseReplayWait(room) {if(this.pendingReplay?.room===this.resolveRoom(room))this.pendingReplay=null;}
  async verifyReplay({room=this.pendingReplay?.room,fetchImpl=globalThis.fetch,timeoutMs=15000,signal,username}={}) {
    const pending=this.replayRequests.get(this.resolveRoom(room));check(pending?.url,'No server-confirmed replay URL');
    if(pending.verified)return {...pending};
    check(Number.isInteger(timeoutMs) && timeoutMs>0 && timeoutMs<=25000,'Invalid replay verification budget');
    const budget=AbortSignal.any([AbortSignal.timeout(timeoutMs),...(signal?[signal]:[])]),endpoint=`${pending.url}.json`;
    let data;
    try {
      const response=await abortable(fetchImpl(endpoint,{method:'GET',credentials:'omit',redirect:'error',signal:budget,headers:{Accept:'application/json'}}),budget);
      check(response?.ok && !response.redirected,'Replay URL is not accessible');
      check(!response.url || response.url===endpoint,'Replay URL redirected unexpectedly');
      data=await replayJSON(response,budget);
    } catch(error) {
      // Native transport failures may contain a private replay capability.
      throw new Error(/Replay URL is not accessible|Replay response is too large/.test(error.message)?error.message:'Replay could not be fetched within its bounded verification budget');
    }
    const state=this.state(pending.room),expected=replayID(pending.room),accessId=new URL(pending.url).pathname.slice(1);
    check(data && [expected,accessId].includes(data.id) && typeof data.log==='string','Replay identity or finished log not verified');
    const lines=data.log.split(/\r?\n/),results=lines.filter(line=>/^\|(?:win\|[^|\r\n]+|tie\|?)$/.test(line));
    check(results.length===1,'Replay identity or finished log not verified');
    const result=results[0].split('|');
    check(result[1]===state.result?.type && (result[1]==='tie' || userID(result[2])===userID(state.result.winner)),'Replay result differs from the official observed result');
    const formats=[data.format,data.formatid,...lines.filter(line=>line.startsWith('|tier|')).map(line=>line.slice(6))].filter(format=>typeof format==='string' && format.trim());
    for(const format of formats)check(isMcFormat(format),'Replay format does not match M-C');
    if(username) {
      const localPlayers=replayParticipants(state.battleLog), replayPlayers=replayParticipants(lines);
      check(localPlayers.p1===replayPlayers.p1 && localPlayers.p2===replayPlayers.p2,'Replay players differ from the observed battle');
      check(Object.values(replayPlayers).includes(userID(username)),'Replay does not identify the authorized player');
      check(result[1]==='tie' || Object.values(replayPlayers).includes(userID(result[2])),'Replay winner is not an observed player');
      if(!lines.includes('|start') && !lines.includes('|start|')){
        // A server-confirmed concession can finish during team preview. Its
        // missing start is valid only with exact local preview/player evidence;
        // this cannot excuse a truncated battle that actually began.
        const local=state.battleLog;
        check(state.ended && state.previewObserved && !state.startedObserved && !local.some(gameplayLine) && lines.some(line=>/^\|teampreview(?:\||$)/.test(line)) && !lines.some(gameplayLine),'Replay is missing its battle start');
        check(formats.length>0,'Replay preview concession lacks exact format evidence');
      }
      const maxTurn=history=>Math.max(0,...history.filter(line=>/^\|turn\|\d+$/.test(line)).map(line=>Number(line.slice(6))));
      check(maxTurn(lines)>=maxTurn(state.battleLog),'Replay is shorter than the observed completed battle');
    }
    pending.verified=true;pending.verifiedAt=new Date(this.now()).toISOString();pending.status='verified';
    const verified={...pending};if(!this.replays.some(replay=>replay.room===pending.room))this.replays.push(verified);
    this.releaseReplayWait(pending.room);this.emit('replay-verified',{room:verified.room,roomId:verified.room,url:verified.url,verified:true,verifiedAt:verified.verifiedAt});return verified;
  }
  battleSnapshot(room) {return battleStateSnapshot(this.state(room).battle,{now:this.now});}
  snapshot() { return {connected:this.connected,authenticated:this.authenticated,epoch:this.epoch,transport:this.transportStatus(),search:this.searchState || null,replays:this.replays,rooms:[...this.rooms.values()].map(({battle,...room})=>({...room,battle:battleStateSnapshot(battle,{now:this.now})}))}; }
}
