# How we read our on-call week

This file is the only place you tell the reviewer how your monitors work. The
model reads all three sections verbatim before it tiers a single alert. The
thresholds that decide when a monitor counts as noisy or flapping are numbers
and live in `.env`; what an alert *means* is judgment, and it lives here.

Rewrite this. The version below is a fictional infrastructure team, and a
reviewer who believes it about your services will be confidently wrong about
all of them.

## About the on-call rotation

We run a multi-tenant SaaS API on Kubernetes, on call one engineer at a time,
week on and three weeks off. Pages come through Datadog monitors tagged by
service (`service:api`, `service:worker`, `service:billing`, and so on) and
by environment (`env:prod`, `env:staging`). Only `env:prod` monitors are
supposed to page; anything else firing on-call is already a mistake worth a
line in the report.

The person reading this brief is not the engineer who wrote each monitor. They
inherited the rotation and need to know, without opening twelve dashboards,
which of this week's alerts were real and which ones the rotation has just
learned to ignore.

## What actually counts as signal here

- A monitor that fires once and stays fired until a human resolves it is
  signal, no matter how quiet the week otherwise was. One real incident
  outweighs forty flaps.
- A monitor that fires and self-recovers in under a few minutes, repeatedly,
  is almost always a threshold set too tight against a naturally spiky metric
  (queue depth, request latency p99, connection pool checkouts), not a
  service that is actually degraded forty times a week.
- `env:staging` and `env:dev` monitors paging on-call at all is a
  configuration bug, not a signal about the service. Flag it as a tuning
  ticket even if it only fired once.
- A monitor tied to a service with an open incident elsewhere (check the other
  alerts in the same window) is corroborating evidence, not a separate noisy
  monitor. Say so instead of scoring it in isolation.
- Silence is not automatically healthy. A monitor that never fires and has no
  data for most of the week is a monitor watching nothing, which is its own
  kind of tuning problem, but only worth a ticket if it is tagged
  `env:prod` and looks load-bearing (its name references a customer-facing
  path).
- We tune down, rarely up. If you are unsure whether a flapping monitor is
  actually catching real degradations, the ticket should propose widening the
  evaluation window before it proposes raising the threshold outright.

## How to write the tuning ticket

Write to the engineer who owns the monitor's service tag, who will read this
between pages, not at a desk.

- Lead with the number: how many times it fired, over what window, and
  whether it resolved on its own or needed a human.
- Name the specific fix: a wider evaluation window, a longer "no data" grace
  period, a higher threshold with the number you'd pick, or "move to a
  synthetic check" when the query is watching something that is not actually
  a customer symptom. Never just "review this monitor".
- If the monitor's own query or type suggests the fix, cite it. Do not invent
  a cause the evidence does not support.
- One ticket, one monitor. If the same tuning fix would help three monitors,
  say so in each ticket rather than merging them, so ownership stays clean.
- Say when you do not know. A monitor with no obvious tuning fix beyond "watch
  it another week" should say exactly that instead of a manufactured
  threshold change.
