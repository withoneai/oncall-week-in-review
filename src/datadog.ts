import { connections, oneClient } from "./config.js";
import type { AlertEvent, Monitor } from "./types.js";

/**
 * Datadog has no typed module in the One SDK yet, so both calls go through
 * `runRaw`: the same auth, retries and base-URL handling as a typed action,
 * built from the action id in the One Datadog knowledge base instead of a
 * generated function. https://www.withone.ai/knowledge/datadog has the full
 * catalog if you need a third call.
 */

const LIST_MONITORS_ACTION = "conn_mod_def::GJ2OMHuHjME::a8snu3p6Qdi0kQX9UooStw"; // GET /api/v1/monitor
const LIST_EVENTS_ACTION = "conn_mod_def::GJ2NmMFOVAo::XELr_HCBQmCbqiYw9OBRbA"; // GET /api/v2/events

function dd() {
  return oneClient().connection(connections.datadog());
}

interface RawMonitor {
  id: number;
  name: string;
  type: string;
  query: string;
  message?: string;
  tags?: string[];
  overall_state?: string;
  created?: string;
  modified?: string;
}

export async function readMonitors(): Promise<Monitor[]> {
  const res = await dd().runRaw({
    systemId: LIST_MONITORS_ACTION,
    method: "GET",
    path: "/api/v1/monitor",
    query: { group_states: "all" },
  });
  const raw = (res.data as unknown as RawMonitor[] | undefined) ?? [];
  return raw.map((m) => ({
    id: m.id,
    name: m.name,
    type: m.type,
    query: m.query,
    message: m.message ?? "",
    tags: m.tags ?? [],
    overallState: m.overall_state ?? "Unknown",
    createdAt: m.created ?? null,
    modifiedAt: m.modified ?? null,
  }));
}

interface RawEventAttributes {
  title?: string;
  message?: string;
  text?: string;
  timestamp?: string | number;
  tags?: string[];
  monitor?: { id?: number; name?: string };
}

interface RawEvent {
  id: string;
  attributes?: RawEventAttributes;
}

/** `alert_type:*` is how Datadog tags a monitor notification event's kind. */
function statusFromTags(tags: string[]): AlertEvent["status"] {
  const tag = tags.find((t) => t.startsWith("alert_type:"))?.split(":")[1];
  if (tag === "error") return "triggered";
  if (tag === "warning") return "warn";
  if (tag === "success") return "recovered";
  if (tag === "no_data") return "no_data";
  return "unknown";
}

/**
 * Monitor alert titles are formatted "[Triggered] <monitor name>" or
 * "[Recovered] <monitor name>" by Datadog itself, so when an event carries no
 * `monitor.id` the monitor name inside the title is the fallback match. It is
 * looked up against the known monitor list rather than trusted blind, so a
 * title that happens to contain another monitor's name as a substring cannot
 * misattribute an event silently.
 */
function matchMonitorByTitle(title: string, monitors: Monitor[]): Monitor | null {
  const candidates = monitors.filter((m) => m.name && title.includes(m.name));
  if (candidates.length !== 1) return null;
  return candidates[0] ?? null;
}

function toIso(timestamp: string | number | undefined): string {
  if (timestamp === undefined) return new Date(0).toISOString();
  if (typeof timestamp === "number") {
    // Datadog v1 timestamps are seconds; anything below year-2001-in-ms is seconds.
    const ms = timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp;
    return new Date(ms).toISOString();
  }
  const parsed = new Date(timestamp);
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString();
}

/**
 * Alert events in the window, newest first. One page (up to 1000, Datadog's
 * per-page ceiling for this endpoint); a week of paging alerts fits in one
 * page for any team whose rotation is not already on fire. Add cursor paging
 * on `page[cursor]` before trusting the count for a very noisy org.
 */
export async function readAlertEvents(
  windowStart: Date,
  now: Date,
  monitors: Monitor[],
): Promise<AlertEvent[]> {
  const res = await dd().runRaw({
    systemId: LIST_EVENTS_ACTION,
    method: "GET",
    path: "/api/v2/events",
    query: {
      "filter[query]": "sources:alert",
      "filter[from]": String(windowStart.getTime()),
      "filter[to]": String(now.getTime()),
      sort: "-timestamp",
      "page[limit]": 1000,
    },
  });
  const raw = (res.data as { data?: RawEvent[] } | undefined)?.data ?? [];

  return raw.map((event) => {
    const attrs = event.attributes ?? {};
    const tags = attrs.tags ?? [];
    const title = attrs.title ?? attrs.message ?? "";
    const byId = attrs.monitor?.id ? monitors.find((m) => m.id === attrs.monitor?.id) : undefined;
    const byTitle = byId ? null : matchMonitorByTitle(title, monitors);
    return {
      id: event.id,
      monitorId: byId?.id ?? attrs.monitor?.id ?? null,
      monitorName: byId?.name ?? byTitle?.name ?? attrs.monitor?.name ?? null,
      title,
      text: attrs.text ?? attrs.message ?? "",
      status: statusFromTags(tags),
      timestamp: toIso(attrs.timestamp),
      tags,
    } satisfies AlertEvent;
  });
}

/** A cheap liveness probe for `npm run check`: one page of monitors. */
export async function probeDatadog(): Promise<number> {
  const monitors = await readMonitors();
  return monitors.length;
}
