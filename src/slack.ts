import * as slack from "@withone/sdk/slack";
import { connections, oneClient, slackChannel } from "./config.js";

/**
 * The channel gets the short digest; the full written review with every
 * ticket stays in reports/. Slack splits messages over 4,000 characters, and
 * one readable message beats three broken ones.
 */
const SLACK_LIMIT = 3800;

export async function postDigest(text: string): Promise<void> {
  const body = text.length > SLACK_LIMIT ? `${text.slice(0, SLACK_LIMIT - 1)}…` : text;
  const res = await oneClient()
    .connection(connections.slack())
    .run(slack.sendMessageChannelChatPostmessage({ body: { channel: slackChannel(), text: body } }));
  const data = res.data as { ok?: boolean; error?: string };
  if (data?.ok === false) {
    throw new Error(`Slack rejected the message: ${data.error}`);
  }
}
