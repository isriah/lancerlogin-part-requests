// Notion: reading a database's layout, checking a request and calling Notion through Core's shared connection
// (`services.notion`, SDK 1.8.0). Core holds the token and sends every request; this plugin names its `orders` binding and
// never sees the token. Traps the extension's live-tested client recorded, still kept here: property IDs must be compared
// decoded; `filter_properties` silently returns rows without the property; `/users` leaves out guests; a page is created
// with properties only.
//
// The columns requests need are declared in the manifest, and an Admin matches them to the database's own columns in Core's
// table (SDK 1.12.0), so they may have any names. Core stores the matches by Notion's property and option IDs and reports a
// column deleted or retyped in Notion as a problem; writes go by those IDs, so renaming a column or an option in Notion
// changes nothing. Other columns are ignored and never written.
import type { NotionColumnsCheck, NotionColumnsOptions, NotionService } from "@lancerlogin/module-sdk/api";
import manifest from "./manifest.ts";
import { vendorForUrl, vendors } from "./vendors.ts";

/** The one Notion database this plugin uses, as declared in the manifest's `notion.bindings`. */
export const ordersBinding = "orders";

export const statusNormal = "NORMAL Request";
export const statusIncomplete = "Incomplete Request";

export class AppError extends Error {
  readonly code: string;
  /** True when Notion may have created the page. An uncertain create is never sent again automatically. */
  readonly uncertain: boolean;
  readonly details: unknown;
  constructor(message: string, code = "validation", uncertain = false, details?: unknown) {
    super(message);
    this.code = code; this.uncertain = uncertain; this.details = details;
  }
}

type Json = Record<string, any>;
export type Person = { readonly id: string; readonly name: string };
export type Choice = { readonly id: string; readonly name: string };
/**
 * One matched column: Notion's property ID and type, the options the database has now (as Notion names them), and for a
 * column whose options the manifest declares, Notion's option ID by the plugin's option ID (`matched`). A layout saved by
 * 1.5 or earlier has no `matched`; its options are then found by name until the next check saves a new layout.
 */
export type PropertyMapping = { readonly id: string; readonly type: string; readonly options?: readonly Choice[]; readonly matched?: Readonly<Record<string, string>> };
/** The columns requests use, by the IDs declared in the manifest. */
export const orderFields = ["description", "status", "vendor", "team", "recipient", "sku", "url", "quantity", "price", "total"] as const;
/** Optional columns only reminders use. A problem with them stops reminders, never requests. */
export const reminderOnlyFields = ["created", "reminderSent"] as const;
/** Each field of a reminder layout and the manifest column it is matched to. `people` keeps its name, as 1.5's layouts use it. */
export const reminderColumnIds = { description: "description", status: "status", people: "recipient", created: "created", reminderSent: "reminderSent" } as const;
export type Field = (typeof orderFields)[number];
export type Schema = { readonly dataSourceId: string; readonly dataSourceName?: string; readonly databaseId: string; readonly properties: Readonly<Record<Field, PropertyMapping>> };
export type RequestDraft = {
  readonly description: string; readonly status: string; readonly url: string; readonly sku: string; readonly team: string;
  readonly recipient: string; readonly quantity: number | null; readonly price: number | null; readonly currencyConfirmed: boolean;
};

const notionHosts = ["notion.so", "notion.com", "notion.site"];
const onNotionHost = (hostname: string) => notionHosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));

/** A link to the database from its saved ID. Notion redirects it to wherever the workspace lives. */
export const databaseLink = (databaseId: string) => `https://www.notion.so/${databaseId.replaceAll("-", "")}`;

/** Notion reports the same property ID encoded in some places and plain in others. */
export function decodedId(id: unknown): string {
  try { return decodeURIComponent(String(id)); } catch { return String(id); }
}

/** A data source's own title, which is rich text. The database lists the same name, and either may be missing. */
const sourceTitle = (source: Json): string => Array.isArray(source.title) ? source.title.map((part: Json) => String(part?.plain_text ?? "")).join("") : "";

type Column = { readonly id: string; readonly label: string; readonly options?: readonly { readonly id: string; readonly label: string }[] };
/** The columns the manifest declares for the ordering database. */
export const declaredColumns = manifest.notion.bindings.find((binding) => binding.id === ordersBinding)!.columns as readonly Column[];
export const columnLabel = (id: string) => declaredColumns.find((column) => column.id === id)?.label ?? id;

