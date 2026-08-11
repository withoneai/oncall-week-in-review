import { thresholds } from "./config.js";
import type { AlertEvent, Flag, Monitor, MonitorWeek, Signals } from "./types.js";

/**
 * Detection, not judgment. Every number here comes from counting and timing
 * events; nothing in this file decides whether a monitor's week was fine.
 */

function serviceTag(tags: string[]): string | null {
  const tag = tags.find((t) => t.startsWith("service:"));
  return tag ? tag.split(":").slice(1).join(":") : null;
}

function isProdTagged(tags: string[]): boolean {
  return tags.includes("env:prod") || tags.some((t) => t === "env:production");
}

function minutesBetween(a: string, b: string): number {
  return Math.abs(new Date(b).getTime() - new Date(a).getTime()) / 60_000;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? null) : ((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function computeSignals(monitor: Monitor, events: AlertEvent[]): Signals {
  const ordered = [...events].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const fires = ordered.filter((e) => e.status === "triggered" || e.status === "warn");
  const recoveries = ordered.filter((e) => e.status === "recovered");

  let flapCycles = 0;
  const recoverGaps: number[] = [];
  let openFireAt: string | null = null;
  for (const event of ordered) {
    if (event.status === "triggered" || event.status === "warn") {
      openFireAt ??= event.timestamp;
    } else if (event.status === "recovered" && openFireAt) {
      recoverGaps.push(minutesBetween(openFireAt, event.timestamp));
      flapCycles++;
      openFireAt = null;
    }
  }

  return {
    fireCount: fires.length,
    recoverCount: recoveries.length,
    flapCycles,
    medianMinutesToRecover: median(recoverGaps),
    stillFiring: monitor.overallState === "Alert" || monitor.overallState === "Warn",
    isProd: isProdTagged(monitor.tags),
  };
}

function computeFlags(signals: Signals): Flag[] {
  const flags: Flag[] = [];

  if (signals.fireCount >= thresholds.noiseThreshold) {
    flags.push({ id: "noisy", detail: `fired ${signals.fireCount} times this week` });
  }
  if (signals.flapCycles >= thresholds.flapThreshold) {
    const recover = signals.medianMinutesToRecover;
    flags.push({
      id: "flapping",
      detail:
        `${signals.flapCycles} alert-then-recover cycles` +
        (recover !== null ? `, median ${Math.round(recover)}m to recover` : ""),
    });
  }
  if (!signals.isProd && signals.fireCount > 0) {
    flags.push({ id: "non_prod_page", detail: "paged on-call outside env:prod" });
  }
  if (signals.stillFiring) {
    flags.push({ id: "open_incident", detail: "still in Alert/Warn as of this capture" });
  }
  if (
    signals.fireCount > 0 &&
    signals.fireCount < thresholds.noiseThreshold &&
    signals.flapCycles < thresholds.flapThreshold
  ) {
    flags.push({ id: "single_meaningful", detail: `fired ${signals.fireCount} time${signals.fireCount === 1 ? "" : "s"}, no flap pattern` });
  }

  return flags;
}

/** One entry per monitor that fired at least once in the window. */
export function measure(monitors: Monitor[], events: AlertEvent[]): MonitorWeek[] {
  const byMonitor = new Map<number, AlertEvent[]>();
  for (const event of events) {
    if (event.monitorId === null) continue;
    const list = byMonitor.get(event.monitorId) ?? [];
    list.push(event);
    byMonitor.set(event.monitorId, list);
  }

  const weeks: MonitorWeek[] = [];
  for (const [monitorId, monitorEvents] of byMonitor) {
    const monitor = monitors.find((m) => m.id === monitorId);
    if (!monitor) continue;
    const signals = computeSignals(monitor, monitorEvents);
    if (signals.fireCount === 0 && signals.recoverCount === 0) continue;
    weeks.push({
      monitorId,
      name: monitor.name,
      serviceTag: serviceTag(monitor.tags),
      query: monitor.query,
      signals,
      flags: computeFlags(signals),
      events: monitorEvents,
    });
  }

  return weeks.sort((a, b) => b.signals.fireCount - a.signals.fireCount);
}

export function unattributedCount(events: AlertEvent[]): number {
  return events.filter((e) => e.monitorId === null).length;
}
