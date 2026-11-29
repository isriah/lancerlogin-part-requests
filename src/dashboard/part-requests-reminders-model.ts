// What the Reminders tab shows, worked out from what the Worker returned. It imports nothing but the shared model, so the
// plugin's unit tests can run it.
import { formatDateTime, integrationsLabel, type Badge } from "./part-requests-model.ts";

export type ReminderSettings = {
  readonly enabled: boolean; readonly weekdays: readonly number[]; readonly runTime: string; readonly staleMinutes: number; readonly cooldownMinutes: number;
  readonly discordChannelId: string | null; readonly revision: number;
};
export type RunCounts = Readonly<Record<"found" | "reminded" | "marked" | "discordSent" | "discordFailed" | "notionFailed" | "uncertain" | "nobody" | "recent" | "pingSkipped", number>>;
export type RequestLink = { readonly description: string; readonly pageUrl: string };
export type LastRun = {
  readonly runKey: string; readonly kind: string; readonly state: string; readonly errorCode: string | null; readonly truncated: boolean; readonly createdMs: number; readonly finishedMs: number;
  readonly counts: RunCounts; readonly nobody: readonly RequestLink[]; readonly checkPage: readonly RequestLink[];
  readonly pingSkipped: readonly (RequestLink & { readonly people: readonly { readonly name: string; readonly reason: string }[] })[];
  readonly failed: readonly (RequestLink & { readonly step: string; readonly code: string | null })[];
};
export type RemindersView = {
  readonly settings: ReminderSettings;
  /** `reminderColumns`: Created and Reminder sent are matched in Core's column table for the ordering database. */
  readonly core: { readonly connected: boolean; readonly capabilities: { readonly comment: string; readonly update: string }; readonly ordersBound: boolean; readonly reminderColumns: boolean };
  readonly target: { readonly dataSourceName: string | null; readonly verifiedMs: number | null; readonly schemaError: string | null; readonly current: boolean } | null;
  readonly targetVerified: boolean;
  /** Core's people matching: whether it is set up in Core, and how many People rows match a member. */
  readonly people: { readonly setUp: boolean; readonly matched: number };
  readonly problem: string | null; readonly problemMs: number | null; readonly timeZone: string | null; readonly nextRunMs: number | null;
  readonly activeRun: { readonly runKey: string; readonly kind: string; readonly state: string } | null;
  readonly lastRun: LastRun | null;
};
export type PreviewRequest = {
  readonly description: string; readonly pageUrl: string; readonly createdMs: number; readonly skipReason: string | null; readonly pings: number;
  readonly people: readonly { readonly name: string; readonly ping: boolean; readonly reason: string | null }[];
};
export type PreviewResult = { readonly requests: readonly PreviewRequest[]; readonly more: boolean; readonly source: "people" | "fallback"; readonly discordOff: boolean };

export const remindersRoute = "/admin/part-requests/reminders";
export const dayMinutes = 1440;
export const weekdayNames: readonly (readonly [number, string])[] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];

