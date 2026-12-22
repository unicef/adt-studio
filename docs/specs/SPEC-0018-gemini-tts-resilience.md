---
id: SPEC-0018
title: Gemini TTS failure recovery and transparent audio outcomes
status: approved
owner: "@gbergengruen"
approvers: ["@ksokolovic"] # spec-only approval at 476f30ebd, 2026-12-22 (#958); not implementation acceptance of #849
issues: ["#846"]
prs: ["#958"] # the spec PR; #849 is the draft implementation, not yet accepted
adr: "[030: Preserve selected TTS output on failure](../DECISIONS.md#030-preserve-selected-tts-output-on-failure)"
created: 2026-10-12
updated: 2026-12-22
---

## Problem (with evidence)

`gemini-2.5-flash-preview-tts` sometimes returns a response with no audio.  The
reported book had ten effectively silent page-9 slices; three were exactly 44-byte WAV
headers, yet all were recorded as successful.  Its 15-entry page was sent as 60 entries
because repeated IDs duplicated the transcript; later empty slices overwrote good audio.

At a low temperature the model often returns no content with `finishReason: OTHER`, and
it does so slowly: roughly 95–155 seconds (one observed run: 128,275 ms) against 21–52
seconds for a success.  This is an observed risk, not a proven rule.  The observations:

