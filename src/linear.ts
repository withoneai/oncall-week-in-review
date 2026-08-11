import * as linear from "@withone/sdk/linear";
import { connections, linearTeamKey, oneClient } from "./config.js";
import type { Assessment, MonitorWeek } from "./types.js";

/**
 * One ticket per noisy or flapping monitor, filed in the team named by
 * `LINEAR_TEAM_KEY`. Every title carries a stable `[Datadog #<id>]` token so
 * a rerun can find its own prior tickets and skip them instead of filing the
 * same tuning ticket twice.
 */

function gql() {
  return oneClient().connection(connections.linear());
}

interface Team {
  id: string;
  key: string;
  name: string;
}

async function findTeam(): Promise<Team> {
  const wantedKey = linearTeamKey();
  const res = await gql().run(
    linear.listAccessibleTeams({
      body: {
        query: `query Teams { teams(first: 100) { nodes { id key name } } }`,
      },
    }),
  );
  const teams = (res.data as { data?: { teams?: { nodes?: Team[] } } })?.data?.teams?.nodes ?? [];
  const team = teams.find((t) => t.key.toUpperCase() === wantedKey.toUpperCase());
  if (!team) {
    throw new Error(
      `LINEAR_TEAM_KEY is "${wantedKey}" but no accessible team has that key. ` +
        `Teams this connection can see: ${teams.map((t) => t.key).join(", ") || "(none)"}.`,
    );
  }
  return team;
}

function ticketToken(monitorId: number): string {
  return `[Datadog #${monitorId}]`;
}

async function alreadyFiled(teamId: string, monitorId: number): Promise<boolean> {
  const token = ticketToken(monitorId);
  // The generated `IssueFilter` type omits `title` (a real IssueFilter field
  // the io_schema snapshot missed), so the filter is built loosely typed and
  // handed to the same typed action rather than reaching for runRaw.
  const filter: unknown = {
    team: { id: { eq: teamId } },
    title: { contains: token },
  };
  const res = await gql().run(
    linear.listIssues({
      body: {
        query: `query Existing($filter: IssueFilter) {
          issues(filter: $filter, first: 1) { nodes { id } }
        }`,
        variables: { filter } as never,
      },
    }),
  );
  const nodes = (res.data as { data?: { issues?: { nodes?: unknown[] } } })?.data?.issues?.nodes ?? [];
  return nodes.length > 0;
}

async function createTicket(teamId: string, week: MonitorWeek, assessment: Assessment): Promise<string> {
  const ticket = assessment.tuning_ticket;
  if (!ticket) throw new Error(`No tuning ticket on the assessment for monitor ${week.monitorId}.`);
  const title = `${ticketToken(week.monitorId)} ${ticket.title}`;
  const description = [
    ticket.body,
    "",
    "---",
    `Monitor: ${week.name}${week.serviceTag ? ` (service:${week.serviceTag})` : ""}`,
    `Fired ${week.signals.fireCount}x this week, ${week.signals.flapCycles} flap cycle(s).`,
    `Query: \`${week.query}\``,
    "",
    "Filed by [oncall-week-in-review](https://github.com/withoneai/oncall-week-in-review).",
  ].join("\n");

  // Same gap as above: `title` is a real IssueCreateInput field the
  // generated type omits.
  const input: unknown = { teamId, title, description };
  const res = await gql().run(
    linear.createIssue({
      body: {
        query: `mutation Create($input: IssueCreateInput!) {
          issueCreate(input: $input) { success issue { id identifier url } }
        }`,
        variables: { input } as never,
      },
    }),
  );
  const payload = (res.data as { data?: { issueCreate?: { success?: boolean; issue?: { identifier?: string; url?: string } } } })
    ?.data?.issueCreate;
  if (!payload?.success || !payload.issue) {
    throw new Error(`Linear rejected the ticket for monitor ${week.monitorId}.`);
  }
  return payload.issue.url ?? payload.issue.identifier ?? "";
}

export interface FiledTicket {
  monitorId: number;
  monitorName: string;
  url: string;
}

export interface TicketRunResult {
  filed: FiledTicket[];
  skippedAlreadyFiled: string[];
}

export async function fileTuningTickets(
  weeks: MonitorWeek[],
  assessments: Assessment[],
): Promise<TicketRunResult> {
  const team = await findTeam();
  const byMonitor = new Map(weeks.map((w) => [w.monitorId, w]));
  const filed: FiledTicket[] = [];
  const skippedAlreadyFiled: string[] = [];

  for (const assessment of assessments) {
    if (!assessment.tuning_ticket) continue;
    const week = byMonitor.get(assessment.monitor_id);
    if (!week) continue;

    if (await alreadyFiled(team.id, week.monitorId)) {
      skippedAlreadyFiled.push(week.name);
      continue;
    }
    const url = await createTicket(team.id, week, assessment);
    filed.push({ monitorId: week.monitorId, monitorName: week.name, url });
  }

  return { filed, skippedAlreadyFiled };
}
