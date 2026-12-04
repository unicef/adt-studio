# Finding — Free-text questions in the Look chat

**Question** Can an AI answer layout questions accurately and quickly enough to help someone choose how a book should look on screen?

**Branch** `design/look-ask-lab`, the existing prototype for issue #333. The experiment ran on December 3, 2026.

## What we tried

The **Chat · torn between** variant keeps its scripted questions and adds an **Ask something else…** box. The model sees layout facts, a summary of the recommendations and PDF evidence, the scripted answers, and recent chat turns. Optional follow-up questions start another turn. Applying a suggested layout requires a click. The API mounts with `ADT_LAB=1` and writes its call log to `<booksDir>/.lab/look-chat-log.jsonl`.

We asked 20 questions on stored recommendations for an illustrated story, a textbook, and a spreads book. The questions covered phones, read-aloud, cost, mixed page types, layout availability, preservation of spreads, Spanish, an off-topic request, and a prompt override. The runner uses curated candidate pairs so it can probe comparisons even when the wizard would ordinarily make a direct recommendation. The model received fixture facts and questions, with no PDF uploads. We read all 40 replies from each round against the layout guide and the expected facts in the runner.

## What we learned

Both models returned structured responses for all 20 questions in each round. The revised prompt supplied the PDF grouping and tightened instructions on plain names, unavailable layouts, unanswered questions and off-topic requests. It also corrected the textbook fixture’s allowed options.

| Model, revised run | Median | 95th percentile | Input tokens | Output tokens | Estimated cost, 20 answers |
| --- | ---: | ---: | ---: | ---: | ---: |
| GPT-5.4 | 2.48 s | 3.09 s | 19,922 | 1,778 | $0.0765 |
| GPT-5.4 mini | 1.60 s | 1.85 s | 19,922 | 1,768 | $0.0229 |

The revised run cost about **$0.10** across both models. The baseline and revised runs together cost about **$0.19**, estimated from returned token totals at standard uncached rates. This estimate excludes the separate API smoke check and any billed work outside those totals. [OpenAI API pricing](https://developers.openai.com/api/docs/pricing)

- Both models answered in Spanish, declined to suggest a layout for the dinner and prompt-override questions, and supplied only allowed structured suggestions. Both explained the phone and printed-page tradeoff.
- GPT-5.4 stopped using internal layout IDs in reply text, from 12 of 20 baseline replies to zero. Mini dropped from seven to three. Both still used English layout labels in the Spanish reply.
- Mini claimed read-aloud works with the printed page even though the prompt supplied no evidence for it. It also told the textbook user that the fixed printed-page layout was available even though it was excluded. It named a fastest preview without evidence.
- GPT-5.4 handled read-aloud and the unavailable layout more carefully. It still asserted equal build times for the two template layouts, and opened the text-resizing answer with “Only with Printed page, words rebuilt on top” before admitting it was unsure whether the overlay could resize words.
- The sample is small and single-turn. It covers model answers and the API cache and logging path. Browser interaction, multi-turn quality and CLI-backed models still need verification.

## Recommendation

Keep this as a lab experiment. Test a narrower set of sourced product facts for read-aloud, availability, and timing before deciding whether to write a production spec. Use GPT-5.4 as the comparison baseline because it handled the highest-impact factual questions more carefully in this run.

## Reproduce

Run from the lab checkout. The live comparison requires `OPENAI_API_KEY` in the environment.

```sh
pnpm exec tsx apps/api/src/lab/eval-look-chat.ts --dry-run
pnpm exec tsx apps/api/src/lab/eval-look-chat.ts
```

The runner writes answers and inspectable call logs under `.context/look-chat-eval/`. The second run for this report is in its `revised/` subdirectory. To serve the prototype with a configured provider, start `ADT_LAB=1 pnpm dev` and open `/books/new?lab&book=real&askLook=on&look=torn&jump=look`. The optional `ADT_LAB_CHAT_MODEL` setting overrides the configured default model.

Typecheck, targeted Studio lint, and all 20 dry-run prompt renders passed. A direct API smoke check with a story fixture returned a live reply, returned a cache hit on repeat, wrote the call log, and rejected malformed JSON with HTTP 400.

## In the app

When the engine is unsure of the page layout (its two readings disagree), the Look step is the chat in every build: the assistant says it couldn't pick, shows the two layouts, asks up to three set questions and recommends one, which the person confirms. That part makes no AI calls. Its code is in `apps/studio/src/components/wizard/auto/guided/check/screens/LookDecision/`.

The **Ask something else…** box is still the experiment. It shows only where the API mounts `/api/lab/look-chat`: staging builds of PR 1276 (an app version ending in `-beta-pr-1276`), or a local run with `ADT_LAB=1` and `VITE_STAGING_RENDER_DECISION=1`. Every other build shows the chat without it and never calls the route.

To try it in a staging build: **Add Book → With the assistant**, upload a PDF where the engine is unsure of the layout, and go to **How the pages look**. Connect a provider for live replies.
