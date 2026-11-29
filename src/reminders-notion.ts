// Notion for stale-request reminders, through Core's shared connection (`services.notion`). Reminders use one binding:
// `orders`, the ordering database students send requests to (queried for stale requests, commented on, and "Reminder sent"
// set). Who each Notion person is comes from Core's people matching, not from Notion (see reminders.ts). This plugin never
// sees the token and never names a database: Core supplies both from the binding an Admin chose, and refuses a page outside it.
// The columns reminders need are matched in Core's table with the rest of the ordering database's (SDK 1.12.0); Created and
// Reminder sent are optional there, since only reminders need them, so reminders refuse to run until both are matched.
import type { NotionColumnsCheck, NotionService } from "@lancerlogin/module-sdk/api";
import { AppError, checkOrdersColumns, columnLabel, columnMessages, decodedId, matchedProperty, notionFailure, ordersBinding, reminderColumnIds, reminderOnlyFields, validPageUrl, type Choice, type PropertyMapping, type SavedLayouts } from "./notion.ts";

type Json = Record<string, any>;

/** The four status options reminders need, as the ordering database spells them. */
export type ReminderStatuses = { readonly incomplete: string; readonly normal: string; readonly rush: string; readonly slow: string };
export type ReminderField = "description" | "status" | "people" | "created" | "reminderSent";
export type ReminderSchema = {
  readonly dataSourceId: string; readonly databaseId: string; readonly dataSourceName?: string;
  readonly properties: Readonly<Record<ReminderField, PropertyMapping>>; readonly statuses: ReminderStatuses;
};
const reminderColumns: Readonly<Record<ReminderField, string>> = reminderColumnIds;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (value: unknown): value is string => typeof value === "string" && uuidPattern.test(value);

const sourceTitle = (source: Json): string => Array.isArray(source.title) ? source.title.map((part: Json) => String(part?.plain_text ?? "")).join("") : "";

/** The option for one status group: "RUSH Request" before "RUSH", and undefined when the database has neither. */
export function statusOption(options: readonly Choice[] | undefined, group: keyof ReminderStatuses): string | undefined {
  const matches = (options ?? []).filter((option) => new RegExp(`^${group}(?: request)?$`, "i").test(option.name.trim()));
  return (matches.find((option) => / request$/i.test(option.name.trim())) ?? matches[0])?.name;
}

/**
 * The ordering database's layout as reminders need it, from Core's column check. A problem Core reports on a column reminders
 * use stops them, in Core's words, as does Created or Reminder sent left unmatched. A problem only requests care about (a
 * vendor option, say) does not. NORMAL Request and Incomplete Request are the options matched in Core's table, under their
 * names in Notion now; RUSH and SLOW are found by name, since requests never write them.
 */
export function reminderSchemaFromColumns(check: NotionColumnsCheck, databaseId: string, listedName?: string): ReminderSchema {
  const problems = columnMessages(check, Object.values(reminderColumns));
  if (problems.length) throw new AppError(`${problems.join(" ")} Reminders do not run until it is fixed on the Connection tab.`, "schema");
  const unmatched = reminderOnlyFields.filter((column) => !check.matches[column]).map(columnLabel);
  if (unmatched.length) throw new AppError(`Match the ${unmatched.join(" and ")} column${unmatched.length > 1 ? "s" : ""} of the ordering database on the Connection tab. Reminders need ${unmatched.length > 1 ? "them" : "it"}, so they do not run without ${unmatched.length > 1 ? "them" : "it"}.`, "schema");
  const properties = {} as Record<ReminderField, PropertyMapping>;
  for (const [field, column] of Object.entries(reminderColumns) as [ReminderField, string][]) {
    const property = matchedProperty(check, column);
    if (!property) throw new AppError(`Match the ${columnLabel(column)} column of the ordering database on the Connection tab. Reminders need it, so they do not run without it.`, "schema");
    properties[field] = property;
  }
  const status = properties.status;
  const matchedName = (id: string) => status.options?.find((option) => option.id === status.matched?.[id])?.name;
  const labels = { incomplete: "Incomplete Request", normal: "NORMAL Request", rush: "RUSH Request", slow: "SLOW Request" } as const;
  const statuses = {} as Record<keyof ReminderStatuses, string>;
  for (const [group, label] of Object.entries(labels) as [keyof ReminderStatuses, string][]) {
    const name = (group === "incomplete" || group === "normal" ? matchedName(group) : undefined) ?? statusOption(status.options, group);
    if (!name) throw new AppError(`Add or restore the "${label}" status in Notion. Reminders need it, so they do not run without it.`, "schema");
    statuses[group] = name;
  }
  const source = check.source as Json;
  const name = (listedName || sourceTitle(source) || "").trim().slice(0, 200);
  return { dataSourceId: String(source.id), databaseId, ...(name ? { dataSourceName: name } : {}), properties, statuses };
}

/** A row's property by the mapped ID. Rows report IDs encoded where data sources report them plain, so compare decoded. */
export function rowProperty(row: Json, mapping: PropertyMapping): Json | undefined {
  const id = decodedId(mapping.id);
  return (Object.values(row?.properties ?? {}) as Json[]).find((item) => decodedId(item?.id) === id);
}

const plainText = (parts: unknown) => Array.isArray(parts) ? parts.map((part: Json) => String(part?.plain_text ?? part?.text?.content ?? "")).join("") : "";

/** The people on a row's people property, bots left out. Only IDs: names Notion sent are dropped here. */
export const rowPeople = (row: Json, mapping: PropertyMapping): string[] =>
  [...new Set(((rowProperty(row, mapping)?.people ?? []) as Json[]).filter((user) => user?.id && user.type !== "bot" && user.object !== "bot").map((user) => String(user.id)))];

