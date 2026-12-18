# Champions M-C: rules and evidence contract

Verified 2026-10-02 against the official announcement, the project's pinned
Pokemon Showdown snapshot, and actual MCP calls. These are a versioned baseline;
check for corrections when using the skills later. Named M-C analysis can remain
historical after its season ends, but do not call it the current regulation then.

## Rules and sources

The [official M-C announcement](https://champions-news.pokemon-home.com/en/page/816.html)
sets its period to September 9, 2026, 02:00 UTC through December 2, 2026, 01:59 UTC.
It permits one Mega Evolution per battle with the appropriate stone and forbids
duplicate held items. Its ranked timers are 20 minutes total, 7 minutes per player,
45 seconds per turn, and 90 seconds for preview. Use event-specific rules when
the user is preparing for a tournament instead of assuming every event's clocks.

The [official eligible-Pokemon list](https://web-view.app.pokemonchampions.jp/battle/pages/events/rs178713870219xeaaio/en/pokemon.html)
is linked from that announcement. It is dynamically rendered; an empty text
extraction is not an empty roster. For executable checks use the format
`gen9championsvgc2026regmc` in current compatible Showdown.

This project pins [Showdown commit a5df8274e85b0889bf2a9b3422a08b39732374fc](https://github.com/smogon/pokemon-showdown/tree/a5df8274e85b0889bf2a9b3422a08b39732374fc).
Its M-C rule table and Champions mod establish:

| Constraint | Required handling |
| --- | --- |
| Doubles, six registered, four selected, battles at level 50 | Do not import singles roles or plan to use all six in one battle. |
| Species Clause | No repeated National Pokedex number, including alternate forms. |
| Item Clause | No repeated held item; inspect the other five sets before assigning one. |
| Training | At most 66 stat points total and 32 per stat; export points on the `EVs:` line. |
| IVs | All six IVs are 31; omit the line or explicitly use 31. No zero-Speed IV Trick Room sets. |
| Mechanics | Mega Evolution is available; Terastallization, Dynamax and Z-Moves are not M-C battle resources. A Mega-Z form does not imply Z-Moves. |
| Form changes | A Mega Stone does not prove the post-Mega ability or stats; inspect the correct form. |

Useful source locations in the pinned repository: `data/mods/champions/`,
`sim/team-validator.ts`, `sim/dex-formats.ts`, `sim/teams.ts`, and
`data/rulesets.ts`. The latter uses a 55-second simulator turn limit in this
snapshot; do not confuse that with the official 45-second ranked limit.

## Use actual tool capabilities

| Task | Tool and check |
| --- | --- |
| Find a candidate | `search_pokemon`, `get_pokemon`; existence is not M-C eligibility. |
| Verify a set or six | `validate_pokemon`, `validate_team`, explicitly passing M-C. |
| Learnset and mechanics | `get_movepool`, `get_move`, `get_ability`; inspect Champions-specific effects. |
| Item or ability search | `search_item`, `search_ability`, then validate the set and actual effect. |
| Type interaction | `get_type_effectiveness` for actual types; verify ability exceptions separately. |
| Showdown ladder usage | `get_usage_stats`, `get_pokemon_usage` with format, period and rating; missing is not zero. |
| Champions ladder data | `get_champions_usage_stats`, `get_champions_pokemon_usage` with battle type, season and snapshot date; ranks are not percentages. |
| Damage benchmark | `calculate_damage` in native Champions mode. |
| Investment uncertainty | `calculate_damage_range` with legal explicit domains, coverage and extrema witnesses. |
| Effective Speed | `calculate_speed` with native current-state inputs; ties and unknown modifiers remain explicit. |
| Live paired sequence | `simulate_choices`, one authored own/opposing pair and conditional outcome. |
| Offline explicit position | `simulate_turn`, full native inputs and bounded samples; it grants no live allowance. |

The battle model's projected live catalog contains only `get_pokemon`,
`get_move`, `get_ability`, `get_movepool`, `calculate_damage`,
`calculate_damage_range`, `calculate_speed` and `simulate_choices`.
Validation, usage, metrics and control tools above serve manager/analysis tasks,
not extra model callbacks.

Follow [bounded turn planning](turn-planning.md) and its three-calculator,
one-outcome live ceiling. Ask the smallest material scalar question first; use
simulation for a consequential sequence left unresolved. Live historical
inference reuses compatible cached receipts only and starts no automatic numeric
checks. Inputs depending on earlier results remain ordered. A faster tool reply
or smaller output does not prove faster useful decisions.

### Usage sources and provenance

All four usage tools return structured JSON containing source provenance and
resolved period metadata. Preserve this metadata when reporting or comparing
results: Showdown and Champions ladder data describe different populations.

For **Smogon**, `get_usage_stats` and `get_pokemon_usage` accept `format`
(M-C default), optional `month` in `YYYY-MM`, and optional `rating` of
`0`, `1500`, `1630`, or `1760`. An explicit cutoff is exact; omitted
ratings try `1760`, then `0`, and label any fallback. An omitted month
discovers the latest actually published reports. `get_usage_stats` accepts
`limit` (default `20`, maximum `100`); `get_pokemon_usage` requires
`pokemon`. Do not silently substitute another regulation for missing M-C data.

On 2026-10-02, September 2026 M-C reports were verified at
[Smogon's monthly statistics](https://www.smogon.com/stats/2026-09/).
Do not preserve an earlier session's "statistics unavailable" result as a
permanent fact. Record the resolved rating cutoff alongside format and month.

For **Champions**, `get_champions_usage_stats` accepts `battleType`
(`Doubles` default or `Singles`), optional `season` such as `M6`,
optional ISO `date` such as `2026-10-02`, and `limit` (default `20`,
maximum `100`). `get_champions_pokemon_usage` requires `pokemon` and
accepts the same battle type, season, and date selection. Omitted season/date
resolve the latest available snapshot through the provider's
[metadata index](https://championsbattledata.com/data/meta/index.json).

The verified latest snapshot on 2026-10-02 was season `M6`, dated
`2026-10-02`. The provider reports species ranks without overall species
usage percentages or a battle count. Pokémon detail data includes move, item,
ability, nature, and stat-point percentages, plus teammate ranks. Set
percentages do not measure the species' share of all teams. The provider
supplies no verified Showdown regulation mapping: do not infer M-C merely
from the season label `M6` or treat the feed as official Pokémon data.

Battle data provided by
[Pokémon Champions Battle Data](https://championsbattledata.com/api_guide), an
unofficial community source. Follow its
[API usage rules](https://championsbattledata.com/api-rules/): retain linked
attribution in public output, use reasonable caching, and avoid a standalone
raw-data service or permanent mirror without permission.

The existing `get_move` and `get_movepool` tools use generic `@pkmn/data`
generation data. Keep their supported generation setting; do not blindly pass
zero to every tool. Generic pools can omit inherited or Champions-specific moves.
For example, Incineroar's Parting Shot is present in the Champions learnset even
when that generic pool omits it. Use Pokemon Showdown's
`Dex.mod('champions').species.getLearnsetData(speciesId)` and move/ability/item
Dex records as the supplement, then validate the complete set for M-C.

If tools are not exposed in the current client, inspect the user's VGC project
and its README. Where its installed dependencies and `dist/index.js` exist,
the MCP SDK's `Client` and `StdioClientTransport` can call the same tools through
`node dist/index.js`. Resolve paths from the active project, not a hard-coded
user directory. A verified Champions Showdown validator may be used directly for
legality, identifying that fallback. Damage calculations must use actual MCP
`calculate_damage` calls, including calls through the MCP SDK above; do not call
the calculator library directly or substitute another damage engine. If the MCP
is unavailable, leave damage, KO probability, and survival benchmarks unverified.
Never report a check as performed because a tool name or documentation was found.
Do not update packages merely
to answer a matchup question unless that work is requested or actually necessary.

## Native Champions calculations

For numerical Speed comparisons use actual MCP `calculate_speed` calls, never
mental arithmetic or a direct local stat helper. It accepts 1–6 `pokemon` entries
with explicit `species` (current form), `nature`, `ability`, `statPoints`, held
`item`, `boosts`, `status`, `tailwind` and conditional ability state. Its `field`
models weather/terrain, suppression, Magic Room and Trick Room; numeric `gen:0`
is native Champions. The installed native Champions engine owns stat/modifier
calculations and rounding. Results include raw stats, effective Speed, ordering
groups and unresolved ties. Omitted points/stages mean zero, not an unknown set;
label assumed opposing spreads. It compares within one priority bracket only
and does not settle Quick Claw, Quash or other non-Speed ordering effects. If the
MCP cannot model the relevant state, leave the comparison unverified.

Before `calculate_speed`, check the current ability's required activation fields.
For Unburden, explicitly supply `unburdenActive:false` when known inactive,
including before activation with the original item still held. Supply `true`
only for supported item-loss activation that remains active; the tool requires
no currently held item for that snapshot. Check intervening switch, faint or
ability reset before carrying activation forward. Itemlessness alone proves no
activation. If the state is unknown, label any needed conditional snapshots or
leave the comparison unverified; never omit the flag or silently choose false.
An already explicit supported state needs no extra query. A refused reserved
call supplies no Speed result and still spends its calculator unit.

Give each comparison entry a distinct actor-and-side/slot `label`; add a unique
hypothesis suffix for variants of one actor. Mirror species still need separate
identities; do not reuse a generic hypothesis label across entries. A duplicate
label error gives no Speed result and does not refund a reserved call. Already
unique labels need no extra research or repeated calculation: labels identify
snapshots, not their numerical order.

### Infer Speed from observed move order

Use earlier turns to narrow opposing Speed hypotheses, rather than repeatedly
assuming a generic spread. Keep a compact note for consequential comparisons:
game/turn -> identified actors and moves -> observed order -> relevant conditions
-> compatible relation or candidate spreads -> ambiguity -> next-plan consequence.
The client preserves observations; it does not automatically infer investment.
An agent note is an inference, not a revealed stat or calculator receipt.

Compare only actions whose order is informative. Check move priority and ability
changes to priority before Speed, then Trick Room, current forms, boosts, status,
items, Tailwind, weather-dependent abilities and any changes before the actions
resolved. Check forced-order effects such as Quash, After You or Quick Claw and
called or reflected moves. A switch, Protect preceding an ordinary attack, an
action never executed because of a knockout or denial, or an ambiguous identity
does not by itself establish the user's relative Speed. Missing action evidence
is not proof that the other actor was slower.

Read protocol roles before treating a `cant` line as action failure. Priority
blocking abilities can name their holder first and the denied move user in
`[of]`; that does not establish that the holder failed its own selected attack.
Match the actor and selected move, and inspect subsequent execution. A
`[still]` announcement alone proves no completed move. Unknown or malformed
attribution stays unresolved and cannot establish a Speed relation.

For an otherwise ordinary same-priority comparison, earlier action outside Room
supports being at least as fast under those conditions, with a tie still possible;
inside Room interpret that relation in the reverse direction. Do not convert an
effective-Speed relation directly into exact native points, a nature or an item.
Use actual MCP `calculate_speed` with explicitly labeled candidate sets and the
observed conditions for every numerical bound or investment comparison. Preserve
unknown nature, item effectiveness and other unresolved inputs as alternatives;
if the tool cannot model an ordering effect, leave that numerical inference
unverified. Qualitative order evidence can still inform a play without a number.

Intersect compatible evidence from later informative turns. Repeated ordering
does not eliminate a possible tie or justify a fabricated confidence percentage.
Opposite orders can be compatible with a tie; otherwise inspect changed
conditions, missing reveals or a mistaken premise before discarding evidence.
Keep each observation's original conditions. Re-evaluate the relation for the
current board after control expires, weather changes, a switch resets boosts,
an item is consumed or a form changes; do not carry an effective order across
those transitions unchanged. Distinguish observed order, an inferred compatible
range, and a hypothetical benchmark such as a maximum-investment opponent.

Carry relevant notes into the next game of that same opponent's locked BO3 and
into the operator handoff; reset per-game field state and keep identity or set
uncertainty explicit. Do not pool another opponent's individual Speed constraints.
Use the narrowed hypotheses to choose attack order, control, preservation or a
cleaner's entry; retain a branch for unresolved ties. Update after consequential
reveals using retained events, without adding routine full-history reads or
delaying the current legal paired submission. Preserve the supporting turn and
actual calculation references in the private decision/review evidence.

Live control can use `battle_status`, `battle_wait`, `battle_start`,
`battle_authorize_sets`, `battle_choose`, `battle_ready`, `battle_cancel_search`,
`battle_forfeit` and `battle_stop` against
the user's signed-in local terminal session. Follow `showdown/AGENT-WORKFLOW.md`
in the active project and the bundled [BO3 cycle](headless-battle-cycle.md).
Before a new search, complete the previous BO3's review/update checkpoint and
verify the installed skill is synchronized; the transport does not enforce that
review step. `battle_forfeit` acts on the owned whole-BO3 parent only within the
user's authorization and preserves the login; verify the official result and idle
state. `battle_stop` disconnects and does not forfeit.
Request stats are server observations, not effective-Speed
calculations. Use current action tokens and distinguish sent/accepted/resolved
actions. No automatic extra queue follows a result. Replay publication defaults
off; an explicitly authorized session replay policy can preserve future completed
sets. Inspect its verification status and follow the required cycle.

Verified with installed `@smogon/calc` 0.12.0: **numeric `gen: 0` means Champions**
for `calculate_damage`. The validation format remains the string
`gen9championsvgc2026regmc`. Pass points directly in `evs` with keys
`hp`, `atk`, `def`, `spa`, `spd`, `spe`; use those names for `boosts` too.
The MCP schema's older examples using `at` or `sp` do not invest the intended
stats. Native Champions mode fixes level 50 and IVs 31.

For Electro Shot, supply the attacker's **pre-move** Special Attack stage. Actual
MCP checks on October 15, 2026 returned a +1 attack description from `spa: 0`
and +2 from `spa: 1`: the calculator applies the move's own boost. Do not add it
again in the input. Verify returned descriptions against the intended state and
inspect move-specific automatic effects before interpreting other benchmarks.

Do not send 252 to mean maximum investment in native Champions mode, and do not
convert points using `8p - 4` there. Those conversions were only a compatibility
workaround for ordinary level-50 Gen 9 calculation, not an authorized fallback
for this workflow. Use the MCP's native Champions mode. The calculator itself
does not enforce the 66/32 caps: validate legal spreads first.

Example actual MCP request:

```json
{
  "gen": 0,
  "attacker": "Lucario-Mega-Z",
  "attackerOptions": {
    "ability": "Aura Guard",
    "item": "Lucarionite Z",
    "nature": "Modest",
    "evs": {"spa": 32},
    "boosts": {"spa": 2}
  },
  "defender": "Incineroar",
  "defenderOptions": {
    "ability": "Intimidate",
    "item": "Chople Berry",
    "nature": "Careful",
    "evs": {"hp": 32, "def": 14, "spd": 20}
  },
  "move": "Aura Sphere",
  "field": {"gameType": "Doubles"}
}
```

Verified individual-hit result: 150-177 damage, 74.2-87.6%. Incineroar's native
stats are 202 HP, 124 Defense, 143 Special Defense. This is an assumed test case,
not an assertion about common spreads. Chople must be intact; its reduction
cannot be applied anew on every hit in a multi-turn knockout estimate.

The October 24, 2026 damage extension exposes actual `curHP` on either actor,
supported activation/history inputs, move crit/hit/history options, and side
conditions including screens, Aurora Veil, Helping Hand and Friend Guard. It also
exposes supported room, aura and Ruin field flags. Supply them only when known
or explicitly hypothesized; an omitted input is not proof that the effect is absent.
Inspect the connected schema and actual result before use. The wrapper still
does not support every native state or automatically resolve a complete turn;
if a necessary condition remains unsupported, mark that benchmark unverified.
The project's October 14, 2026 status extension accepts `attackerOptions.status`
and `defenderOptions.status`: `brn`, `par`, `psn`, `tox`, `slp`, or `frz`; omit the
field or use `""` for healthy. Pass burn as `status: "brn"` on the affected actor
and let the MCP model physical damage and exceptions such as Guts or Facade; do
not manually halve damage or add a second burn adjustment. Defender status also
matters for moves such as Hex. Verify the connected server's advertised schema
before relying on this extension: a source update does not update an already
running server or an older build. If status is absent there, leave the benchmark
unverified until a supported build is connected. Check form, ability, and other
required inputs as well.
Do not silently omit it, claim it was included, or bypass the MCP with a direct
calculator. Record the actual MCP inputs and results for numerical claims.
Account for the actual number of targets, consumed items, accuracy, critical
hits and pre-existing chip where the MCP supports them. When removal depends
on Eruption or Water Spout, check the user's HP immediately before it moves.
A sample where the faster foe slept or attacked only the partner cannot establish
power after a wake, spread hit or retarget into the user. Compare fixed-power
coverage against its actual recipient and field, or preserve the spread attack
when denial protects its power or the reduced damage still earns the needed progress.
Report replay HP changes as observed evidence, not as calculated damage ranges
or proof of a guaranteed KO. Reconcile raw damage and KO labels with intact
Focus Sash, Sturdy, and other survival mechanics; a raw OHKO label does not
establish those effects were applied even when the item or ability was supplied.
A critical-hit KO does not establish that a normal hit would have KOed, or that
the critical hit was necessary to win.

## Simulate a knockout-dependent turn

Use actual damage and Speed calculators for their scalar questions. When a
required removal depends on unresolved paired sequence, use the single actual
MCP `simulate_choices` outcome allowed by the
[live research budget](turn-planning.md#choose-the-smallest-useful-check) before committing it. State the required target and deadline
explicitly, such as removal before its pending attack. Supply complete authored
actions for both sides, including their partner's response. Check a materially
plausible Protect, switch, redirection or retarget response most consequential to
the plan. Untested responses remain unknown. Neither independently favorable damage ranges nor a Speed ranking replace
the paired sequence. A slower partner's selected attack cannot prevent an earlier
retaliation, and a knockout after that retaliation does not meet the earlier gate.

For the live compact tool, author one `ourActions` and `opposingActions` pair,
including Mega and switch choices, with optional continuations for that same
trajectory. Do not add alternative pairs. The tool uses the native
locked team, published sheet, exact private request and audited battle history to
construct the simulator request. Known forms, PP, consumed items, boosts, fields,
Choice restrictions and lifecycle counters are mechanical facts. Audited past
move order and exact own HP changes can constrain representative opposing
allocations through compatible cached actual MCP receipts. Live inference makes
no new numerical calls; unchecked constraints remain deferred. Ambiguous critical,
multihit, rounded-HP, forced-order or unknown-modifier observations are ignored. Hidden investments,
unseen selected reserves and ranged durations stay explicitly labeled finite
hypotheses. Read the single outcome's assumptions, ordered actions, denials, pending
replacement boundary and stochastic events. At a returned replacement boundary,
supply only the sides listed in `replacementRequest.sides`; omit a nonrequesting
side instead of filling it with a pass pair. Prefer a named entrant or stable
identity. A numeric continuation slot refers to that native replacement menu,
whose party order can differ after an earlier switch. If the turn completed or
the pivot was blocked, there is no replacement choice to force. No sampled world or internal delivery
bookkeeping asserts that your tactical goal passed. Unknown state or lost history may produce a labeled conditional
native world; inspect its field-level assumptions. If a known fact cannot be
mounted faithfully, the outcome remains unavailable rather than changing the
authored action or inventing exact state. Frozen waiting-time results must be rechecked against the next fresh
turn, with new material research when required.

Use the exact registered own sets and a supported opening reconstruction or fresh
before-actions position. Keep unknown opposing investments, selected reserves,
current HP and other material assumptions explicit; a registered sheet is not a
selected four. In the strict observed-position input, every
opposing active and reserve `statPoints` object must explicitly supply all six
fields (`hp`, `atk`, `def`, `spa`, `spd`, `spe`), including zero allocations.
Label that complete allocation as a hypothesis. The individual damage and Speed
calculators' omitted-stat defaults do not apply to this adapter. Reconstructed
current positions must preserve forms, actual
abilities, consumed items, boosts, status, field durations, Choice restrictions
and relevant action counters. Do not reapply entry effects such as a consumed
Seed, Intimidate or weather to a midgame position. A refused or incomplete state
does not verify the line. A simulation must stop rather than silently choose a
forced replacement or fill an unauthored action.

A reconstruction refusal is not a sampled negative result. Before correcting
it, inspect the complete available missing-field/conflict inventory and the
original remaining time. Preserve fresh request facts; a hypothesis must not
contradict known PP or other exact state. Revise only when the material gaps are
actually resolvable from evidence or allowed labeled hypotheses and time remains
for the tool return and final choice. If a correction merely exposes another
unknown current-state dependency, switch to a useful nondependent final pair
instead of spending the turn on successive broad reconstructions. A valid
correction with sufficient time remains appropriate; refusal alone is neither
a tactical counterexample nor a reason to invent missing facts.
For a damaged observed opponent, `hp: "observed-high"` lets the native engine
choose the highest HP candidate compatible with its public HP display and the
supplied spread. Retain the returned candidate interval and hypothesis label;
this neither reveals its exact HP nor makes the whole turn conservative. Do not
guess HP by mental arithmetic or use this directive for our exact HP or an unseen
reserve.

Read the actual ordered events: which attacks executed or were denied, when the
required target fainted, whether its relevant retaliation already executed, and
the resulting HP, status and field. Retain the returned evidence reference and
the tested hypothesis/response. Finite seeded native-engine outcomes are samples;
they establish neither a guaranteed knockout nor a probability, and an incidental
critical hit, miss or tie outcome cannot establish a reliable finish. Continue to
use actual MCP `calculate_damage` and `calculate_speed` for numerical ranges,
probabilities and Speed benchmarks. Unsupported calculator conditions remain
unverified even when a native simulation can demonstrate a mechanic.

Keep the original deadline and actual tool limits. If a required check remains
unavailable, apply [failed-delivery recovery](turn-planning.md#recover-failed-delivery):
use a viable independently useful pair or identify the necessary gamble and its
remaining answer. Do not invent missing facts or a second live outcome.

## Legality and mechanics traps

### Psychic Noise can deny a draining attack

Psychic Noise's Heal Block makes healing and draining moves unusable; it does
not merely remove the healing from an otherwise successful attack. Before
choosing Leech Life or another draining move, check whether a plausible earlier
Psychic Noise can reach that user, including the current move order, immunity,
protection and relevant ability. A resisted hit can still apply the denial.
Compare a non-draining attack or protected positioning, and
account for the other active Pokemon's progress.

Track the actual recipient, fresh application and expiry, including a transformed
Pokemon's current form and ability rather than its registered base identity.
A fresh Noise-created block lasts two turns, including the application turn.
Hitting an already blocked target with Noise does not refresh that duration:
the pinned Heal Block condition returns from a Psychic Noise restart without
resetting it. Recheck the observed effect state after expiry, switching or a
form/identity change; a form change alone does not establish that it cleared,
and repeated hits alone do not establish a continuing lock.

Noise delivered after a drain cannot stop that already executed attack. It can
still buy a later window, including a partner's entry after the Noise user
withdraws, if application succeeds, the target stays affected and the next action
falls within the remaining duration. Compare that pre-application with necessary
protection or removal, and check both foes' retargeting and non-draining coverage.
Do not discard useful fresh denial merely because its target already acted,
or count it as same-turn prevention.

An observed reviewed turn had Psychic Noise apply Heal Block before a selected
Leech Life, which was then unable to execute. Actual MCP `get_move` describes
healing and draining moves as unusable, and the pinned `data/moves.ts` Heal Block
handler disables healing-flag moves and stops them before execution. Psychic
Noise applies that volatile effect. This is a denial check, not a damage or
Speed benchmark. Do not ban draining attacks when Noise cannot affect that user
before its attack, hits the partner, or is blocked; recheck the actual current
request and effect duration on later turns.

### Sucker Punch needs a pending attack

Sucker Punch fails after its target has already acted, even when that earlier
attack was blocked. In particular, Fake Out acts in an earlier priority bracket;
Armor Tail blocking its effect does not restore the user's pending action.
Helping Hand plus Sucker Punch into that Pokemon can therefore spend both our
actions without damage. Compare an ordinary attack or another target whose
damaging action is still pending, including its Protect and redirection branches.
An ordinary attack that remains pending can still justify Sucker Punch; this is
not a reason to discard the move on every Fake Out turn.

Actual MCP `get_move` describes both the attacking-action and already-moved
failure conditions. The pinned `data/moves.ts` Sucker Punch handler checks
`queue.willMove(target)`; the Champions Fake Out override preserves its earlier
priority. This verifies timing, not numerical damage or a guaranteed alternative.

### Mega Sol can differ from the field weather

Verify Mega Meganium's current **Mega Sol** rather than carrying over its base
ability. In the pinned Champions engine, its relevant move effects use effective
sun even while the field shows rain. Its Weather Ball is therefore Fire, and
Solar Beam can attack without a charging turn. A rain pivot does not make either
move safe for a Fire-weak or Water-type recipient. Check the complete incoming
pair before bringing in Rillaboom, Politoed or Mega Golisopod.

This does not replace the shared weather with Drought. The override follows
the acting Mega Sol user, including weather queries made on its target during
that move; a target merely having Mega Sol does not give incoming moves sun.
Ordinary Politoed Weather Ball can still use rain, and Archaludon's Electro Shot
still checks actual rain. The pinned
`sim/pokemon.ts` effective-weather override explicitly excludes Electro Shot;
`data/abilities.ts` defines Mega Sol, and `data/moves.ts` uses effective weather
for Weather Ball and Solar Beam. These are mechanics checks, not damage or
survival benchmarks. For numerical advice use actual MCP results, verify whether
the supplied ability is modeled, and disclose unsupported states without manual
weather or damage adjustments.

Actual MCP checks on 2026-10-02 rejected Safety Goggles, Assault Vest, Incineroar
with Knock Off, a 67-point total, a 33-point stat, and zero-Speed IVs in M-C.
They accepted the legal Chople Incineroar set used above. These are regression
examples, not an exhaustive banned list or permission to assume other items.

Adding `Tera Type: Fire` was accepted and stripped by Showdown, not rejected.
Therefore omit Tera fields from exports and calculations yourself. Validation
success does not establish the availability of every pasted mechanic.

When relevant, verify these interactions from Champions move and ability data:

- Weather and terrain occupy different systems. Snow boosts Ice-type physical
  Defense; it does not reduce special damage. Aurora Veil is a separate effect.
- Psychic Terrain protects grounded targets from opposing priority. It does not
  ban all status moves, and a Dark attacker does not bypass that protection.
- Spread attacks such as terrain-enabled Expanding Force bypass Rage Powder
  redirection. A Dark Pokemon's immunity protects that Pokemon, not its partner.
- Psychic Fangs can remove screens before damage on a successful eligible hit;
  Protect or immunity can invalidate a proposed screen-breaking line.
- Aura Guard reduces contact damage, including physical attacks whose type is
  favorable. Thermal Exchange prevents burns but does not grant Fire immunity.
- Competitive and Defiant can punish stat drops. Recheck the target's current
  ability after Mega Evolution instead of carrying over the base-form ability.
- Stamina triggers after damaging hits, including noncontact special attacks.
  Moonblast and Earth Power still raise its Defense, although those moves use
  Special Defense for their damage. Include that raise when planning a later
  physical partner's hit; special pressure does not suppress the ability. The
  pinned `data/abilities.ts` handler uses `onDamagingHit` with no contact filter.

Reverify an interaction when the rules snapshot changes or the recommendation
depends on it; this reference is not a substitute for the current tool result.
