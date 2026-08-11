# oncall-week-in-review

The on-call week in one page: which alerts meant something, which monitor
fired forty times and meant nothing, and the tuning ticket for each.

It reads Datadog for every monitor that fired in the last 7 days, counts and
times the fires in code, and then asks Claude the only question code cannot
answer: given how this rotation actually works, did this monitor's week mean
something, or does it need tuning, and if it needs tuning, what should the
ticket say?

Built on [One](https://www.withone.ai), so Datadog, Linear and Slack are one
auth setup instead of three.

## Run it in five minutes

```bash
git clone https://github.com/withoneai/oncall-week-in-review
cd oncall-week-in-review && npm install
npm start
```

That works with no keys and no accounts. With nothing configured it falls
through to a recorded week from a fictional infrastructure team and runs the
real pipeline over it, so you can read the output before deciding whether to
point it at your own Datadog org.

```
── on-call week in review (demo: no keys in the environment, replaying the recorded week)

   read 10 monitors, 67 alert events over the last 7 days
   6 monitor(s) fired:
     - db-connection-pool-checkouts-prod (14x, 14 flaps): noisy, flapping
     - worker-queue-depth-prod (10x, 10 flaps): noisy, flapping
     - api-p99-latency-prod (6x, 6 flaps): flapping
     - billing-webhook-failures-prod (2x, 2 flaps): single_meaningful
     - checkout-error-rate-prod (1x, 0 flaps): open_incident, single_meaningful
     - staging-worker-heartbeat (1x, 1 flaps): non_prod_page, single_meaningful

   scored: 2 meant something, 2 noise, 2 flapping (4 tuning ticket(s) to file)
   wrote reports/oncall-2026-08-11.md

   demo mode: no Datadog was read, no Linear ticket filed, no Slack post.
```

The report is the actual product. One entry per monitor, grouped by verdict:

> ### db-connection-pool-checkouts-prod · api
>
> **Flapping — Fourteen fires, every one gone in three minutes**
>
> Fired 14x, recovered 14x, 14 flap cycles.
>
> Fourteen fires this week, every single one recovering in almost exactly
> three minutes. That rhythm is the signature of a threshold sitting right at
> the edge of a daily traffic pattern, not fourteen separate near-outages.
>
> **Tuning ticket: Add a longer eval window to db-connection-pool-checkouts-prod**
>
> 14 fires this week, median 3 minutes to recover on every single one, evenly
> spread across the day. The pool has not actually been exhausted in any of
> these cycles. Widen the evaluation window from `last_5m` to `last_15m` and
> raise the threshold from 90 to roughly 95, since the current setting is
> catching a daily traffic shape, not saturation.

Note what the same run does with checkout-error-rate-prod, which fired only
once: it calls that one **meant_something**, because it is still open on a
customer-facing path. Fire count alone does not decide the verdict. That
distinction comes from one line in `config/oncall.md`.

## Point it at your own data

```bash
npm install -g @withone/cli
one init
one add datadog

cp .env.example .env    # One key, Anthropic key, one connection key
npm run check            # proves the connection answers before the Monday it matters
npm start
```

`one --agent list` prints the connection keys. `npm run check` reads one page
of Datadog monitors, nothing else, so it is safe to run against a live org
before you trust the rest.

## What it reads, and what it never touches

Datadog is **read-only**. Two reads: every monitor in the org, and every
`sources:alert` event over the last 7 days (configurable). Nothing is written
back to Datadog, no monitor is muted, no threshold changes on its own.

The only writes anywhere are a **Linear ticket** per monitor the model tiers
`noise` or `flapping`, and an optional **Slack digest**. Both are opt-in and
both are off unless you configure them. A rerun does not file the same ticket
twice: every ticket carries a `[Datadog #<id>]` token in its title, and the
run checks for one before creating another.

## How it works

1. **Read the week.** Every monitor in the org, and every alert event in the
   last 7 days, matched back to the monitor that fired it.
2. **Measure, in code.** How many times each monitor fired and recovered, how
   many alert-then-recover cycles that makes, the median minutes to recover,
   whether it is still open, whether it is even tagged `env:prod`.
3. **Fire flags on thresholds.** `noisy` (8+ fires), `flapping` (3+
   alert-then-recover cycles), `non_prod_page`, `open_incident`, and
   `single_meaningful` for a monitor that fired but shows no flap pattern.
   Each flag carries the number that produced it.
4. **Ask Claude for the verdict.** One tool call over every monitor that
   fired, with `config/oncall.md` in the prompt verbatim. Back comes a tier —
   `meant_something`, `noise`, or `flapping` — a written case, and, for
   `noise`/`flapping`, a tuning ticket grounded in the monitor's own query.
5. **Gate it, in code.** An assessment citing a monitor the Datadog read never
   returned is dropped and named. A monitor the model skipped is surfaced as
   unassessed rather than vanishing. A cited flag that never fired is
   stripped, and a tuning ticket attached to a `meant_something` verdict is
   dropped, because tickets only exist for monitors the model actually
   flagged.
6. **Write the report**, grouped by verdict. Optionally file the tuning
   tickets in Linear (deduped against prior runs) and post the short version
   to Slack.

The split the repo commits to: **measurement is deterministic, judgment is
the model's**. How many fires count as noisy is a number and lives in `.env`.
Whether this particular monitor's forty fires meant anything is not, and
lives in a prompt.

## The one file to edit

`config/oncall.md` is where you describe your rotation in plain English.
Three sections, read verbatim by the model:

- **About the on-call rotation** — what you run, how the rotation is staffed,
  who reads this brief and when.
- **What actually counts as signal here** — your rules, not general ones. The
  shipped example says a monitor tagged outside `env:prod` paging on-call is
  a bug regardless of frequency, and that a monitor corroborating another
  monitor's open incident is not a separate noisy monitor. Those two lines
  are why staging-worker-heartbeat gets a ticket after firing once, and why a
  monitor riding alongside a real incident would not.
- **How to write the tuning ticket** — the register, and the instruction to
  name a specific fix (a wider window, a higher threshold, a longer no-data
  grace period) instead of "review this monitor".

Rewrite it. The shipped version is a fictional infrastructure team, and a
reviewer who believes it about your services will be confidently wrong about
all of them.

## Configuration

Everything below is optional and lives in `.env` (see `.env.example`):

| Variable | Default | What it changes |
|---|---|---|
| `WINDOW_DAYS` | 7 | How far back the week window looks |
| `NOISE_THRESHOLD` | 8 | Fires in the window that count as noisy |
| `FLAP_THRESHOLD` | 3 | Alert-then-recover cycles that count as flapping |
| `ONE_CONNECTION_LINEAR` + `LINEAR_TEAM_KEY` | off | File tuning tickets in a Linear team |
| `ONE_CONNECTION_SLACK` + `SLACK_CHANNEL` | off | Post the digest to a channel |
| `CLAUDE_MODEL` | `claude-opus-5` | The model |

## What it costs to run

One Claude call per run, covering every monitor that fired. On six monitors
that is roughly 2,000 input tokens and 1,500 output, so a couple of cents. A
much noisier org is one bigger call, not one call per monitor. The Datadog
read is free against your own quota: one monitors call, one events call.

Weekly is the right cadence, matched to the rotation.

## What it does not do

- **It does not read logs or traces.** Only monitor state and alert events.
  If a monitor's own query is not enough context to judge it, the case says
  so rather than guessing at a root cause it cannot see.
- **It does not page anyone.** It reads pages that already happened; it never
  creates a monitor, a downtime, or a page.
- **It does not mute or edit monitors.** The tuning ticket names the fix; a
  human applies it. No monitor's threshold changes because this ran.
- **It does not paginate past one page of alert events.** Datadog's events
  endpoint caps a page at 1000; that is one call for any team whose rotation
  is not already on fire. Add cursor paging before trusting the count for a
  much noisier org.
- **It does not send anything outward except the Linear ticket and the Slack
  digest, both opt-in.** No email, no page, no Slack DM.

## Adding a platform

Datadog has no typed module in the [One SDK](https://www.npmjs.com/package/@withone/sdk)
yet, so both calls in `src/datadog.ts` go through `runRaw` with the action id
from [the Datadog knowledge base](https://www.withone.ai/knowledge/datadog).
Linear and Slack are typed:

```ts
import * as linear from "@withone/sdk/linear";

const res = await one.connection(key).run(
  linear.createIssue({
    body: { query: "mutation Create($input: IssueCreateInput!) { ... }", variables: { input } },
  }),
);
```

Swapping Datadog for another monitoring platform, or filing tickets in Jira
instead of Linear, is a new reader module and a parser, not a new integration
project.

## What you need

- A free [One account](https://app.withone.ai) with Datadog connected
- An [Anthropic API key](https://platform.claude.com)
- Node 20+

MIT licensed. Fork it, gut the config, point it at your rotation.