export type StaleRow = { readonly pageId: string; readonly pageUrl: string; readonly description: string; readonly people: readonly string[]; readonly status: string; readonly createdMs: number; readonly reminderSentMs: number | null };

/** What reminders need from a row, or undefined when it is not a readable page. */
export function staleRow(row: Json, schema: ReminderSchema): StaleRow | undefined {
  const pageId = String(row?.id ?? "");
  const pageUrl = validPageUrl(row?.url);
  if (!isUuid(pageId) || !pageUrl) return undefined;
  const status = rowProperty(row, schema.properties.status);
  const created = rowProperty(row, schema.properties.created);
  const sent = rowProperty(row, schema.properties.reminderSent);
  const createdMs = Date.parse(String(created?.created_time ?? row?.created_time ?? ""));
  const sentMs = sent?.date?.start ? Date.parse(String(sent.date.start)) : NaN;
  return {
    pageId, pageUrl, description: plainText(rowProperty(row, schema.properties.description)?.title).replace(/\s+/g, " ").trim().slice(0, 200),
    people: rowPeople(row, schema.properties.people), status: String(status?.[status?.type]?.name ?? ""),
    createdMs: Number.isFinite(createdMs) ? createdMs : Number.NaN, reminderSentMs: Number.isFinite(sentMs) ? sentMs : null,
  };
}

/** Mentions beyond this are left out of a comment; Discord allows 100, and nobody names this many on one request. */
export const maximumMentions = 20;

/** A comment's rich text: a user mention and a space for each person, then the text. Nothing else goes to Notion. */
export function commentRichText(userIds: readonly string[], text: string): Json[] {
  const mentions = userIds.slice(0, maximumMentions).flatMap((id) => [{ type: "mention", mention: { type: "user", user: { id } } }, { type: "text", text: { content: " " } }]);
  return [...mentions, { type: "text", text: { content: text.slice(0, 1900) } }];
}

/** The only properties "Reminder sent" is ever set with: that one date property, nothing else on the page. */
export function reminderSentProperties(propertyId: string, start: string): Json {
  if (typeof propertyId !== "string" || !propertyId || Number.isNaN(Date.parse(start))) throw new AppError("Unsupported Notion operation.");
  return { [propertyId]: { date: { start } } };
}

/**
 * The Notion calls reminders make, through Core. Each method is one call of `services.notion`; Core adds a read of the page
 * before a comment or an update unless it returned that page earlier in the same invocation (the page-in-database check).
 * `calls` counts the requests those may cost, so a job can stop before Core's per-invocation cap.
 */
export class RemindersNotion {
  readonly #notion: NotionService;
  calls = 0;
  constructor(notion: NotionService) { this.#notion = notion; }

  async #call<T>(cost: number, work: () => Promise<T>): Promise<T> {
    this.calls += cost;
    try { return await work(); }
    catch (error) { throw notionFailure(this.#notion, error) ?? error; }
  }

  /**
   * The ordering database's layout as reminders need it, from Core's column check (one request). `saved` gives the layouts
   * Part Requests recorded before, for Core's first check, so a column renamed since then stays matched.
   */
  async readReminderSchema(saved?: () => Promise<SavedLayouts>): Promise<ReminderSchema> {
    const bound = await this.#call(0, () => this.#notion.binding(ordersBinding));
    if (!bound) throw new AppError("An Admin has not chosen the ordering database for Part Requests yet.", "notion_unbound");
    const check = await this.#call(1, () => checkOrdersColumns(this.#notion, bound, saved));
    return reminderSchemaFromColumns(check, bound.databaseId, bound.name);
  }

  /**
   * One page of Incomplete Requests created before `staleBefore` whose "Reminder sent" is empty or before `cooldownBefore`,
   * oldest first. The caller checks every row again, since a filter that Notion read differently must not send a reminder.
   */
  async staleRequestsPage(schema: ReminderSchema, staleBefore: string, cooldownBefore: string, pageSize: number, cursor?: string): Promise<{ readonly rows: readonly Json[]; readonly next?: string }> {
    const { status, created, reminderSent } = schema.properties;
    const page = await this.#call(1, () => this.#notion.query(ordersBinding, {
      pageSize, ...(cursor ? { cursor } : {}),
      filter: { and: [
        { property: status.id, [status.type]: { equals: schema.statuses.incomplete } },
        { property: created.id, created_time: { before: staleBefore } },
        { or: [{ property: reminderSent.id, date: { is_empty: true } }, { property: reminderSent.id, date: { before: cooldownBefore } }] },
      ] },
      sorts: [{ timestamp: "created_time", direction: "ascending" }],
    }));
    if (!Array.isArray(page.results)) throw new AppError("Notion returned an unreadable response.", "notion_response");
    return { rows: page.results, ...(page.nextCursor ? { next: page.nextCursor } : {}) };
  }

  /**
   * A comment on a request: a mention of each person, then the text. Nothing from Notion's reply is kept. Like creating a
   * page, an answer that does not confirm it is an uncertain AppError, and such a comment is never sent again automatically.
   */
  async createComment(pageId: string, userIds: readonly string[], text: string): Promise<void> {
    if (!isUuid(pageId)) throw new AppError("Unsupported Notion operation.");
    await this.#call(2, () => this.#notion.createComment(ordersBinding, pageId, { richText: commentRichText(userIds, text) }));
  }

  /** Set "Reminder sent" on one request. The properties are exactly that one date (reminderSentProperties). */
  async setReminderSent(pageId: string, propertyId: string, start: string): Promise<void> {
    if (!isUuid(pageId)) throw new AppError("Unsupported Notion operation.");
    const properties = reminderSentProperties(propertyId, start);
    await this.#call(2, () => this.#notion.updatePage(ordersBinding, pageId, { properties }));
  }
}