/** "2 days", "1 day" or, for a testing threshold, "90 minutes": the same words the reminder uses. */
export function durationLabel(minutes: number): string {
  if (minutes % dayMinutes === 0) { const days = minutes / dayMinutes; return `${days} ${days === 1 ? "day" : "days"}`; }
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

/** Days typed in the form, as minutes, or undefined when it is not a whole number of days from 1 to 30. */
export function daysToMinutes(text: string): number | undefined {
  const days = Number(text);
  return text.trim() !== "" && Number.isInteger(days) && days >= 1 && days <= 30 ? days * dayMinutes : undefined;
}
/** The days field shows whole days only; a testing threshold in minutes leaves it empty. */
export const minutesToDays = (minutes: number) => minutes % dayMinutes === 0 ? String(minutes / dayMinutes) : "";
export const testingThreshold = (minutes: number) => minutes < dayMinutes;

export const scheduleText = (settings: Pick<ReminderSettings, "weekdays" | "runTime">) =>
  `${weekdayNames.filter(([day]) => settings.weekdays.includes(day)).map(([, name]) => name).join(", ") || "No days"} at ${settings.runTime}`;

/** The tab's pill: what reminders are doing now. */
export function remindersBadge(view: Pick<RemindersView, "settings" | "targetVerified" | "problem" | "activeRun">): Badge {
  if (view.activeRun) return { label: "Sending", tone: "success" };
  if (!view.settings.enabled) return { label: "Off", tone: "neutral" };
  if (!view.targetVerified || view.problem) return { label: "Needs attention", tone: "error" };
  return { label: "On", tone: "success" };
}

const integrations = integrationsLabel;

/** What went wrong in the last run or check, and the fix, in words an Admin can act on. Undefined when nothing did. */
export function reminderProblemText(code: string | null, timeZone?: string, at?: number | null): string | undefined {
  if (!code) return undefined;
  const when = at ? ` (${formatDateTime(at, timeZone)})` : "";
  if (code === "notion_comment_403") return `Notion refused to add a reminder comment${when}. Turn on Insert comments in the connection's Capabilities in Notion's integration settings, then send reminders again.`;
  if (code === "notion_update_403") return `Notion refused to set Reminder sent${when}. Turn on Update content in the connection's Capabilities in Notion's integration settings. Reminders already commented on are not commented on again within the cooldown.`;
  if (code === "notion_comment_404") return `Notion could not find a request to comment on${when}. Check that the ordering database is still shared with Core's Notion connection.`;
  if (code === "schema") return "The ordering database no longer has what reminders need. Fix it in Notion, then check the ordering database again.";
  if (code === "target_changed") return "The ordering database chosen in Core changed. Check it again for reminders.";
  if (code === "time_zone_missing") return "Set the installation's time zone in Settings, so reminders know when 3 PM is.";
  if (code === "time_zone_invalid") return "The installation's time zone is not one reminders recognise. Choose it again in Settings.";
  if (code === "notion_not_connected" || code === "notion_not_configured" || code === "notion_disabled" || code === "notion_unreadable") return `Core's Notion connection is not usable, so reminders stopped. Fix it in ${integrations}.`;
  if (code === "notion_unbound") return "Part Requests has no ordering database chosen in Core, so reminders stopped. Choose it on the Connection tab.";
  if (code === "notion_out_of_scope") return "A request was not in the ordering database chosen in Core, so nothing was sent for it and the run stopped. Check the ordering database again.";
  if (code === "notion_401") return `Notion rejected the token saved in Core. Save a new one in ${integrations}.`;
  if (code === "disabled") return undefined;
  return `The last run stopped before it finished${when}. It is tried again at the next scheduled time.`;
}

export const unpingedText = (reason: string) => reason === "ambiguous" ? "matches more than one member" : reason === "no_discord_id" ? "member has no Discord account linked" : "not matched to a member";
export const skipText = (reason: string | null) => reason === "no_people" ? "Nobody set in Orderer/Recipient" : reason === "recently_reminded" ? "Reminded recently" : "Will be reminded";
export const stepText = (step: string) => step === "comment" ? "Notion comment" : step === "mark" ? "Reminder sent" : "Discord message";

/** The last run in one line. */
export function lastRunSummary(run: LastRun, timeZone?: string): string {
  const when = formatDateTime(run.finishedMs || run.createdMs, timeZone);
  const kind = run.kind === "manual" ? "Sent by an Admin" : "Scheduled run";
  if (run.state === "failed" && run.errorCode === "disabled") return `${kind} on ${when} was stopped when reminders were turned off.`;
  const reminded = `${run.counts.reminded} ${run.counts.reminded === 1 ? "request" : "requests"} reminded`;
  return `${kind} on ${when}: ${run.counts.found ? reminded : "no stale requests"}${run.state === "failed" ? ", then it stopped" : ""}.`;
}

/**
 * Whether reminders are using Core's people matching now, for the line that links to where it is set up. Without matches,
 * pings use each member's default recipient, which may be a mentor rather than the member.
 */
export function peopleMatchingState(people: RemindersView["people"]): string {
  if (people.matched > 0) return `in use, ${people.matched} ${people.matched === 1 ? "person" : "people"} matched`;
  if (people.setUp) return "set up, but nobody is matched yet, so pings use each member's default recipient";
  return "not set up, so pings use each member's default recipient";
}

/** Said under a days field while its value is a testing threshold in minutes, which the days field cannot show. */
export const testingThresholdNote = (minutes: number) => `Using the testing threshold under Advanced: ${durationLabel(minutes)}.`;

/** Where an Admin matches the ordering database's columns, Created and Reminder sent among them. */
export const connectionSectionPath = "/settings/part-requests?section=connection";
/** Shown while Created or Reminder sent is not matched: reminders need both, requests neither. */
export const reminderColumnsNote = "Reminders need the Created (created time) and Reminder sent (date) columns. Match them in the ordering database's column table on the Connection tab, or have Core create them there; requests work without them.";

/** Whether the tab should check the layout by itself: Core reports both reminder columns matched and nothing is checked yet. */
export const shouldAutoCheck = (view: Pick<RemindersView, "core" | "targetVerified">) => view.core.connected && view.core.ordersBound && view.core.reminderColumns && !view.targetVerified;
