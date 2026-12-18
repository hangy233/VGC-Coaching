import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {join,relative,resolve,sep} from 'node:path';
import {connectOfflineNumericClient} from '../observability/numeric-client.mjs';
import {boardDigest,digest,requestDigest} from '../planning/identity.mjs';
import {hasCodexCliGenerationReceipt} from './codex-cli-provider.mjs';
import {createCodexSessionContext} from './codex-session-context.mjs';
import {prepareCodexDecisionContext} from './codex-wire.mjs';
import {restoreContextPayload} from './context-compaction.mjs';
import {verifyIsolatedPolicySource} from './decision-context.mjs';
import {verifyMatchupGuidance} from './matchup-guidance.mjs';
import {modelToolDefinitions,runModelToolCycle,verifyModelToolContextPolicy} from './model-tool-cycle.mjs';
import {createOfflineModelToolOperator} from './model-tool-qualification.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const HASH=/^[a-f0-9]{64}$/u;
const need=(condition,message)=>{if(!condition)throw Object.assign(new Error(message),{code:'FIRST_PREVIEW_TIMING_SOURCE'});};

async function readPrivate(workspace,file,maxBytes){
  const root=await realpath(workspace),path=resolve(root,file),parts=relative(root,path).split(sep);
  need(parts.length>1&&parts[0]==='cache','Archived timing inputs must be in workspace/cache.');
  let current=root;
  for(const part of parts){current=join(current,part);need(!(await lstat(current)).isSymbolicLink(),'Archived timing inputs cannot traverse links.');}
  const stat=await lstat(path);
  need(stat.isFile()&&stat.size<=maxBytes,'Archived timing input exceeds its file bound.');
  return readFile(path);
}

export async function loadFirstPreviewTiming({workspace,file}){
  const descriptor=JSON.parse(await readPrivate(workspace,file,16384));
  const {parentId,traceSha256,requestDigest:originalRequestDigest,archivedSessionId}=descriptor;
  need(/^game-bestof3-gen9championsvgc2026regmcbo3-\d+$/u.test(parentId)&&HASH.test(traceSha256)&&HASH.test(originalRequestDigest)&&
    typeof archivedSessionId==='string'&&archivedSessionId.length>0&&archivedSessionId.length<=512,'Expected a pinned BO3 trace, request digest and historical session ID.');
  const raw=await readPrivate(workspace,join('cache','bo3-runs',parentId,'isolated-model-trace.json'),64*1024*1024);
  need(hash(raw)===traceSha256,'The native trace does not match its pinned hash.');
  return prepareFirstPreviewTiming(JSON.parse(raw),descriptor);
}

