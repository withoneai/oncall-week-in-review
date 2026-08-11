import { DEMO, linearConfigured, loadOncallConfig, slackConfigured, thresholds } from "./config.js";
import { probeDatadog } from "./datadog.js";

/**
 * Proves the run will work before the Monday it matters: the on-call config
 * parses, and (live only) the Datadog connection answers a cheap read.
 */
let failed = false;

try {
  const config = loadOncallConfig();
  const rules = config.whatCountsAsSignal.split("\n").filter((l) => l.startsWith("- ")).length;
  console.log(`✓ config/oncall.md parses (${rules} signal rules for the model to apply)`);
  console.log(
    `✓ thresholds: ${thresholds.windowDays}-day window, noisy at ${thresholds.noiseThreshold}+ fires, ` +
      `flapping at ${thresholds.flapThreshold}+ cycles`,
  );

  if (DEMO) {
    console.log("\nNo keys in the environment, so the connection was not probed.");
    console.log("This clone will run `npm start` in demo mode: recorded week, real pipeline.");
  } else {
    const monitors = await probeDatadog();
    console.log(`✓ Datadog answers: ${monitors} monitors in the org`);
    console.log(linearConfigured() ? "✓ Linear tuning tickets configured" : "· Linear tuning tickets not configured (optional)");
    console.log(slackConfigured() ? "✓ Slack digest configured" : "· Slack digest not configured (optional)");
  }
} catch (err) {
  console.error(`✗ ${err instanceof Error ? err.message : err}`);
  failed = true;
}

process.exit(failed ? 1 : 0);
