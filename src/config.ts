import "dotenv/config";
import { readFileSync } from "node:fs";
import { One } from "@withone/sdk";
import type { OncallConfig } from "./types.js";

/**
 * Demo mode replays a recorded read of a fictional on-call week from
 * fixtures/. It turns on two ways: explicitly with --demo, or implicitly
 * when the keys are absent. The implicit fallback is what makes a fresh
 * clone runnable with zero configuration: the same pipeline runs, only the
 * Datadog reads and the Claude call come off disk instead of the wire.
 */
const KEYS_PRESENT = Boolean(
  process.env.ONE_SECRET && process.env.ANTHROPIC_API_KEY && process.env.ONE_CONNECTION_DATADOG,
);

export const DEMO = process.argv.includes("--demo") || !KEYS_PRESENT;
export const DEMO_REASON = process.argv.includes("--demo")
  ? "--demo"
  : KEYS_PRESENT
    ? ""
    : "no keys in the environment";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
    console.error("Or run `npm start -- --demo` to replay the recorded week, no keys needed.");
    process.exit(1);
  }
  return value;
}

let client: One | undefined;
export function oneClient(): One {
  client ??= new One(required("ONE_SECRET"));
  return client;
}

export const connections = {
  datadog: () => required("ONE_CONNECTION_DATADOG"),
  linear: () => required("ONE_CONNECTION_LINEAR"),
  slack: () => required("ONE_CONNECTION_SLACK"),
};

/** Linear tuning tickets are an optional output: configured means both halves set. */
export const linearConfigured = () =>
  Boolean(process.env.ONE_CONNECTION_LINEAR && process.env.LINEAR_TEAM_KEY);
export const linearTeamKey = () => required("LINEAR_TEAM_KEY");

/** Slack is an optional output: configured means both halves set. */
export const slackConfigured = () =>
  Boolean(process.env.ONE_CONNECTION_SLACK && process.env.SLACK_CHANNEL);
export const slackChannel = () => required("SLACK_CHANNEL");

export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-opus-5";

function numberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    console.error(`${name} must be a non-negative number, not "${raw}".`);
    process.exit(1);
  }
  return value;
}

/**
 * The thresholds. Deliberately code-side, not in config/oncall.md: the split
 * this repo commits to is that MEASUREMENT is deterministic and JUDGMENT is
 * the model's. How many times a monitor fired before it counts as noisy is a
 * number. Whether a particular monitor's forty fires actually mattered is not.
 */
export const thresholds = {
  windowDays: numberEnv("WINDOW_DAYS", 7),
  noiseThreshold: numberEnv("NOISE_THRESHOLD", 8),
  flapThreshold: numberEnv("FLAP_THRESHOLD", 3),
};

export function loadFixture(relPath: string): unknown {
  const url = new URL(`../fixtures/${relPath}`, import.meta.url);
  try {
    return JSON.parse(readFileSync(url, "utf8"));
  } catch {
    throw new Error(`No fixture at fixtures/${relPath}.`);
  }
}

/**
 * config/oncall.md, parsed deterministically: three required ## sections.
 * The model reads the text verbatim; nothing else interprets it.
 */
export function loadOncallConfig(): OncallConfig {
  const raw = readFileSync(new URL("../config/oncall.md", import.meta.url), "utf8");
  const section = (heading: string): string => {
    const match = raw.match(new RegExp(`^## ${heading}\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "m"));
    if (!match?.[1]) {
      throw new Error(`config/oncall.md is missing the "## ${heading}" section.`);
    }
    return match[1].trim();
  };
  return {
    about: section("About the on-call rotation"),
    whatCountsAsSignal: section("What actually counts as signal here"),
    howToWriteTicket: section("How to write the tuning ticket"),
  };
}