export function prepareFirstPreviewTiming(trace,{parentId,traceSha256,requestDigest:originalRequestDigest,archivedSessionId}){
  need(trace?.kind==='isolated-model-trace'&&trace.schemaVersion===1&&trace.parentId===parentId&&HASH.test(trace.teamId)&&Array.isArray(trace.entries),'Expected the complete native BO3 model trace.');
  const paired=trace.entries.filter(e=>e.binding?.requestDigest===originalRequestDigest);
  const failures=paired.filter(e=>e.phase==='decision-failed'),sources=paired.filter(e=>e.phase==='controller-failure');
  need(failures.length===1&&sources.length===1,'Expected one failed model call and its complete diagnostic source.');
  const entry=failures[0],diagnostic=sources[0],src=diagnostic.diagnostic?.source,t=entry.telemetry;
  const {teamId}=trace,{room,rqid}=entry.binding;
  need(src?.kind==='controller-preparation-source-v1'&&src.engineeringOnly===true&&entry.runId===diagnostic.runId&&
    [entry,diagnostic].every(e=>e.binding.teamId===teamId&&e.binding.parentId===parentId&&e.binding.room===room&&e.binding.rqid===rqid)&&
    src.state?.teamId===teamId&&src.state.actions?.length===1&&src.state.boards?.length===1,'Archived source does not match the failed request.');
  const state=structuredClone(src.state),action=state.actions[0],board=state.boards[0],context=structuredClone(entry.context);
  need(action.kind==='preview'&&action.room===room&&action.parentId===parentId&&action.rqid===rqid&&board.room===room&&board.parentId===parentId&&board.turn===0&&
    board.request?.rqid===rqid&&action.legalActions?.teamPreview===true&&!action.token,'Expected a complete sanitized native team preview.');
  need(t?.telemetrySource==='codex-cli-session'&&t.sessionTurnIndex===1&&t.sessionReused===false&&t.modelToolsEnabled===true&&HASH.test(t.modelToolManifestSha256)&&
    t.sessionTurnCompleted===false&&!t.finalReceivedAt&&Number.isSafeInteger(t.dispatchAt)&&t.startedAt<=t.dispatchAt&&t.dispatchAt<t.deadlineAt,
    'The archived preview must have reached a fresh selected-provider turn.');
  verifyModelToolContextPolicy(context);
  const payload=restoreContextPayload(JSON.parse(context.input)),clock=payload.decisionClock;
  verifyMatchupGuidance(payload.matchupSkill,verifyIsolatedPolicySource());
  need(payload.kind==='preview'&&payload.ownTeam?.length===6&&payload.opponentSheet?.length===6&&
    action.legalActions.pokemon?.length===6&&payload.legalOptions?.orderLength===action.legalActions.maxChosenTeamSize&&
    payload.legalOptions.party?.every((p,i)=>p.partyIndex===i+1&&p.name===action.legalActions.pokemon[i]?.details.split(',')[0]&&p.condition===action.legalActions.pokemon[i].condition)&&
    payload.legalOptions.party.length===6,'The archived team sheets and native legal menu must be complete.');
  need(clock?.scope==='original-admitted-decision-window'&&Number.isSafeInteger(clock.admittedAt)&&Number.isSafeInteger(t.startedAt)&&
    Number.isSafeInteger(t.deadlineAt)&&clock.admittedAt<=t.startedAt&&clock.modelDeadlineAt===t.deadlineAt&&
    Number.isSafeInteger(clock.commitReserveMs)&&clock.commitReserveMs>0&&clock.cutoffAt-clock.commitReserveMs===t.deadlineAt,
    'A verified original model deadline and commit reserve are required.');
  const windowMs=t.deadlineAt-t.startedAt;
  need(windowMs>0&&windowMs<=2147483647,'Invalid archived model window.');
  const scope={sessionId:archivedSessionId,teamId,parentId,gameId:room};
  const wire=prepareCodexDecisionContext(context),original=createCodexSessionContext().prepare({...wire,scope});
  need(hash(original.input)===t.sourceSha256&&hash(original.instructions)===t.instructionsSha256&&Buffer.byteLength(original.input)===t.inputBytes,
    'The archived prompt must reconstruct the exact original model transport hashes.');
  // Only the historical scope is used above. The timed call and SDK authority
  // get new inert identities and never open a Showdown client or descriptor.
  const idBytes=Buffer.byteLength(archivedSessionId);
  const identity={sessionId:randomBytes(Math.ceil(idBytes/2)).toString('hex').slice(0,idBytes),account:'OfflinePreview',teamId};
  const offline=createCodexSessionContext().prepare({...wire,scope:{...scope,sessionId:identity.sessionId}});
  need(Buffer.byteLength(offline.input)===t.inputBytes,'The inert scope must preserve the original packet size.');
  state.sessionId=identity.sessionId;state.teamSha256=teamId;action.token=randomBytes(32).toString('hex');
  const source={sessionId:identity.sessionId,teamId,room,rqid,token:action.token};
  const binding={...source,parentId,revision:action.revision,kind:action.kind,boardHash:boardDigest(board,action.legalActions),legalHash:digest(action.legalActions)};
  context.binding={...binding,requestDigest:requestDigest(binding)};context.legalOptions=payload.legalOptions;
  const row={state,action,identity,parentId,context,sourceSha256:digest({state,action})};
  const evidence={parentId,teamId,room,rqid,traceSha256,originalRequestDigest,windowMs,originalStartedAt:t.startedAt,originalDeadlineAt:t.deadlineAt,
    originalInputSha256:t.sourceSha256,offlineInputSha256:hash(offline.input),instructionsSha256:t.instructionsSha256,inputBytes:t.inputBytes,
    originalModelToolManifestSha256:t.modelToolManifestSha256,originalProvider:entry.provider,originalServiceTier:t.requestedServiceTier};
  return {row,source,evidence};
}

