import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { CLAUDE_MODEL, DEMO, loadFixture } from "./config.js";
import type { GatedReview, MonitorWeek, OncallConfig, Review } from "./types.js";

/**
 * The judgment half. Detection already happened in measure.ts; this file
 * asks for the thing a count cannot produce: was this monitor's week a real
 * problem, noise, or a monitor that needs tuning, and if it needs tuning,
 * what should the ticket say.
 */

const TicketSchema = z.object({
  title: z.string().min(5),
  body: z.string().min(20),
});

const ReviewSchema = z.object({
  summary: z.string().min(20),
  assessments: z.array(
    z.object({
      monitor_id: z.number(),
      tier: z.enum(["meant_something", "noise", "flapping"]),
      headline: z.string().min(5),
      the_case: z.string().min(20),
      cited_flags: z.array(z.string()),
      tuning_ticket: TicketSchema.nullable(),
    }),
  ),
});

const TOOL = {
  name: "file_oncall_review",
  description: "Tier every monitor that fired this week and write a tuning ticket for the ones that need one.",
  input_schema: {
    type: "object" as const,
    properties: {
      summary: {
        type: "string",
        description:
          "Two or three sentences on the week as a whole: how much of the noise was real, how much needs tuning. Use only the figures provided.",
      },
      assessments: {
        type: "array",
        description: "One entry per monitor id. Every monitor gets a tier; none may be skipped.",
        items: {
          type: "object",
          properties: {
            monitor_id: {
              type: "number",
              description: "An id from the monitors list. Never an id you construct.",
            },
            tier: {
              type: "string",
              enum: ["meant_something", "noise", "flapping"],
              description:
                "meant_something: a real signal this week, whether or not it's still open. noise: fired a lot but never meant anything, needs tuning. flapping: alternates alert/recover on its own, needs tuning.",
            },
            headline: {
              type: "string",
              description: "The verdict in one short phrase. No more than 12 words.",
            },
            the_case: {
              type: "string",
              description:
                "The written argument, two to four sentences. Quote the numbers from the signals and flags. Say what you do not know rather than filling it in.",
            },
            cited_flags: {
              type: "array",
              items: { type: "string" },
              description: "The flag ids this case rests on. Only ids present on that monitor.",
            },
            tuning_ticket: {
              type: ["object", "null"],
              description: "Required (non-null) when tier is noise or flapping. Null when tier is meant_something.",
              properties: {
                title: { type: "string", description: "Short, names the monitor and the fix, e.g. \"Widen eval window on api-p99-latency\"." },
                body: {
                  type: "string",
                  description:
                    "The ticket body: the number that made this noisy, the specific fix (a threshold value, an eval window, a no-data grace period, or move to synthetic), and why, grounded in this monitor's own query.",
                },
              },
              required: ["title", "body"],
            },
          },
          required: ["monitor_id", "tier", "headline", "the_case", "cited_flags", "tuning_ticket"],
        },
      },
    },
    required: ["summary", "assessments"],
  },
};

/** What the model sees. Compact on purpose: numbers, flags, no prose. */
function brief(weeks: MonitorWeek[]) {
  return weeks.map((w) => ({
    monitor_id: w.monitorId,
    name: w.name,
    service: w.serviceTag,
    query: w.query,
    fire_count: w.signals.fireCount,
    recover_count: w.signals.recoverCount,
    flap_cycles: w.signals.flapCycles,
    median_minutes_to_recover: w.signals.medianMinutesToRecover,
    still_firing: w.signals.stillFiring,
    is_prod: w.signals.isProd,
    flags: w.flags.map((f) => `${f.id}: ${f.detail}`),
  }));
}

async function fromClaude(config: OncallConfig, weeks: MonitorWeek[]): Promise<unknown> {
  const client = new Anthropic();
  const res = await client.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 6000,
    tools: [TOOL],
    tool_choice: { type: "tool", name: TOOL.name },
    messages: [
      {
        role: "user",
        content: [
          "You are reviewing the on-call week for an infrastructure team. The",
          "measurement is already done: every monitor below arrives with its",
          "fire count, recovery pattern and flags that fired on thresholds.",
          "Your job is the verdict and, where it needs one, the tuning ticket.",
          "",
          "About the rotation:",
          config.about,
          "",
          "What actually counts as signal here:",
          config.whatCountsAsSignal,
          "",
          "How to write the tuning ticket:",
          config.howToWriteTicket,
          "",
          "The monitors that fired this week, each with an id you must cite back exactly:",
          JSON.stringify(brief(weeks), null, 2),
          "",
          "Return one assessment per monitor id, no more and no fewer. Quote the",
          "numbers you were given; do not compute new ones and do not invent a",
          "fact about a monitor that is not in its signals, flags or query. A",
          "week where everything is noise is as useless as one where everything",
          "mattered, so tier against what this rotation's own rules say counts,",
          "not against a general sense that alerts are bad.",
        ].join("\n"),
      },
    ],
  });

  const block = res.content.find((c) => c.type === "tool_use");
  if (!block || block.type !== "tool_use") {
    throw new Error("Claude returned no review.");
  }
  return block.input;
}

/**
 * The gate, in code, after the model. An assessment citing a monitor id the
 * Datadog read never produced is the model inventing a monitor, so it is
 * dropped and named. A monitor the model returned nothing for would
 * otherwise vanish, so it is surfaced as unassessed. A cited flag id that
 * never fired on that monitor is stripped, and a tuning ticket attached to a
 * "meant_something" verdict is dropped, because the whole promise of the
 * ticket is that it only fires when the model actually flagged noise.
 */
export function gate(review: Review, weeks: MonitorWeek[]): GatedReview {
  const known = new Map(weeks.map((w) => [w.monitorId, w]));
  const seen = new Set<number>();
  const dropped: string[] = [];

  const assessments = review.assessments.flatMap((assessment) => {
    const week = known.get(assessment.monitor_id);
    if (!week) {
      dropped.push(`${assessment.monitor_id}: ${assessment.headline}`);
      return [];
    }
    seen.add(assessment.monitor_id);
    const real = new Set(week.flags.map((f) => f.id));
    return [
      {
        ...assessment,
        cited_flags: assessment.cited_flags.filter((f) => real.has(f as never)),
        tuning_ticket: assessment.tier === "meant_something" ? null : assessment.tuning_ticket,
      },
    ];
  });

  return {
    review: { ...review, assessments },
    dropped,
    unassessed: weeks.filter((w) => !seen.has(w.monitorId)),
  };
}

/**
 * In demo mode the recorded tool call is read from fixtures/review.json. It
 * still goes through the same schema validation and the same gate as a live
 * Claude response: the recording replaces the wire, never the code.
 */
export async function assess(config: OncallConfig, weeks: MonitorWeek[]): Promise<GatedReview> {
  const raw = DEMO ? loadFixture("review.json") : await fromClaude(config, weeks);
  const review = ReviewSchema.parse(raw) satisfies Review;
  return gate(review, weeks);
}
