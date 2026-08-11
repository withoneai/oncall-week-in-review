import { assess } from "./assess.js";
import { DEMO, DEMO_REASON, linearConfigured, loadOncallConfig, slackConfigured, thresholds } from "./config.js";
import { fileTuningTickets } from "./linear.js";
import { measure, unattributedCount } from "./measure.js";
import { digestText, renderReport, ticketCount, writeReport } from "./report.js";
import { postDigest } from "./slack.js";
import { readWeek } from "./snapshot.js";

if (process.argv.includes("--help")) {
  console.log(
    [
      "Usage:",
      "  npm start              read the week, review every monitor, write the report",
      "  npm start -- --demo    replay the recorded week, no keys, no network",
      "",
      "Set ONE_CONNECTION_LINEAR and LINEAR_TEAM_KEY to file tuning tickets.",
    ].join("\n"),
  );
  process.exit(0);
}

const config = loadOncallConfig();
const demoNote = DEMO ? ` (demo: ${DEMO_REASON}, replaying the recorded week)` : "";
console.log(`── on-call week in review${demoNote}\n`);
if (DEMO && DEMO_REASON !== "--demo") {
  console.log("   No keys found, so this replays a recorded read of a fictional infra team's week:");
  console.log("   invented monitors, real pipeline. Copy .env.example to .env to read yours.\n");
}

try {
  const snapshot = await readWeek();
  const runDate = snapshot.capturedAt.toISOString().slice(0, 10);
  console.log(
    `   read ${snapshot.monitors.length} monitors, ${snapshot.events.length} alert events over the last ${thresholds.windowDays} days` +
      (DEMO ? `, clock pinned to ${snapshot.capturedAt.toISOString()}` : ""),
  );

  const weeks = measure(snapshot.monitors, snapshot.events);
  const unattributed = unattributedCount(snapshot.events);
  if (unattributed) {
    console.log(`   ${unattributed} event(s) could not be matched to a monitor and were skipped`);
  }
  if (!weeks.length) {
    console.log("\n   Nothing fired this week. No review to write.");
    process.exit(0);
  }

  console.log(`   ${weeks.length} monitor(s) fired:`);
  for (const week of weeks) {
    console.log(
      `     - ${week.name} (${week.signals.fireCount}x, ${week.signals.flapCycles} flaps): ` +
        (week.flags.map((f) => f.id).join(", ") || "clean"),
    );
  }

  const gated = await assess(config, weeks);
  const tiers = { meant_something: 0, noise: 0, flapping: 0 };
  for (const assessment of gated.review.assessments) tiers[assessment.tier]++;
  console.log(
    `\n   scored: ${tiers.meant_something} meant something, ${tiers.noise} noise, ${tiers.flapping} flapping` +
      ` (${ticketCount(gated)} tuning ticket(s) to file)`,
  );
  for (const dropped of gated.dropped) {
    console.log(`   ! dropped, cited a monitor that does not exist: ${dropped}`);
  }
  for (const week of gated.unassessed) {
    console.log(`   ! unassessed, the model skipped it, kept raw in the report: ${week.name}`);
  }

  const reportPath = writeReport(renderReport(gated, weeks, runDate, thresholds.windowDays), runDate);
  console.log(`   wrote ${reportPath}`);

  if (!DEMO && linearConfigured()) {
    const toFile = gated.review.assessments.filter((a) => a.tuning_ticket);
    if (toFile.length) {
      const { filed, skippedAlreadyFiled } = await fileTuningTickets(weeks, toFile);
      for (const ticket of filed) console.log(`   filed ${ticket.monitorName}: ${ticket.url}`);
      for (const name of skippedAlreadyFiled) console.log(`   ! ${name} already has an open tuning ticket, skipped`);
    }
  }

  if (!DEMO && slackConfigured()) {
    await postDigest(digestText(gated, weeks, runDate));
    console.log("   posted to Slack");
  }

  if (DEMO) {
    console.log("\n   demo mode: no Datadog was read, no Linear ticket filed, no Slack post.");
  } else {
    if (!linearConfigured()) console.log("\n   Linear not configured, so no tuning tickets were filed (optional).");
    if (!slackConfigured()) console.log("   Slack not configured, so nothing was posted (optional).");
  }
} catch (err) {
  console.error(`   failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
