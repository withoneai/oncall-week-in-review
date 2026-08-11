import { DEMO, loadFixture, thresholds } from "./config.js";
import { readAlertEvents, readMonitors } from "./datadog.js";
import type { AlertEvent, Monitor, Snapshot } from "./types.js";

/**
 * One read of the week. Live, that is two Datadog calls: the monitor list,
 * then alert events over the window, matched back to their monitor. In demo
 * mode both come from fixtures/ with the clock pinned to the capture, so the
 * same week is exactly as noisy as it was that Monday.
 */

interface Recording {
  captured_at: string;
  note?: string;
  monitors: Monitor[];
  events: AlertEvent[];
}

function fromRecording(): Snapshot {
  const rec = loadFixture("week.json") as Recording;
  const capturedAt = new Date(rec.captured_at);
  return {
    monitors: rec.monitors,
    events: rec.events,
    windowStart: new Date(capturedAt.getTime() - thresholds.windowDays * 24 * 60 * 60 * 1000),
    capturedAt,
  };
}

export async function readWeek(): Promise<Snapshot> {
  if (DEMO) return fromRecording();

  const capturedAt = new Date();
  const windowStart = new Date(capturedAt.getTime() - thresholds.windowDays * 24 * 60 * 60 * 1000);
  const monitors = await readMonitors();
  const events = await readAlertEvents(windowStart, capturedAt, monitors);
  return { monitors, events, windowStart, capturedAt };
}