| Source | Date | Model and payload | Result |
|---|---|---|---|
| #846, original report | 2026-09-08 | `gemini-2.5-flash-preview-tts`, voice Puck, seed 42, ~180 words, page batch and per sentence | `0.0`: no audio in both modes.  `0.4` and `0.8`: audio in some calls, no audio or an `Other` block reason in others (counts not recorded). |
| #846, [later comment](https://github.com/unicef/adt-studio/issues/846#issuecomment-6000180600) | 2026-10-05 | same model, fixed seed, page batch and short text, direct API calls | `0.0` and `0.4`: 4 failures of 4.  `1.0` and above: audio. |
| [Upstream report](https://discuss.ai.google.dev/t/gemini-2-5-tts-model-not-working-at-low-temperatures/137850) | not dated here | Gemini 2.5 TTS models | Fails at `0.4` and below, works from `0.5`. |
| #849 live run | before 2026-12-15 | reporter's book, pages 9–10, `temperature: 0`, page batch | 2 calls, both `finishReason: OTHER`, after 95.9 s and 155.3 s. |

So `0.0` has failed every time it was tried, and `0.4` has both failed and succeeded.  One
`OTHER` response does not prove that every remaining request will fail.

ADT previously hid the provider reason, retried the same answer up to five times, and
could launch a 32-request opening wave before the first slow failure was known.  A failed
single-entry regeneration could also silently use another configured provider and voice.

The reporter's cached inputs replayed through the aligner produce 11 empty or near-empty
ranges from 52.  Real audio whose words Whisper cannot hear is a different condition: it
must not be discarded as though it were empty, but it must not be represented as aligned.
Issue [#846](https://github.com/unicef/adt-studio/issues/846) has reproduction details and
measurements; draft PR [#849](https://github.com/unicef/adt-studio/pull/849) is the
experimental implementation that exposed them.

## Goals

- Make no-audio Gemini failures actionable, bounded, and visible without exposing keys.
- Preserve the user-selected provider, model, and voice when synthesis fails.
- Never save or report a zero-sample audio file as successful; preserve real but
  unalignable audio with truthful provenance.
- Persist and explain the batching and Gemini sampling choices that affect cost and
  failure exposure.

## Non-goals

- Adding Gemini 3.8 models or a regional voice catalogue; [#926](https://github.com/unicef/adt-studio/issues/926)
  owns that work.
- Fixing Gemini's preview-model voice-identity drift, or promising deterministic voice
  identity where the provider does not guarantee it.
- Adding a new TTS provider, cross-provider fallback, model fallback, or automatic
  mutation of a user's sampling settings.
- Replacing the speech pipeline, Whisper alignment, or defining the broader staleness
  contract in SPEC-0001.

## Proposed design

| Option | Rough cost | Why not / why chosen |
|---|---:|---|
| A. Improve the generic “no audio” error | ~80 lines, 3 files | Still spends a full concurrent wave, accepts silent WAVs, and permits substitution. |
| B. Retry/fallback to another model or provider | ~120 lines, 4 files | Replaces user-selected output without consent and conceals a reproducible provider condition. |
| C. Detect, preserve, and bound the known failure class | ~700–1,000 lines, 15–20 files plus tests | **Chosen.** It makes provider behavior inspectable while retaining valid user output and configurations. |

The implementation will:

1. Parse safe Gemini failure context (`promptFeedback.blockReason` and candidate
   `finishReason`) into the error/log path.  It must retain the selected provider/model/
   voice and exclude credentials and full request payloads.
2. Treat `temperature <= 0.4` for Gemini 2.5 TTS as a known-risk configuration.  Studio
   warns before saving/running but honours it.  For this configuration only, a run runs
   its first work item that calls the provider alone (the probe) before any concurrent
   work.  A qualifying no-audio failure of the probe stops the remaining work of that
   configuration; any other failure does not.  §Qualifying failure, §Probe gate and §Requests and retries define
   the terms.
3. Make the selected TTS output authoritative.  Regeneration neither swaps Gemini models
   nor falls back to a different provider, model, or voice.  It leaves previously valid
   audio and its provenance untouched on failure.
4. Dedupe page-batched entries by stable entry ID before building a transcript, retaining
   first-seen order and surfacing the duplicate as an upstream/data error.  Never write a
   zero-sample or header-only slice.  Save real audio that lacks reliable word alignment,
   but label it `interpolated`/unaligned rather than `aligned` and report it to the Speech
   view.
5. Add the optional, validated `speech.batch_max_chars` book setting.  When page batching
   is enabled, it limits each batch; it persists even if that toggle is later disabled.
   Its trade-off is explicit: smaller requests can reduce blast radius but increase
   requests and cannot guarantee a consistent Gemini voice.  §Chunking and gap repair
   defines how it counts and how a missing slice is repaired.
6. Open every Gemini prompt that carries performance instructions with a fixed line that
   asks for the transcript to be read aloud (§Synthesis preamble).

### Qualifying failure

Stopping a run on one response is a precaution chosen as policy.  The evidence above does
not prove the remaining requests would fail; the policy accepts stopping a run that might
have partly worked, because each further refusal costs 95–155 seconds and a paid request.

A Gemini response is a **no-audio failure** when the HTTP call succeeded and no candidate
part carries audio data.  It is classified from the structured fields only, in this order:

| Order | Condition | Class | Effect |
|---|---|---|---|
| 1 | The prompt was blocked (`promptFeedback.blockReason` is set to any value other than `BLOCK_REASON_UNSPECIFIED`), or any candidate's `finishReason` is a recognized permanent reason (the list below) | content-specific | Fails its entry.  Never retried. |
| 2 | At least one candidate has `finishReason: OTHER`, **and** the request ran in the known-risk configuration | **qualifying** | Fails its entry.  Never retried.  On the probe it also stops the remaining work (§Probe gate). |
| 3 | Anything else: no candidates, no `finishReason`, a `finishReason` that is not in the list (`STOP`, `MAX_TOKENS`, `FINISH_REASON_UNSPECIFIED`, or a value this spec does not name), text returned instead of audio, or `OTHER` outside the known-risk configuration | unknown | Fails its entry after the bounded retries of §Requests and retries. |

The **recognized permanent reasons** are the candidate finish reasons with which the
provider says it refused this content: `SAFETY`, `PROHIBITED_CONTENT`, `BLOCKLIST`,
`RECITATION`, `SPII` and `LANGUAGE`.  The list is closed and lives in one place in the
code.  A finish reason outside it is never treated as a refusal, whatever its name: a
value the provider adds later is unknown until this list is changed on purpose, so it
keeps the bounded retries SPEC-0013 requires for an unknown failure.  A `STOP` without
audio is unknown for the same reason: it says the model finished, not that it refused.

A block reason is treated differently from a finish reason because the provider defines
the field itself as "the prompt was blocked and no candidates are returned"; its value
only says why.  An unfamiliar block reason is therefore still a block.

With several candidates the rows apply to the response as a whole, in order:

- a block reason, or one candidate with a recognized permanent reason, makes the response
  content-specific, also when another candidate has `OTHER`;
- otherwise one candidate with `OTHER` in the known-risk configuration makes it
  qualifying, also when another candidate has `STOP` or an unfamiliar reason;
- otherwise it is unknown.

A block or a recognized permanent reason therefore takes precedence over `OTHER`, and a
missing or unfamiliar reason never qualifies.  An HTTP error, a timeout and a cancellation
are not no-audio failures; they follow §Requests and retries.

The known-risk configuration is: the resolved provider is Gemini, the resolved model is a
Gemini 2.5 TTS model, and `speech.temperature` is set and is `0.4` or below.  An unset
temperature is not known-risk.

### Probe gate

- **Gate key.**  The gate is held per resolved Gemini model and sampling settings
  (`temperature`, `seed`).  A run has one gate for each such key that is known-risk.
  Requests of other providers, and of Gemini outside the known-risk configuration, are
  never gated and run concurrently as before.
- **Work item.**  A work item is what one request narrates: a page group, a chunk of
  one, or a single entry.  It is carried out as one bounded automatic round (§Requests
  and retries), which is one outbound request when the first answer settles it and
  several when a retryable failure is retried.
- **Eligible work item.**  The probe is the first work item of the key, in run order,
  that will make a provider call: it is not served from a cache and its transcript is not
  empty.  Cached and empty work is completed without the gate and cannot satisfy it.  A
  run whose work is all reusable sends no probe and no provider call.
- **Scope.**  The gate covers every request of its key in the run: page groups and their
  chunks, individual entries when page batching is off, every language, and primary and
  secondary voices.
- **Outcome.**  While the gate is closed, one work item of its key runs at a time, so one
  request of the key is in flight at a time, the probe's retries included.  Every
  response of the probe's round is classified as it arrives.
  - A request of the probe returns audio, on the first attempt or on a retry: the gate
    opens and the remaining work runs concurrently.  A later qualifying failure then
    fails only its own entry; it does not stop the run, because audio has been produced
    with these settings in this run.
  - A request of the probe fails as qualifying, on the first attempt or on a retry: the
    round ends there and no further request of that key is sent in this run.
  - A request of the probe fails as content-specific: the round ends there, its entry
    fails and the next eligible work item becomes the probe.
  - The probe's round is exhausted by unknown or retryable transport failures, or ends
    on a failure that is never retried (§Requests and retries): its entry fails and the
    next eligible work item becomes the probe.  The gate stays closed throughout.
- **Cancellation.**  A cancel during the probe, or during a wait before its retry, stops
  the run at once.  No further request is sent and nothing is recorded as stopped by
  the gate.
- **Report.**  Entries whose request was sent and failed are reported as failed, with the
  provider's reason.  Entries never sent because the gate stopped are reported
  separately as not attempted, with the reason of the probe.  The two counts are never
  merged.  An entry sent only as context for its neighbours, and an entry the run was
  not asked to produce, is reported as neither.
- **Single-entry regeneration** from the Speech view is one work item and needs no gate.
  It uses the same classification and the same bounded round.

### Requests and retries

This section follows the classification and single retry budget of
[SPEC-0013](https://github.com/unicef/adt-studio/blob/c4ed8222088261f5a3d5663095d1bf743a896858/docs/specs/SPEC-0013-page-failure-recovery.md)
(in review).  If that text changes before approval, this section is brought in line.

- A work item runs one bounded automatic round: at most `N + 1` outbound requests for a
  configured maximum of `N` retries, one in flight at a time.  "One probe" means one
  eligible work item running one such round, not one request.
- Every outbound request is counted and logged, including one made inside the provider
  adapter.
- Each response is classified before any repair or retry.  A qualifying or
  content-specific failure ends the round at once and sends nothing further for that
  entry: neither the short-text punctuation repair nor an outer retry.  This holds on any
  attempt of the round, not only the first.
- The short-text punctuation repair is one attempt of the entry's budget, not an extra
  request outside it.  It applies only to an unknown no-audio failure.
- An unknown no-audio failure, a temporary 429 or 408, a retryable 5xx and a transport
  failure are retried within the one budget: `N + 1` attempts for a configured maximum of
  `N` retries, across the adapter and the stage runner together.
- Exhausted quota, invalid credentials and a missing or unsupported model fail at once.
- A wait before a retry can be cancelled, and a cancelled wait sends no request.
- This spec adds no Retry dialog to Speech.  SPEC-0013's interactive page Retry is
  scoped to Image Meaningfulness.

### Chunking and gap repair

- **Counting.**  `speech.batch_max_chars` is an integer of 120 or more with no upper
  bound.  It limits the length of the transcript sent for one request: the entries' text
  with the separators between them, counted in UTF-16 code units (a JavaScript string's
  `length`).  Performance instructions and the preamble are not counted.
- **Whole entries.**  An entry is never split.  An entry longer than the cap travels in a
  request of its own, and this is not an error.
- **One membership rule.**  A single function decides which entries travel together.
  Synthesis, the cache key of the recording, the freshness signature stamped on each
  entry, and the single-entry route all use it, so a page split by the cap is current
  after a successful run.  With the setting absent, a page is one request, as today.
- **Gap repair.**  When an entry has no audio in its page or chunk recording, or its
  slice is unaligned, regenerating that entry from the Speech view narrates that entry
  alone, with the selected provider, model and voice, and records it as a single item.
  It is one work item: one provider call when the first answer settles it, and at most
  `N + 1` when a retryable failure is retried, every one of them for the selected entry.
  The cached recording of the page is kept.  A later run treats the repaired entry as
  current and does not replace it from the cached recording.  The alternative, discarding
  the cached recording and narrating the whole page again, was rejected: it pays for the
  whole page and can change the voice of neighbours that were correct.
- **Preservation.**  A repair or a run that fails, or is cancelled before it publishes,
  leaves the published audio files, their metadata and their provenance unchanged, for
  the entry and for its neighbours.  A run publishes its audio once.

### Synthesis preamble

A Gemini prompt with performance instructions opened with a heading of notes and never
asked for speech; in the reporter's book the notes were about 94 % of the prompt.  Such a
prompt now opens with one fixed line asking the model to read the text under the
transcript heading and not the notes.  A prompt without instructions stays the bare
transcript.

The full prompt text as sent (preamble, instructions and transcript) is part of the cache
key of the recording, so audio made with the earlier prompt is never returned as a cache
hit for the new one.  Published audio made with the earlier prompt is not marked stale by
this change alone; SPEC-0001 owns staleness.

The reviewers are asked to ratify the low-temperature probe/abort boundary (as policy,
not proof), the no-substitution rule, the single-entry gap repair, and the distinction
between absent audio and real unalignable audio.

## Impact map

- Expected implementation: `packages/types/src/speech.ts`; `packages/llm/src/speech.ts`;
  `packages/pipeline/src/speech.ts` and `speech-batch.ts`; API TTS and stage-runner routes;
  Studio `LanguageSettings`; `config.yaml`; the catalog of every locale in Studio's
  registry (`apps/studio/src/i18n/locales.ts`), currently six.
- Data/schema: additive optional book `speech.batch_max_chars`; existing books retain
  current behavior when it is absent.  No data migration is required.
- Invariants: entity-versioning/no-overwrite principles apply to existing speech assets.
  A failed generation must not replace valid audio with an empty artifact.  This does not
  establish new SPEC-0001 staleness semantics.
- Concurrent work: #849 is a substantial experimental implementation, kept as a draft
  until this spec is approved.  It then must be brought in line with this text and split
  into reviewable slices.  Known differences today: it stops a run on any no-audio
  failure that is not a hard block, including one with no reason, and after a successful
  probe; its probe can be a cached or empty item; its preamble is not in the cache key.
  SPEC-0013 (in review) owns the retry budget this spec follows.  #926 is explicitly
  separate.  SPEC-0001/0002/0003
  may change regeneration and section inputs; implementation must retain stable entry IDs
  and preserve current audio on a failed attempt rather than relying on their future
  contracts.
- Standing decision: ADR 030 records that fallback is not consent to substitute selected
  TTS output.

## Acceptance criteria

- [ ] AC-1: A Gemini no-audio response reports safe provider block/finish context and
  selected output identity; no secret, API key, or complete request text is exposed.
- [ ] AC-2: With Gemini 2.5 TTS at `temperature <= 0.4`, Studio warns without changing
  the value. A run runs one work item of that configuration alone, with one request in
  flight at a time; after a qualifying no-audio failure of that probe (`finishReason:
  OTHER`, no block and no recognized permanent reason) it sends no further request of that configuration and reports the unsent entries as not attempted,
  separately from the failed one.
- [ ] AC-3: A no-audio failure that does not qualify fails only its entry even when the
  low-temperature warning applies: a block reason or a recognized permanent finish reason
  (also when another candidate has `OTHER`), a response with no reason, an unfamiliar
  finish reason, `STOP` without audio, and text returned instead of audio. The first is
  content-specific and never retried; the others are unknown and keep the bounded
  retries. A qualifying failure after a successful probe also fails only its entry. Audio
  returned at `0.4` is saved as any other success.
- [ ] AC-4: A failed single-entry or batch regeneration makes no call to an unselected
  provider/model/voice and leaves existing valid audio and metadata unchanged.
- [ ] AC-5: Page batching deduplicates repeated stable entry IDs in first-seen order and
  reports duplicate input rather than overwriting output.
- [ ] AC-6: Zero-sample/header-only derived slices are not written or marked successful;
  real audio lacking reliable word timing is retained and visibly marked unaligned or
  interpolated, never aligned.
- [ ] AC-7: `speech.batch_max_chars` is validated (an integer of 120 or more), persisted
  as a book setting, and its scope/trade-offs are explained; an absent setting remains
  backward compatible. The cap counts the transcript sent, an entry longer than the cap
  travels alone, and after a successful run of a page split by the cap every entry of
  the page is current.
- [ ] AC-8: Sampling controls appear only for Gemini-routed speech, and all changed
  user-visible strings are translated for every locale in Studio's registry, currently
  `en`, `pt-BR`, `es`, `fr`, `sq` and `uk`; the catalogs are extracted and no locale has a
  missing translation.
- [ ] AC-9: The probe is the first work item that makes a provider call. A cached or empty
  first item does not open the gate; a run whose work is all reusable makes no provider
  call. The gate covers page groups, chunks, per-entry work, every language and secondary
  voices of its configuration, and leaves other providers and configurations concurrent.
  A probe that fails without qualifying passes the probe to the next eligible work item.
  A probe whose first request fails with a retryable failure and whose retry returns
  audio opens the gate, and no other request of the key is in flight before that; a
  retry that fails as qualifying stops the run. A cancel during the probe or its wait
  sends no further request.
- [ ] AC-10: Every outbound request is counted. A qualifying or content-specific failure
  causes no further request for its entry (no punctuation repair, no retry), on whichever
  attempt it arrives. An unknown no-audio failure (an unfamiliar finish reason and `STOP`
  without audio included), a temporary 429 and a retryable 5xx make at most `N + 1`
  requests for a maximum of `N` retries, the punctuation repair included.
- [ ] AC-11: Regenerating an entry that has no audio in its cached page recording makes
  one provider call when the first answer settles it and at most `N + 1` when a retryable
  failure is retried, every call for that entry alone, with the selected provider, model
  and voice; the neighbours' files, metadata and provenance are unchanged, also when the
  repair fails or the run is cancelled before it publishes; a later run keeps the repaired entry.
- [ ] AC-12: A Gemini prompt with instructions opens with the preamble and one without
  stays the bare transcript; a recording cached under the earlier prompt is not returned
  for the new one.

## Test plan

| AC | Level | Test file | Test title |
|---|---|---|---|
| AC-1, AC-4 | API/unit | `apps/api/src/routes/tts.test.ts`, `packages/llm/src/__tests__/speech.test.ts` | `AC-1: reports Gemini no-audio context safely`; `AC-4: does not substitute TTS output` |
| AC-2, AC-3 | service/unit | `apps/api/src/services/stage-runner.test.ts`, `packages/llm/src/__tests__/speech.test.ts` | `AC-2: probes before concurrent low-temperature Gemini work`; `AC-2: reports failed and not-attempted entries apart`; `AC-3: continues after a content-specific failure`; `AC-3: a block reason outranks OTHER`; `AC-3: a response with no reason does not stop the run`; `AC-3: an unfamiliar finish reason is unknown, not a refusal`; `AC-3: STOP without audio is unknown`; `AC-3: mixed candidates follow the row order`; `AC-3: a later OTHER after a successful probe fails only its entry`; `AC-3: saves audio returned at 0.4` |
| AC-5, AC-6 | pipeline | `packages/pipeline/src/__tests__/speech-batch.test.ts` | `AC-5: deduplicates page entries`; `AC-6: preserves only real audio with truthful alignment` |
| AC-7 | types/API/Studio | speech schema and settings tests | `AC-7: persists validated batch_max_chars` |
| AC-8 | Studio/CI | `LanguageSettings` test plus Lingui catalogs | `AC-8: scopes Gemini controls`; `pnpm --filter @adt/studio extract` and i18n CI |
| AC-9 | service | `apps/api/src/services/stage-runner.test.ts` | `AC-9: a cached first item does not open the gate`; `AC-9: an empty first item does not open the gate`; `AC-9: all-reusable work sends no request`; `AC-9: gates the page-batched path`; `AC-9: gates the per-entry path`; `AC-9: leaves another provider and a secondary voice of another model concurrent`; `AC-9: a blocked probe passes the probe on`; `AC-9: a probe that succeeds on its retry opens the gate, with nothing else in flight`; `AC-9: a probe whose retry qualifies stops the run`; `AC-9: a cancel during the probe sends nothing more` |
| AC-10 | unit/service | `packages/llm/src/__tests__/speech.test.ts`, `apps/api/src/services/stage-runner.test.ts` | `AC-10: no punctuation repair after a qualifying failure`; `AC-10: short text repair counts as one attempt`; `AC-10: 429 and 5xx stay within one budget`; `AC-10: an unfamiliar finish reason is retried within the budget`; `AC-10: a qualifying answer on a retry ends the round`; `AC-10: a cancelled wait sends no request` |
| AC-11 | API | `apps/api/src/routes/tts.test.ts` | `AC-11: repairs a gap with one single-entry call`; `AC-11: a repair retried after a 503 calls only the selected entry`; `AC-11: a failed repair leaves neighbours unchanged`; `AC-11: a later run keeps the repaired entry` |
| AC-12 | unit/pipeline | `packages/llm/src/__tests__/speech.test.ts`, `packages/pipeline/src/__tests__/speech-batch.test.ts` | `AC-12: opens an instructed prompt with the preamble`; `AC-12: the prompt text is part of the cache key` |

All tests added for this spec start with their `AC-n:` tag.  The transport fixtures for
AC-2 and AC-9 delay their answer beyond the launch ramp, so a test proves the gate instead
of passing because an immediate mock answer accidentally serialized work.  The response
fixtures are: audio at `0.4`; a content-specific refusal at `0.4`; `OTHER` together with a
block reason; a response with no candidates and no reason; a finish reason this spec does not name;
`STOP` without audio; two candidates, one `OTHER` and one with a recognized permanent
reason; two candidates, one `OTHER` and one `STOP`; text instead of audio; a 503 followed
by audio; a 503 followed by the qualifying response; and the qualifying response
(`OTHER`, no block and no recognized permanent reason, known-risk configuration).

## Rollout

1. Merge this spec after maintainer and product review; leave #849 draft until then.
2. Bring #849 in line with this text (the differences are listed in the impact map),
   then land it as independently revertable slices: (a) safe errors, transcript dedupe,
   and audio integrity; (b) selected-output preservation, classification, the probe gate
   and the retry budget; (c) book configuration, chunking and gap repair, Studio warnings,
   and translations.  Each stays within the normal review budget and updates this spec's
   criteria/status.
3. Verify against a cloned reporter fixture with `temperature: 0`, `temperature: 0.4` and
   an unset temperature.  Record the outbound request count, the failed and not-attempted
   counts, the preserved-audio outcome, and the absence of header-only WAVs before
   marking the spec verified on a release build.  A run is judged against the classifier
   and the gate's transitions, not against a fixed list of outcomes: each recorded
   request is given its class, and the request counts, the gate's state and the failed
   and not-attempted entries must be the ones those classes allow.  At `0.4` this permits
   saved audio, a stop after a qualifying probe, and also several failed requests with no
   stop, when the failures do not qualify.  The verification includes, from the fixture
   or from recorded responses, a first failure that does not qualify followed by audio,
   and one followed by a qualifying failure.
4. Revert any slice normally.  The additive config key may remain harmlessly ignored;
   reverting must never restore silent substitution or overwrite valid audio.

This change does not resolve Gemini's voice-identity drift between calls, which stays out
of scope (see Non-goals); #846 is not closed for that half by this spec.

## Open questions

None at submission.  Gemini 3.8 voice/model selection is intentionally deferred to #926.
