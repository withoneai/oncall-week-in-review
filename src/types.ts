/** The Datadog shapes this reviewer reads. Only the fields it uses. */

export interface Monitor {
  id: number;
  name: string;
  type: string;
  query: string;
  message: string;
  tags: string[];
  overallState: string;
  createdAt: string | null;
  modifiedAt: string | null;
}

/**
 * One alert-cycle event from the Datadog events API. Datadog does not
 * reliably expose a monitor id on every event shape, so `monitorId` is set
 * when the event carries one directly and `monitorName` is set instead when
 * it had to be matched from the alert title. Both are kept so the report can
 * say which kind of match it was.
 */
export interface AlertEvent {
  id: string;
  monitorId: number | null;
  monitorName: string | null;
  title: string;
  text: string;
  status: "triggered" | "warn" | "recovered" | "no_data" | "unknown";
  timestamp: string;
  tags: string[];
}

/**
 * One read of the week. In demo mode every field comes from fixtures/ and
 * `capturedAt` is pinned to the moment the recording was taken, so the same
 * week is exactly as noisy as it was that Monday.
 */
export interface Snapshot {
  monitors: Monitor[];
  events: AlertEvent[];
  windowStart: Date;
  capturedAt: Date;
}

/**
 * Everything measurable about one monitor's week, computed in code. The
 * model may cite these numbers; it may not derive new ones.
 */
export interface Signals {
  fireCount: number;
  recoverCount: number;
  flapCycles: number;
  medianMinutesToRecover: number | null;
  stillFiring: boolean;
  isProd: boolean;
}

export type FlagId = "noisy" | "flapping" | "non_prod_page" | "open_incident" | "single_meaningful";

export interface Flag {
  id: FlagId;
  detail: string;
}

/** One monitor's week, with its events, its numbers and its flags. */
export interface MonitorWeek {
  monitorId: number;
  name: string;
  serviceTag: string | null;
  query: string;
  signals: Signals;
  flags: Flag[];
  events: AlertEvent[];
}

export type Tier = "meant_something" | "noise" | "flapping";

export interface TuningTicket {
  title: string;
  body: string;
}

export interface Assessment {
  monitor_id: number;
  tier: Tier;
  headline: string;
  the_case: string;
  cited_flags: string[];
  tuning_ticket: TuningTicket | null;
}

export interface Review {
  summary: string;
  assessments: Assessment[];
}

/** The review after the gate: invented ids dropped, skipped monitors surfaced. */
export interface GatedReview {
  review: Review;
  dropped: string[];
  unassessed: MonitorWeek[];
}

export interface OncallConfig {
  about: string;
  whatCountsAsSignal: string;
  howToWriteTicket: string;
}