/** Core's words for the problems on the given columns: each problem carries its own message. */
export function columnMessages(check: NotionColumnsCheck, columns: readonly string[]): string[] {
  return check.problems.flatMap((problem) => columns.includes(problem.column) ? [problem.message || `Check the ${columnLabel(problem.column)} column.`] : []);
}

/** What Part Requests saved when it last checked the ordering database itself: the orders layout and the reminders layout. */
export type SavedLayouts = {
  readonly orders?: { readonly dataSourceId: string; readonly properties: Readonly<Record<string, PropertyMapping>> };
  readonly reminders?: { readonly dataSourceId: string; readonly properties: Readonly<Record<string, PropertyMapping>> };
};
export type KnownColumns = NonNullable<NotionColumnsOptions["known"]>;

/**
 * The property and option IDs Part Requests recorded before Core matched columns (in its own tables), by manifest column ID,
 * for Core's first check of the same database: a column or option renamed in Notion since then stays matched on upgrade.
 * Only layouts of the data source Core has bound count. The orders layout wins where both name a column; reminders add
 * Created and Reminder sent. Options are the recorded matches, else the declared option found by its name.
 */
export function knownColumns(saved: SavedLayouts, dataSourceId: string): KnownColumns | undefined {
  const known: Record<string, { propertyId: string; options?: Record<string, string> }> = {};
  const add = (column: string, mapping: PropertyMapping | undefined) => {
    if (!mapping?.id || known[column]) return;
    const declared = declaredColumns.find((item) => item.id === column)?.options;
    const options = declared && Object.fromEntries(declared.flatMap((option) => {
      const id = mapping.matched?.[option.id] ?? mapping.options?.find((item) => item.name === option.label)?.id;
      return id ? [[option.id, id]] : [];
    }));
    known[column] = { propertyId: mapping.id, ...(options && Object.keys(options).length ? { options } : {}) };
  };
  if (saved.orders && sameId(saved.orders.dataSourceId, dataSourceId)) for (const field of orderFields) add(field, saved.orders.properties[field]);
  if (saved.reminders && sameId(saved.reminders.dataSourceId, dataSourceId)) for (const [field, column] of Object.entries(reminderColumnIds)) add(column, saved.reminders.properties[field]);
  return Object.keys(known).length ? known : undefined;
}

/**
 * Core's column check for `orders`. While Core has no matches saved for the bound database (its binding carries none), the
 * IDs Part Requests recorded before are passed along (`saved` is read only then), so a rename since then is kept.
 */
export async function checkOrdersColumns(notion: NotionService, bound: { readonly dataSourceId: string; readonly columns?: unknown }, saved?: () => Promise<SavedLayouts>): Promise<NotionColumnsCheck> {
  const known = !bound.columns && saved ? knownColumns(await saved(), bound.dataSourceId) : undefined;
  return notion.columns(ordersBinding, known ? { known } : undefined);
}

/**
 * One matched column from Core's check, or undefined when it is not matched. The options are read from the data source Core
 * returned with the check, so they carry Notion's current names, and options the manifest does not declare (RUSH, a team) too.
 */
export function matchedProperty(check: NotionColumnsCheck, column: string): PropertyMapping | undefined {
  const match = check.matches[column];
  if (!match) return undefined;
  const property = (Object.values((check.source as Json)?.properties ?? {}) as Json[]).find((item) => decodedId(item?.id) === decodedId(match.propertyId));
  const listed = property?.[match.type]?.options;
  const options = Array.isArray(listed) ? listed.map((option: Json) => ({ id: String(option.id), name: String(option.name) })) as Choice[] : undefined;
  const matched = match.options ? Object.fromEntries(Object.entries(match.options).map(([id, option]) => [id, option.id])) : undefined;
  return { id: match.propertyId, type: match.type, ...(options ? { options } : {}), ...(matched ? { matched } : {}) };
}

/**
 * The ordering database's layout from Core's column check. Any problem Core reports on a column requests use stops them, in
 * Core's words; a problem with Created or Reminder sent stops only reminders. Core does not know that Team needs an option
 * to choose, so that is checked here. `listedName` is the name the database gave this data source, for the Admin pages.
 */
