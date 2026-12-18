# Codex CLI battle workflow

The maintained battle author uses the official Codex CLI with its opaque ChatGPT
login. The selected live profile is **GPT-6.1 Sol / low reasoning / Fast / retained
session context**. Install and sign in using the [official CLI instructions](https://developers.openai.com/codex/cli).
The launcher discovers an existing native executable on PATH;
`--codex-executable ABSOLUTE_PATH` selects another existing installation.
It never installs a CLI or changes a login.

The model receives complete current guidance, fresh facts and legal menus. It
chooses actual MCP research, authors its arguments, reads results, and returns
only `actions`, `planUpdate` and `reason`. The runner relays that work and enforces
identity, ownership, native legality and original deadlines. The manager reviews
completed sets and maintains guidance and tooling.

## Prepare and qualify

```powershell
npm ci
npm run build
node isolated/launch.mjs --qualify-only --model-tool-qualification cache/manager/saved-requests.json --output cache/manager/qualification-run
```

The manager prepares a private complete saved-request bundle with its original
reference team and current guidance. It contains the maintained preview/material/retained
continuity cases, original native requests and hash-bound archive provenance.
The file has `kind: "saved-model-tool-qualification-requests"`, the packed-team
SHA-256, current skill SHA-256, and `requests`. Refresh guidance using the maintained
context builders while preserving original raw state, action, identity and
provenance. Keep these files under ignored `cache/` storage. The user does not
need to assemble this evidence manually.

A new installation can use public MCP analysis tools immediately. Live admission
needs genuine complete saved native evidence supplied by its manager. An old menu,
replay summary or successful report cannot substitute for that evidence.

Use a fresh output directory. Actual generation consumes subscription usage.
The standard qualification gives each saved case a fresh 40-second model window. Main qualification
needs actual selected-provider generation, model-requested calculators, complete
paired simulation, range endpoint coverage and sequential retained context.
Shadow qualification needs actual frozen research, normal completion, immediate
fresh-request preemption and confirmed cleanup. Additional journal checks enforce
the combined three calculator invocations and one native trajectory per case.
Partial/refused work remains partial/refused. Technical qualification establishes
no tactical score guarantee.

For a cold-start timing check after a missed preview, add
`--first-preview-timing cache/manager/preview-timing-source.json` to either
launch mode. This is an opt-in, single-generation check. The private source file
contains the archived `parentId`, `archivedSessionId`, `requestDigest` of the
failed preview, and the SHA-256 of its complete `isolated-model-trace.json` in
`traceSha256`. The launcher reads the native trace from
`cache/bo3-runs/<parentId>/isolated-model-trace.json` and verifies the full
model packet, current guidance, original tool manifest and both team sheets.
The archived session ID serves only to verify the historical wire hash.

The check uses a fresh retained CLI thread, the selected provider and a
separate calculation-only MCP child. The budget comes from the original
provider deadline minus its recorded start time. The original clock stays in
the model packet. The launcher records the authenticated model result, actual
tool returns and time of the local legal choice in `first-preview-timing.json`.
A missed deadline or incomplete timing proof stops that launch before live
control. A pass documents one sample. Without this option, the launcher
reports the short-preview timing as `not-tested`.

A new approved roster may have no historical requests. The default admission
still requires the saved reference team and live team to match. To use genuine
historical requests from another team, the manager must explicitly add a strict
`qualificationReference` binding to the one-set scope. It binds the original
reference team, bundle path and exact file hash; the live session, account, team,
export path and exact export hash; the scope authorization; current source and
guidance hashes; and the selected model profile. The maintained validator checks
that binding before live admission and again at the search gate. Changed or
missing bindings refuse the transition.

This proves the selected model's current interface and tool workflow against
historical sources. It supplies no battle evidence, tactical benchmark or prior
team guidance for the new roster. Saved requests, native archive identities,
main/shadow qualification reports and opaque provider receipts retain the
reference team's identity. Native live checks, choices, traces and reviews use
only the approved live team. Historical model context is reset before live play.
Do not relabel an archive or copy a successful report to authorize a new roster.

Saved-position qualification explicitly starts a separate calculation-only MCP
child. The manager registers each verified historical source, frozen identifier
and original cutoff with its in-memory three-calculator/one-trajectory authority;
nested range calls share that allowance. It never reads or reserves against an
open live client. These offline reservations grant no live quota, freshness or
action authority. The normal MCP server and its live source guards are unchanged.

Receipts stay attached to the same provider objects in memory. JSON reports are
private evidence and cannot admit another process. `--qualify-only` closes those
providers on exit; a later live launch must qualify afresh.

## Run one explicitly authorized BO3

In an interactive manager terminal:

```powershell
node isolated/launch.mjs --run --model-tool-qualification cache/manager/saved-requests.json --session cache/manager/session.json --scope cache/manager/scope.json --output cache/manager/live-run
```

The launcher completes main and shadow qualification, then waits for literal
`START_LIVE`. The manager may now start the authorized saved-login battle client
through the normal broker, with `--sets 1 --saved-login --manual-ready
--save-replays --battle-timer`. See [the session guide](../showdown/README.md) for
the public account/team command. The launcher performs no login itself.

The manager writes the actual identity and exact one-set authorization files.
The session file has version, sessionId, packed-team teamId, account and teamFile.
The scope matches that identity and contains the user's authorization, version,
`maxSets:1`, `allowSearch:true`, `allowGenerationProbe:true`, `manualReady:true`,
`allowPonder:true`, explicit replay preservation and manual-forfeit permission.
Set `"continueAfterModelTimeout": true` in this one-set scope to let the
same controller resume automatically after a model deadline. The setting
defaults to false and is recorded in `startup-adoption.json` before search.
This example uses extended preview clock acquisition.

```json
{"enabled":true,"forfeitIfStuck":false,"emergencyDefaultChoice":true,"planningMs":45000,"previewPlanningMs":60000,"unknownClockMs":20000,"safetyMarginMs":5000}
```

An explicit standard preview policy can use an unknown-clock budget up to
30,000 ms when the timer policy is off. The extended 60,000 ms preview requires
20,000 ms. A request keeps its original clock and commit reserve. A shorter
observed turn or bank deadline still applies.

Paths stay inside the workspace and cannot traverse links. Stored credentials
supply no additional battle allowance. The exact packed team is validated from
its export; no roster change is performed.

For an authorized bot-excluded batch, start the client with `--exclude-bots`
and put `excludeBots:true` in each one-set scope. Before the search gate the
runner reserves one owned `battle_set_matchmaking_policy` request and waits
boundedly for the authenticated server's `allowLadderBots:false` observation.
Unknown or changed settings prevent search; no setting command or search is
silently retried. The native server bot classification has the limits described
in the [session guide](../showdown/README.md).

After `START_LIVE`, the owned runner checks account/team/client, observed
`autoReady:false`, allowance, loaded module hashes, current synchronized skill,
previous review checkpoint, policy and native preflight. It saves private
`startup-adoption.json` and waits for **`START_SEARCH`**. The manager verifies that
proof against qualified source before releasing this second gate. The launcher
reserves one search before dispatch and never retries it.

At either `START_LIVE` or `START_SEARCH`, type `CANCEL_LIVE` to cancel before
search. Closing input at either waiting gate also cancels. Before `START_LIVE`,
no native control is opened. At `START_SEARCH`, the runner rechecks the same
session, idle state and owned lease, releases that idle lease once, closes its
model/MCP resources and returns `cancelled-before-search` with zero attempted
searches. The native client remains available for the manager to claim normally
and call `battle_stop`. A changed, active or uncertain state is an error; an
uncertain release is never retried. After search dispatch may have begun, input
closure is not cancellation or permission to release/stop: retain and drain the
same runner's attention/recovery interface.

Watch links come from actual native room identities. Keep selected, sent,
accepted, executed, defaulted and inactive outcomes separate. The manager owns
the interactive runner and supervises it directly. An agent relaying occasional
terminal updates is not a bounded failure monitor.

Before releasing `START_SEARCH`, verify the independent `attention-alert.json`
path in `startup-adoption.json` and arrange to monitor that file alongside the
stream. The launcher writes a small, atomic, sanitized alert at the first
attention cue, before evidence preservation or recovery preparation. It contains
no credential, controller lease, source token or private watch suffix. Alert
creation must succeed before startup; a later write failure is reported on the
stream. The file grants no action authority. Use the retained owner and the
existing explicit recovery/forfeit authorization to contain the current set.

With timeout continuation enabled, the controller waits for the next fresh
preview, turn or replacement after confirming that the expired model call
settled before staging or sending a choice. It rechecks the owner, request,
protection and original clock before authoring. A readiness request, an
uncertain send or an ownership mismatch returns control to the manager. The
expired request remains spent and the configured native watchdog stays active.

During attention only, the runner checks fresh native ownership at one-second
intervals. A verified same-session lease change retires the old runner and its
model/MCP connection without stopping the client or sending an action. Failed,
stale or foreign reads establish no handoff. Native reservations and uncertain
sends remain with the new owner. The normal decision loop adds no polling.
If terminal input closes during attention, ownership monitoring continues; EOF
alone does not authorize a client stop, release or new search.

After an attention exit verifies a native stop, the runner preserves its frozen
pondering journal before closing its process resources. A retired owner defers that
archive so it cannot overwrite a successor's active shared trace. Deferred or
failed preservation is not complete evidence; neither path changes battle clocks.

CLI traces include bounded `cliActivity` event counts and time buckets, tool
reply/item-completion times, and token-usage observation times. Quiet status and
legacy duplicate events are counted separately from text/reasoning deltas; no
event payload or model text is retained. These are local wire observations,
not remote network timings or proof of model attention. An intermediate token
snapshot does not measure all work before a later timeout. A missing final and
authoritative turn completion remains a failure even while status events arrive.

## Context and research

Each exact child game starts a fresh owned thread with the full verified matchup
skill folder, current facts/schema and compact prior-game observations. Later
turns use verified static references and complete fresh dynamic facts. The packet
cap is 8 MiB; insufficient smaller caps refuse rather than drop required content.
The CLI's reported token window and headroom guard remain independent.

The direct catalog exposes eight tools: get_pokemon, get_move, get_ability,
get_movepool, calculate_damage, calculate_damage_range, calculate_speed and
simulate_choices. Broader offline simulation tools are hidden from the direct
catalog when simulate_choices is available. Shell, file, web and unrelated tools
are disabled.

Initial requests and tool replies expose the remaining original model window.
At 15 seconds remaining the timing phase is `finalize-now`. The author finishes
one-line JSON with complete concise claims; turn/replacement objectives and next
conditions are bounded to 96 characters each, with a 160-character reason.
Preview retains its fuller planning limits. These bounds reduce final-generation
work while the original cutoff, material research obligations and native
completion requirements continue to apply. The CLI explicitly requests low
verbosity; that setting alone establishes no latency improvement.
The author is instructed to draft well below those caps and finish complete
clauses. Legal JSON alone does not prove complete or useful plan text; inspect
the actual qualification and review outputs for unfinished continuations.

Champions Last Respects damage requires an explicit `attackerOptions.alliesFainted`
total of 0–5 side faint events. Its power comes from the pinned Champions move
callback and survives the calculator's move clone. Unknown or unsupported totals
refuse; supplied totals remain hypotheses unless established by the battle facts.
Models cannot supply arbitrary power overrides.

The shared live budget spans main, shadow and native SDK calls for the same
session/team/game/board turn: three combined actual calculator invocations and
one simulated trajectory. Reissued requests and replacements in the same turn do
not reset it. Nested range/filter calculations count. Dispatch failures or
uncertainty spend reservations; schema failures before dispatch remain correctable.
Completed identical checks reuse exact results only after source/facts validation.
Changed questions cannot obtain another trajectory. Budget status describes a
limit and must not be called a mechanics failure.

Live current/frozen simulation makes zero new automatic spread-inference
calculator calls. It can reuse compatible branded cache; otherwise candidates
remain labeled unfiltered/history-unchecked. The model retains its allowance for
direct questions. A compact outcome retains end board, consequential ordered
turn events, uncertainty, pending actions and any replacement boundary. A paused
trajectory is not a complete turn. One sample is neither an exhaustive range nor
a probability or guaranteed KO. Full native diagnostics remain private. Explicit
offline analysis can still use detailed multi-world simulation.

## Pondering and recovery

The approved scope permits a separate read-only shadow provider after known local
submission while waiting for the opponent. Local submission does not establish
server acceptance. Fresh action, execution proof, uncertainty, readiness, game
end or main authoring immediately preempts it. The shadow cannot send choices or
delay the main author. Bounded speculative notes require fresh fact revalidation
and material checks; frozen receipts carry no current action authority.

Attention retains the original owner, uncertain reservations and deadline. The
public stream preserves complete maintained sanitized recovery envelopes and any
prepared manual containment command. Protect/reconcile a useful current pair
through available same-owner operations before diagnosis. A prepared forfeit is
never executed automatically and needs existing permission for that exact parent.
Do not repeat an uncertain send, reset a thread, authenticate again or search
another set as an improvised repair.

## Review and close

Normal completion verifies official parent result and server idle, preserves
replays/metrics/model timing and the bounded ponder journal, releases the idle
lease, and returns `review-required`. The client remains available for the manager's
checkpoint. Finish private decision/batch review, applicable skill validation/sync,
native review save/status and bounded retention, then stop the client normally
and verify descriptor/process shutdown.

Modules: launch.mjs supplies public orchestration; runner.mjs owns the one-set
lifecycle; native-controller.mjs supplies the mechanical turn loop;
model-tool-cycle.mjs relays author/tool calls; codex-session-transport.mjs owns the
CLI protocol. Main/compact/ponder qualification modules retain actual evidence.
`npm run test:isolated` runs offline regressions. Optional private-capture tests use
explicit environment paths and otherwise skip; captured accounts, teams and raw
requests are excluded from public releases. Changed interfaces require fresh
actual selected-model/MCP qualification before their next authorized live adoption.