export function firstPreviewTimingPassed(report){
  const {telemetry:t,startedAt,deadlineAt,windowMs}=report;
  return Boolean(report.generationReceiptVerified===true&&report.actualToolReturns===true&&
    t?.sessionTurnIndex===1&&t.sessionReused===false&&t.sessionTurnCompleted===true&&
    t.sourceSha256===report.offlineInputSha256&&t.instructionsSha256===report.instructionsSha256&&t.modelToolManifestSha256===report.originalModelToolManifestSha256&&
    deadlineAt-startedAt===windowMs&&t.deadlineAt===deadlineAt&&t.startedAt>=startedAt&&
    t.finalReceivedAt>=t.startedAt&&t.finalReceivedAt<=report.localChoice?.at&&report.localChoice.at<deadlineAt&&report.result?.status==='submitted');
}

export async function checkFirstPreviewTiming({workspace,file,provider}){
  const {row,source,evidence}=await loadFirstPreviewTiming({workspace,file});
  const report={kind:'archived-first-preview-timing',...evidence,passed:false,providerAttempts:0,generationReceiptVerified:false,liveCommands:0};
  const controller=new AbortController(),journal=[];
  let connection,local,timer,response,authoredCalls;
  try{
    await provider.reset();
    const auth=await provider.preflight();
    need(auth.authMode==='chatgpt'&&auth.contextMode==='session'&&auth.model===evidence.originalProvider?.model&&auth.reasoningEffort===evidence.originalProvider?.reasoningEffort&&
      auth.requestedServiceTier===evidence.originalServiceTier,'Selected provider differs from the archived preview profile.');
    connection=await connectOfflineNumericClient({qualificationOnly:true});
    const startedAt=Date.now(),deadlineAt=startedAt+evidence.windowMs;
    Object.assign(report,{startedAt,deadlineAt,cliVersion:auth.cliVersion});
    timer=setTimeout(()=>controller.abort(),evidence.windowMs);
    const {state,action,context,parentId,identity}=row;
    const registration=await connection.registerQualificationCase({caseId:randomUUID(),contexts:[{source,analysis:'current'}],turn:state.boards[0].turn,kind:'preview',
      sourceSha256:row.sourceSha256,factsSha256:digest({boardHash:context.binding.boardHash,legalHash:context.binding.legalHash}),deadlineAt});
    need(registration.liveDescriptorAccessed===false&&registration.liveQuotaExercised===false,'A separate offline research authority is required.');
    local=await createOfflineModelToolOperator(row,{client:connection.client,actualSdk:true,deadlineAt,startedAt,now:Date.now,nativeJournal:journal,allowExplicitOffline:false});
    const definitions=modelToolDefinitions(local.catalog).sort((a,b)=>a.name<b.name?-1:1);
    need(hash(JSON.stringify(definitions))===evidence.originalModelToolManifestSha256,'The visible MCP catalog differs from the original preview.');
    report.result=await runModelToolCycle({context,state,action,parentId,identity,operator:local.operator,catalog:local.catalog,now:Date.now,deadlineAt,signal:controller.signal,id:local.id,
      callDecision:async request=>{
        report.providerAttempts++;
        try{response=await provider.decisionProvider.callDecision(request);return response;}
        catch(error){report.providerError=error.code??'MODEL_PROVIDER_FAILED';throw error;}
      },
      onEvidence:async event=>{report.telemetry=event.telemetry;authoredCalls=event.decision?.modelToolCalls;}});
    report.generationReceiptVerified=hasCodexCliGenerationReceipt(provider.decisionProvider,response);
    report.localChoice=local.recorded();
    report.finishedAt=Date.now();
    report.actualToolReturns=Array.isArray(authoredCalls)&&authoredCalls.length===journal.length&&authoredCalls.every((call,i)=>
      call.status==='returned'&&journal[i].name===call.name&&journal[i].outcome==='completed'&&journal[i].nativeSdkReceipt===true&&journal[i].timely===true);
    report.passed=firstPreviewTimingPassed(report);
  }catch(error){report.error=error.code??'FIRST_PREVIEW_TIMING_FAILED';}
  finally{
    clearTimeout(timer);controller.abort();
    try{await local?.close();}finally{try{await connection?.close();}finally{await provider.reset();}}
  }
  report.nativeJournal=journal;
  return report;
}