export function schemaFromColumns(check: NotionColumnsCheck, databaseId: string, listedName?: string): Schema {
  const problems = columnMessages(check, orderFields);
  if (problems.length) throw new AppError(`${problems.join(" ")} Match the ordering database's columns on the Connection tab; nothing was changed in Notion.`, "schema");
  const properties = {} as Record<Field, PropertyMapping>;
  for (const field of orderFields) {
    const property = matchedProperty(check, field);
    if (!property) throw new AppError(`Match the ${columnLabel(field)} column of the ordering database on the Connection tab.`, "schema");
    properties[field] = property;
  }
  if (!properties.team.options?.length) throw new AppError(`The ${columnLabel("team")} column needs at least one existing option.`, "schema");
  const source = check.source as Json;
  const name = (listedName || sourceTitle(source) || "").trim().slice(0, 200);
  return { dataSourceId: String(source.id), ...(name ? { dataSourceName: name } : {}), databaseId, properties };
}

/** The option to write for one of the plugin's declared options: Core's match, else (a layout saved by 1.5) by its name. */
export function writtenOption(property: PropertyMapping, id: string, name: string): string | undefined {
  return property.matched?.[id] ?? property.options?.find((option) => option.name === name)?.id;
}

const draftKeys = new Set(["description", "status", "url", "sku", "team", "recipient", "quantity", "price", "currencyConfirmed"]);

/** The request as sent, if it has exactly the expected fields of the expected kinds. Values are checked by validateDraft. */
export function parseDraft(value: unknown): RequestDraft | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const draft = value as Record<string, unknown>;
  if (Object.keys(draft).some((key) => !draftKeys.has(key))) return undefined;
  for (const key of ["description", "status", "url", "sku", "team", "recipient"]) if (typeof draft[key] !== "string") return undefined;
  for (const key of ["quantity", "price"]) if (draft[key] !== null && typeof draft[key] !== "number") return undefined;
  if (typeof draft.currencyConfirmed !== "boolean") return undefined;
  return draft as unknown as RequestDraft;
}

const largestNumber = 1_000_000_000;

/** Every problem with a request, in words a student can act on. An empty list means it can be sent. */
export function validateDraft(draft: RequestDraft, schema: Schema, recipientKnown: boolean): string[] {
  const errors: string[] = [];
  if (!vendorForUrl(draft.url)) errors.push(`Use a product URL from one of the ${vendors.length} supported stores.`);
  if (!draft.description.trim()) errors.push("Enter an item description.");
  if (draft.status !== statusNormal && draft.status !== statusIncomplete) errors.push("Choose NORMAL Request or Incomplete Request.");
  for (const [label, value] of [["Description", draft.description], ["SKU", draft.sku], ["URL", draft.url]] as const) {
    if (value.length > 2000) errors.push(`${label} must be text of at most 2,000 characters.`);
  }
  const full = draft.status === statusNormal;
  if (full && !draft.team) errors.push("Choose a team.");
  if (draft.team && !schema.properties.team.options?.some((team) => team.id === draft.team)) errors.push("The selected team is no longer available. Refresh and choose again.");
  if (full && !draft.recipient) errors.push("Choose an orderer/recipient.");
  if (draft.recipient && !recipientKnown) errors.push("Choose a person from the list.");
  if (full && draft.quantity === null) errors.push("Enter a quantity.");
  if (draft.quantity !== null && (!Number.isFinite(draft.quantity) || draft.quantity <= 0 || draft.quantity > largestNumber)) errors.push("Quantity must be greater than zero.");
  if (full && draft.price === null) errors.push("Enter a unit price in USD.");
  if (draft.price !== null && (!Number.isFinite(draft.price) || draft.price < 0 || draft.price > largestNumber)) errors.push("Unit price must be zero or greater.");
  if (draft.price !== null && draft.currencyConfirmed !== true) errors.push("Confirm that the unit price you entered is in USD.");
  return errors;
}

/**
 * The properties of a new page, with no body blocks and no template. Core adds the parent from the `orders` binding, so
 * nothing here can name another database. The formula is never written.
 */
