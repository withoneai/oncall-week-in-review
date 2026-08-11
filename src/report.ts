import { mkdirSync, writeFileSync } from "node:fs";
import type { Assessment, GatedReview, MonitorWeek, Tier } from "./types.js";

const TIER_LABEL: Record<Tier, string> = {
  meant_something: "Meant something",
  noise: "Noise",
  flapping: "Flapping",
};

const ORDER: Tier[] = ["meant_something", "flapping", "noise"];

export function ticketCount(gated: GatedReview): number {
  return gated.review.assessments.filter((a) => a.tuning_ticket).length;
}

function renderOne(week: MonitorWeek, assessment: Assessment): string[] {
  const s = week.signals;
  const lines = [
    `### ${week.name}${week.serviceTag ? ` · ${week.serviceTag}` : ""}`,
    "",
    `**${TIER_LABEL[assessment.tier]} — ${assessment.headline}**`,
    "",
    `Fired ${s.fireCount}x, recovered ${s.recoverCount}x` +
      (s.flapCycles ? `, ${s.flapCycles} flap cycle${s.flapCycles === 1 ? "" : "s"}` : "") +
      (s.stillFiring ? ", still open" : "") +
      ".",
    "",
    assessment.the_case,
  ];
  if (assessment.tuning_ticket) {
    lines.push("", `**Tuning ticket: ${assessment.tuning_ticket.title}**`, "", assessment.tuning_ticket.body);
  }
  if (week.flags.length) {
    lines.push("", "Evidence:");
    for (const flag of week.flags) {
      const cited = assessment.cited_flags.includes(flag.id) ? "" : " _(not cited)_";
      lines.push(`- \`${flag.id}\` ${flag.detail}${cited}`);
    }
  }
  lines.push("");
  return lines;
}

export function renderReport(gated: GatedReview, weeks: MonitorWeek[], runDate: string, windowDays: number): string {
  const index = new Map(weeks.map((w) => [w.monitorId, w]));
  const byTier = new Map<Tier, Array<{ week: MonitorWeek; assessment: Assessment }>>();
  for (const assessment of gated.review.assessments) {
    const week = index.get(assessment.monitor_id);
    if (!week) continue;
    const list = byTier.get(assessment.tier) ?? [];
    list.push({ week, assessment });
    byTier.set(assessment.tier, list);
  }
  for (const list of byTier.values()) list.sort((a, b) => b.week.signals.fireCount - a.week.signals.fireCount);

  const tickets = ticketCount(gated);
  const lines = [
    `# On-call week in review, ${runDate}`,
    "",
    `${weeks.length} monitor${weeks.length === 1 ? "" : "s"} fired in the last ${windowDays} days. ${tickets} tuning ticket${tickets === 1 ? "" : "s"} filed.`,
    "",
    gated.review.summary,
    "",
  ];

  for (const tier of ORDER) {
    const items = byTier.get(tier);
    if (!items?.length) continue;
    lines.push(`## ${TIER_LABEL[tier]} — ${items.length}`, "");
    for (const { week, assessment } of items) lines.push(...renderOne(week, assessment));
  }

  if (gated.unassessed.length) {
    lines.push("## Unassessed", "", "The model returned no verdict for these, so here they are raw:", "");
    for (const week of gated.unassessed) {
      lines.push(`- **${week.name}** (fired ${week.signals.fireCount}x): ${week.flags.map((f) => f.id).join(", ") || "no flags"}`);
    }
    lines.push("");
  }

  if (gated.dropped.length) {
    lines.push("## Dropped", "", "These cited a monitor that does not exist and were removed:", "");
    for (const dropped of gated.dropped) lines.push(`- ${dropped}`);
    lines.push("");
  }

  return lines.join("\n");
}

export function writeReport(markdown: string, runDate: string): string {
  mkdirSync(new URL("../reports/", import.meta.url), { recursive: true });
  const path = new URL(`../reports/oncall-${runDate}.md`, import.meta.url);
  writeFileSync(path, markdown, "utf8");
  return `reports/oncall-${runDate}.md`;
}

/** The Slack version: short, and only the monitors that need a look. */
export function digestText(gated: GatedReview, weeks: MonitorWeek[], runDate: string): string {
  const index = new Map(weeks.map((w) => [w.monitorId, w]));
  const needsAttention = gated.review.assessments.filter((a) => a.tier !== "meant_something");
  const tickets = ticketCount(gated);
  const lines = [
    `*On-call week in review, ${runDate}* — ${weeks.length} monitor${weeks.length === 1 ? "" : "s"} fired, ${tickets} tuning ticket${tickets === 1 ? "" : "s"} filed`,
    "",
    gated.review.summary,
  ];
  for (const assessment of needsAttention) {
    const week = index.get(assessment.monitor_id);
    if (!week) continue;
    lines.push(
      "",
      `• *${week.name}* (${week.signals.fireCount}x, ${TIER_LABEL[assessment.tier]}) — ${assessment.headline}`,
    );
    if (assessment.tuning_ticket) lines.push(`   ${assessment.tuning_ticket.title}`);
  }
  return lines.join("\n");
}