export function pageProperties(draft: RequestDraft, schema: Schema): Json {
  const map = schema.properties;
  const rich = (value: string) => [{ type: "text", text: { content: value.trim() } }];
  const choice = (property: PropertyMapping, id: string) => ({ [property.type]: property.type === "multi_select" ? [{ id }] : { id } });
  const vendor = vendorForUrl(draft.url);
  const vendorOption = vendor && writtenOption(map.vendor, vendor.id, vendor.label);
  const statusKey = draft.status === statusNormal ? "normal" : draft.status === statusIncomplete ? "incomplete" : undefined;
  const status = statusKey && writtenOption(map.status, statusKey, draft.status);
  if (!vendorOption || !status) throw new AppError("Notion options changed. An Admin needs to check the connection.", "schema");
  const properties: Json = {
    [map.description.id]: { title: rich(draft.description) },
    [map.status.id]: choice(map.status, status),
    [map.vendor.id]: choice(map.vendor, vendorOption),
    [map.url.id]: { url: draft.url.trim() },
  };
  if (draft.team) properties[map.team.id] = choice(map.team, draft.team);
  if (draft.recipient) properties[map.recipient.id] = { people: [{ object: "user", id: draft.recipient }] };
  if (draft.sku.trim()) properties[map.sku.id] = { rich_text: rich(draft.sku) };
  if (draft.quantity !== null) properties[map.quantity.id] = { number: draft.quantity };
  if (draft.price !== null) properties[map.price.id] = { number: draft.price };
  return properties;
}

export const validPageUrl = (value: unknown) => {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && onNotionHost(url.hostname) ? url.href : undefined;
  } catch { return undefined; }
};

/** Notion IDs compared as Notion does: case and hyphens do not matter. */
export const sameId = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.replaceAll("-", "").toLowerCase() === b.replaceAll("-", "").toLowerCase();

// ---- Core's Notion connection

/** What a failed call says, by Notion's status. Fixed text only: nothing from Notion's reply, and Core never shares the token. */
const statusMessage = (status: number) => status === 401 ? "Notion rejected the token saved in Core. An Admin needs to replace it in Settings > Integrations > Notion."
  : status === 403 ? "The connection lacks permission. Check its content and user capabilities."
  : status === 404 ? "Notion cannot access that database or page. Add Core's Notion connection to the database and check its link."
  : status === 429 ? "Notion is rate limiting requests. Wait a moment before trying again."
  : status === 400 ? "Notion rejected the request. Check the fields, or ask an Admin to check the connection."
  : status === 409 ? "Notion reported a conflict. Check the database before trying again."
  : "Notion did not confirm the operation. Check the database before trying again.";

/** What Core's own codes say: no answer, an unreadable one, or a refusal made before anything was sent. */
const codeMessages: Readonly<Record<string, string>> = {
  notion_network: "Could not confirm the Notion response.",
  notion_response: "Notion returned an unreadable response.",
  notion_not_configured: "Core's Notion connection is not set up. An Admin can connect it in Settings > Integrations > Notion.",
  notion_disabled: "Core's Notion connection is turned off. An Admin can turn it on in Settings > Integrations > Notion.",
  notion_unreadable: "The Notion token saved in Core can't be read. An Admin needs to save it again in Settings > Integrations > Notion.",
  notion_unbound: "An Admin has not chosen the ordering database for Part Requests yet.",
  notion_call_limit: "This request reached its limit of Notion calls. Try again in a moment.",
  notion_not_declared: "Part Requests asked Notion for something it did not declare. Nothing was sent.",
  notion_out_of_scope: "That Notion page is not in the ordering database. Nothing was changed.",
};

/**
 * A failure from `services.notion` as this plugin's AppError, with the codes it has always used: `notion_<status>` for an
 * answer from Notion (Core's shared pause after a rate limit is a 429 too), and Core's own code otherwise. Undefined for an
 * error that did not come from Notion or Core's Notion checks, which the caller rethrows.
 */
export function notionFailure(notion: NotionService, error: unknown): AppError | undefined {
  if (error instanceof AppError) return error;
  const code = notion.errorCode(error);
  if (code === undefined) return undefined;
  const status = notion.providerStatus(error);
  const retryAfterMs = notion.retryAfterMs(error);
  // An answer that arrived but could not be read carries Notion's 2xx status; its code says more than the status.
  const answered = status !== undefined && (status < 200 || status >= 300);
  const normalized = answered ? `notion_${status}` : code;
  const message = answered ? statusMessage(status) : codeMessages[code] ?? "Notion could not be reached through Core. Try again in a moment.";
  return new AppError(message, normalized, notion.uncertain(error), retryAfterMs && retryAfterMs > 0 ? { retryAfterSeconds: Math.ceil(retryAfterMs / 1000) } : undefined);
}

/**
 * The ordering database through Core's `orders` binding. Each method is at most one Notion request, which Core counts against
 * the request's or the scheduler slice's budget. Failures are AppErrors (see notionFailure); an uncertain create is never
 * sent again automatically.
 */
export class OrdersNotion {
  readonly #notion: NotionService;
  constructor(notion: NotionService) { this.#notion = notion; }

  async #call<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) { throw notionFailure(this.#notion, error) ?? error; }
  }

  /**
   * The bound data source's layout from Core's column check (one request), checked against what requests need. Core keeps
   * each column's match across a rename in Notion; `saved` gives the layouts Part Requests recorded before, for Core's first
   * check (see checkOrdersColumns).
   */
  async readSchema(saved?: () => Promise<SavedLayouts>): Promise<Schema> {
    const bound = await this.#call(() => this.#notion.binding(ordersBinding));
    if (!bound) throw new AppError(codeMessages.notion_unbound!, "notion_unbound");
    return schemaFromColumns(await this.#call(() => checkOrdersColumns(this.#notion, bound, saved)), bound.databaseId, bound.name);
  }

  /** One page of workspace members. Bots are left out. */
  async usersPage(cursor?: string): Promise<{ readonly people: readonly Person[]; readonly next?: string }> {
    const page = await this.#call(() => this.#notion.users.list({ pageSize: 100, ...(cursor ? { cursor } : {}) }));
    const people = page.users.filter((user) => user.type === "person" && user.id).map((user) => ({ id: String(user.id), name: String(user.name ?? "") }));
    return { people, ...(page.nextCursor ? { next: page.nextCursor } : {}) };
  }

  /** One page of people named on existing requests, which is the only way to find guests. A name may be empty. */
  async requestPeoplePage(schema: Schema, pageSize: number, cursor?: string): Promise<{ readonly people: readonly Person[]; readonly next?: string }> {
    const recipientId = decodedId(schema.properties.recipient.id);
    const page = await this.#call(() => this.#notion.query(ordersBinding, { pageSize, ...(cursor ? { cursor } : {}) }));
    const found = new Map<string, string>();
    for (const row of page.results as Json[]) {
      const property = (Object.values(row?.properties ?? {}) as Json[]).find((item) => decodedId(item.id) === recipientId);
      for (const user of (property?.people ?? []) as Json[]) if (user.id && user.type !== "bot" && !found.get(String(user.id))) found.set(String(user.id), String(user.name ?? ""));
    }
    return { people: [...found].map(([id, name]) => ({ id, name })), ...(page.nextCursor ? { next: page.nextCursor } : {}) };
  }

  /**
   * One page of rows in the given statuses, by the mapped property's ID as Notion reported it. Rows carry every property: asking
   * for fewer with `filter_properties` silently returned rows without them. Oldest first, so paging stays stable as rows are added.
   */
  async openOrdersPage(schema: Schema, statuses: readonly Choice[], pageSize: number, cursor?: string): Promise<{ readonly rows: readonly unknown[]; readonly next?: string }> {
    const property = schema.properties.status;
    const page = await this.#call(() => this.#notion.query(ordersBinding, {
      pageSize, ...(cursor ? { cursor } : {}),
      filter: { or: statuses.map((status) => ({ property: property.id, [property.type]: { equals: status.name } })) },
      sorts: [{ timestamp: "created_time", direction: "ascending" }],
    }));
    // Core refuses a reply without a results list too. Either way a malformed reply must not read as "no open orders".
    if (!Array.isArray(page.results)) throw new AppError("Notion returned an unreadable response.", "notion_response");
    return { rows: page.results, ...(page.nextCursor ? { next: page.nextCursor } : {}) };
  }

  async userName(id: string): Promise<string> { return String((await this.#call(() => this.#notion.users.get(id))).name ?? ""); }

  /** Create one page. Throws an uncertain AppError when Notion may have created it without confirming. */
  async create(properties: Json): Promise<string> {
    const page = await this.#call(() => this.#notion.createPage(ordersBinding, { properties }));
    const url = validPageUrl(page.url);
    if (!url) throw new AppError("Notion accepted the request, but did not return a valid page link. Check the database.", "notion_response", true);
    return url;
  }
}
