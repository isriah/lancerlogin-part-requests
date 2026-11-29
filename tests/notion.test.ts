// The ordering database through Core's `services.notion` (a stand-in modelled on Core's), with Notion stubbed at the fetch
// boundary. Keeps the intent of the extension's tests and its live-tested traps.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { AppError, OrdersNotion, notionFailure, pageProperties, parseDraft, schemaFromColumns, statusIncomplete, validateDraft, type RequestDraft, type Schema } from "../src/notion.ts";
import { openStatuses } from "../src/orders.ts";
import { reminderSchemaFromColumns } from "../src/reminders-notion.ts";
import { productSkuKey, productUrlKey, vendorForUrl, vendors } from "../src/vendors.ts";
import { dataSource, dataSourceId, databaseId, guestPerson, memberPerson, namelessGuest, notionResponse, otherDataSourceId, stubNotion, testToken, type Stub } from "./helpers/notion-stub.ts";
import { checkColumns, createCoreNotion, CoreHttpError, type CoreNotion, type Cost } from "./helpers/core-notion-stub.ts";
import { goodDraft, testCredentials } from "./helpers/harness.ts";

let stub: Stub;
let core: CoreNotion;
beforeEach(async () => { stub = stubNotion(); core = createCoreNotion(testCredentials()); await core.connect(); core.bind({ databaseId, dataSourceId, name: "Ordering" }); });
afterEach(() => { stub.restore(); });

/** A layout as Core's first check of the stub database gives it: every column matched by its exact name. */
const layoutOf = (source: any, saved?: Parameters<typeof checkColumns>[2]): Schema => schemaFromColumns(checkColumns("orders", source, saved) as any, databaseId);
const schema = (): Schema => layoutOf(dataSource());
const cost = (): Cost => ({ d1: 0, external: 0, notion: 0 });
/** A new invocation each time, as Core gives each request its own `services.notion`. */
const service = () => core.service(cost()) as any;
const client = () => new OrdersNotion(service());
const draft = (overrides = {}) => goodDraft(overrides) as RequestDraft;
const page = (url: unknown) => notionResponse({ object: "page", id: crypto.randomUUID(), url });
const rejects = async (work: Promise<unknown>, expected: { code?: string; uncertain?: boolean }) => {
  await assert.rejects(work, (error: unknown) => {
    assert.ok(error instanceof AppError, String(error));
    if (expected.code) assert.equal(error.code, expected.code);
    if (expected.uncertain !== undefined) assert.equal(error.uncertain, expected.uncertain);
    return true;
  });
};

test("every call names the orders binding: Core sends it to the bound data source with Core's token", async () => {
  assert.equal(await client().create(pageProperties(draft(), schema())), "https://app.notion.com/p/created-request");
  const call = stub.calls[0]!;
  assert.equal(call.url, "https://api.notion.com/v1/pages");
  assert.deepEqual(call.body.parent, { type: "data_source_id", data_source_id: dataSourceId }, "Core adds the parent from the binding");
  assert.equal(call.headers.Authorization, `Bearer ${testToken}`);
  core.bind({ databaseId, dataSourceId: otherDataSourceId, name: "Archive" });
  await client().requestPeoplePage(schema(), 50).catch(() => undefined); // the fetch stub only knows the first data source
  assert.equal(stub.calls[1]!.url, `https://api.notion.com/v1/data_sources/${otherDataSourceId}/query`);
});

test("the layout is read from the bound data source and named after the binding", async () => {
  const mapped = await client().readSchema();
  assert.equal(mapped.dataSourceId, dataSourceId);
  assert.equal(mapped.databaseId, databaseId);
  assert.equal(mapped.dataSourceName, "Ordering");
  assert.deepEqual(stub.calls.map((call) => call.url), [`https://api.notion.com/v1/data_sources/${dataSourceId}`], "one request: Core's column check");
  assert.deepEqual(mapped.properties.status.matched, { normal: "normal", incomplete: "incomplete" });
  assert.deepEqual(mapped.properties.status.options?.map((option) => option.name), ["NORMAL Request", "Incomplete Request", "RUSH"], "every option, as Notion names it");
  assert.ok(core.state.matches.get("orders"), "Core kept the exact-name matches");
});

test("a column and options renamed in Notion still work: Core keeps the matches by ID", async () => {
  await client().readSchema();
  const renamed = dataSource();
  renamed.properties.Recipients = { ...renamed.properties["Orderer/Recipient"], id: "a%3Ab" }; delete renamed.properties["Orderer/Recipient"];
  renamed.properties["Quantity ordered"] = renamed.properties.Qty; delete renamed.properties.Qty;
  renamed.properties.Status.status.options[0].name = "Ready to order";
  const andyMark = renamed.properties.Vendor.select.options.find((option: any) => option.name === "AndyMark");
  andyMark.name = "AndyMark Inc.";
  stub.source = renamed;
  const mapped = await client().readSchema();
  assert.equal(mapped.properties.recipient.id, "a%3Ab", "compared decoded");
  assert.equal(mapped.properties.quantity.id, "qtyy");
  const properties = pageProperties(draft({ url: "https://andymark.com/products/test-shaft", recipient: guestPerson }), mapped);
  assert.deepEqual(properties["st%40t"], { status: { id: "normal" } }, "NORMAL Request by its matched ID, whatever Notion calls it");
  assert.deepEqual(properties.v3nd, { select: { id: andyMark.id } });
  assert.deepEqual(properties.qtyy, { number: 2 });
  assert.deepEqual(openStatuses(mapped).map((status) => [status.name, status.group]), [["Ready to order", "NORMAL"], ["Incomplete Request", "INCOMPLETE"], ["RUSH", "RUSH"]], "Carts still counts it as open");
  // Without the saved matches, as on Core's first check, the renamed columns would not be found by name.
  assert.throws(() => layoutOf(renamed), (error: unknown) => error instanceof AppError && error.code === "schema" && /Orderer\/Recipient/.test(error.message) && /Qty/.test(error.message));
});

test("upgrading: Core has nothing saved, so the IDs Part Requests recorded before keep renamed columns and options matched", async () => {
  // What 1.5 saved when it verified, by its own exact-name check (no option matches recorded then).
  const recorded = schema();
  const legacy: Schema = { ...recorded, properties: Object.fromEntries(Object.entries(recorded.properties).map(([field, { matched: _, ...mapping }]) => [field, mapping])) as Schema["properties"] };
  const renamed = dataSource();
  renamed.properties.Requester = renamed.properties["Orderer/Recipient"]; delete renamed.properties["Orderer/Recipient"];
  renamed.properties.Quantity = renamed.properties.Qty; delete renamed.properties.Qty;
  renamed.properties.Status.status.options[1].name = "Needs details";
  stub.source = renamed;
  // Without them, Core's exact names cannot find the renamed columns.
  await rejects(client().readSchema(), { code: "schema" });
  assert.equal(core.state.matches.get("orders"), undefined);
  let reads = 0;
  const saved = async () => { reads += 1; return { orders: legacy }; };
  const mapped = await client().readSchema(saved);
  assert.equal(mapped.properties.recipient.id, "a:b");
  assert.equal(mapped.properties.quantity.id, "qtyy");
  assert.deepEqual(mapped.properties.status.matched, { normal: "normal", incomplete: "incomplete" }, "a renamed option too, from the ID recorded under its old name");
  assert.deepEqual(core.state.known.at(-1)?.recipient, { propertyId: "a:b" });
  assert.deepEqual(core.state.known.at(-1)?.status, { propertyId: "st%40t", options: { normal: "normal", incomplete: "incomplete" } });
  assert.ok(core.state.matches.get("orders"), "and Core keeps the matches");
  // Once Core has matches, the recorded IDs are not read or sent again.
  await client().readSchema(saved);
  assert.equal(reads, 1);
  assert.equal(core.state.known.at(-1), undefined);
  // A layout recorded for another data source is never sent.
  core.state.matches.clear();
  await client().readSchema(async () => ({ orders: { ...legacy, dataSourceId: otherDataSourceId } })).catch(() => undefined);
  assert.equal(core.state.known.at(-1), undefined);
});

test("a column deleted in Notion is a schema problem that stops requests, in Core's words; another database starts again from names", async () => {
  await client().readSchema();
  const deleted = dataSource(); delete deleted.properties.SKU;
  stub.source = deleted;
  await assert.rejects(client().readSchema(), (error: unknown) => error instanceof AppError && error.code === "schema" && /SKU was deleted in Notion/.test(error.message) && /Connection tab/.test(error.message));
  const retyped = dataSource(); retyped.properties.Qty.type = "rich_text";
  stub.source = retyped;
  await assert.rejects(client().readSchema(), (error: unknown) => error instanceof AppError && error.code === "schema" && /Qty is no longer a number column/.test(error.message));
  // Choosing another database drops the old matches (Core keeps them per data source).
  core.bind({ databaseId, dataSourceId: otherDataSourceId, name: "Archive" });
  stub.source = dataSource();
  assert.equal(core.state.matches.get("orders"), undefined);
});

test("reminder columns: a problem with Created or Reminder sent stops reminders, never requests", () => {
  const withReminders = dataSource();
  withReminders.properties.Created = { id: "cr:t", type: "created_time", created_time: {} };
  withReminders.properties["Reminder sent"] = { id: "r@m", type: "date", date: {} };
  withReminders.properties.Status.status.options.push({ id: "slow", name: "SLOW Request" });
  const saved = checkColumns("orders", withReminders).matches;
  assert.equal(reminderSchemaFromColumns(checkColumns("orders", withReminders) as any, databaseId).properties.reminderSent.id, "r@m");
  const { "Reminder sent": _, ...rest } = withReminders.properties;
  const deleted = { ...withReminders, properties: rest };
  // Matched once and then deleted: Core reports it, requests carry on, reminders stop.
  const check = checkColumns("orders", deleted, saved) as any;
  assert.deepEqual(check.problems.map(({ column, code }: any) => ({ column, code })), [{ column: "reminderSent", code: "missing" }]);
  assert.match(check.problems[0].message, /Reminder sent was deleted/, "each problem carries its own words");
  assert.equal(schemaFromColumns(check, databaseId).properties.sku.id, "skuu");
  assert.throws(() => reminderSchemaFromColumns(check, databaseId), (error: unknown) => error instanceof AppError && error.code === "schema" && /Reminder sent was deleted/.test(error.message));
  // Never matched (optional, so no problem for Core): reminders say what to match.
  const unmatched = checkColumns("orders", dataSource()) as any;
  assert.deepEqual(unmatched.problems, []);
  assert.throws(() => reminderSchemaFromColumns(unmatched, databaseId), (error: unknown) => error instanceof AppError && error.code === "schema" && /Match the Created and Reminder sent columns/.test(error.message));
});

test("an unshared database is a clear 404, not an uncertain result", async () => {
  stub.on(/^GET \/data_sources\//, () => notionResponse({ code: "object_not_found" }, 404));
  await rejects(client().readSchema(), { code: "notion_404", uncertain: false });
});

test("Core's refusals keep their codes and say what to fix; anything that is not Notion's is passed on as it is", async () => {
  core.state.bindings.clear();
  await rejects(client().create({ title: {} }), { code: "notion_unbound", uncertain: false });
  await rejects(client().readSchema(), { code: "notion_unbound" });
  assert.equal(stub.calls.length, 0, "refused before any request");
  core.bind({ databaseId, dataSourceId, name: "Ordering" });
  core.state.connection!.readable = false;
  await assert.rejects(client().usersPage(), (error: unknown) => error instanceof AppError && error.code === "notion_unreadable" && /Settings > Integrations > Notion/.test(error.message));
  core.state.connection!.readable = true;
  core.state.pausedUntilMs = Date.now() + 4_500;
  await assert.rejects(client().usersPage(), (error: unknown) => error instanceof AppError && error.code === "notion_429" && (error.details as { retryAfterSeconds: number }).retryAfterSeconds === 5);
  core.state.pausedUntilMs = 0;
  core.state.deliveryPausedUntil = Date.now() + 1000;
  await assert.rejects(client().create({ title: {} }), CoreHttpError, "deliveries paused: Core's own error, which uncertain() reports as not sent");
  const notion = service();
  assert.equal(notionFailure(notion, new Error("D1 failed")), undefined);
  assert.equal(notion.uncertain(new CoreHttpError(409, "paused")), false);
});

test("Core's cap of 8 Notion requests in one invocation is a refusal with its own code", async () => {
  const shared = new OrdersNotion(service());
  for (let index = 0; index < 8; index++) await shared.usersPage();
  await rejects(shared.usersPage(), { code: "notion_call_limit" });
  assert.equal(stub.calls.length, 8);
});

test("schema: Core's problems (wrong types, unmatched vendors and statuses) are refused, and Team needs an option", () => {
  const schemaError = (pattern: RegExp) => (error: unknown) => error instanceof AppError && error.code === "schema" && pattern.test(error.message);
  const wrongType = dataSource(); wrongType.properties.Qty.type = "rich_text";
  assert.throws(() => layoutOf(wrongType), schemaError(/Qty/));
  const noVendor = dataSource(); noVendor.properties.Vendor.select.options.shift();
  assert.throws(() => layoutOf(noVendor), schemaError(/Amazon/));
  const noStatus = dataSource(); noStatus.properties.Status.status.options = [];
  assert.throws(() => layoutOf(noStatus), schemaError(/NORMAL Request/));
  const noTeams = dataSource(); noTeams.properties.Team.multi_select.options = [];
  assert.throws(() => layoutOf(noTeams), schemaError(/Team column needs at least one existing option/), "Core does not check this; Part Requests does");
  // A title is matched as the database's only title, whatever it is called.
  const titled = dataSource(); titled.properties.Part = titled.properties["Item Description"]; delete titled.properties["Item Description"];
  assert.equal(layoutOf(titled).properties.description.id, "title");
});

test("a layout saved by 1.5, without Core's option matches, still writes its options by name", () => {
  const old = schema();
  const { matched: _status, ...status } = old.properties.status;
  const { matched: _vendor, ...vendor } = old.properties.vendor;
  const legacy: Schema = { ...old, properties: { ...old.properties, status, vendor } };
  const properties = pageProperties(draft({ status: statusIncomplete }), legacy);
  assert.deepEqual(properties["st%40t"], { status: { id: "incomplete" } });
  assert.deepEqual(properties.v3nd, { select: { id: `v3nd-${vendors.findIndex((item) => item.label === "REV")}` } });
});

test("validation: a NORMAL request needs every field but SKU; an Incomplete one only a description and URL", () => {
  const map = schema();
  assert.deepEqual(validateDraft(draft({ recipient: memberPerson }), map, true), []);
  const incomplete = draft({ status: statusIncomplete, team: "", recipient: "", quantity: null, price: null, currencyConfirmed: false, sku: "" });
  assert.deepEqual(validateDraft(incomplete, map, false), []);
  assert.equal(validateDraft({ ...incomplete, status: "NORMAL Request" }, map, false).length, 4);
  for (const change of [{ quantity: 0 }, { quantity: -1 }, { quantity: Number.NaN }, { price: -1 }, { price: Number.POSITIVE_INFINITY }, { price: 1, currencyConfirmed: false }, { team: "unknown" }, { url: "https://example.test/x" }, { url: "https://www.mcmaster.com.evil.example.test/1" }, { status: "RUSH" }, { description: " " }, { sku: "x".repeat(2001) }]) {
    assert.ok(validateDraft(draft({ status: statusIncomplete, ...change }), map, true).length > 0, JSON.stringify(change));
  }
  assert.ok(validateDraft(draft({ recipient: "someone" }), map, false).length > 0);
  for (const bad of [null, [], "text", { ...goodDraft(), extra: 1 }, { ...goodDraft(), quantity: "2" }, { ...goodDraft(), team: null }, { ...goodDraft(), currencyConfirmed: 1 }]) assert.equal(parseDraft(bad), undefined, JSON.stringify(bad));
});

test("the page is created with properties only; the vendor comes from the URL; the formula is never written", () => {
  const map = schema();
  const properties = pageProperties(draft({ url: "https://andymark.com/products/test-shaft?variant=123#selected", recipient: guestPerson }), map);
  assert.equal(properties.parent, undefined, "Core adds the parent from the binding");
  assert.deepEqual(properties.v3nd.select.id, `v3nd-${vendors.findIndex((vendor) => vendor.label === "AndyMark")}`);
  assert.deepEqual(properties.t3am, { multi_select: [{ id: "team-1" }] });
  assert.deepEqual(properties["st%40t"], { status: { id: "normal" } });
  assert.deepEqual(properties["a:b"], { people: [{ object: "user", id: guestPerson }] });
  assert.equal(properties.extn, undefined);
});

test("create: only Notion's own hosts count as a confirmed page link, including app.notion.com", async () => {
  for (const url of ["https://www.notion.so/new", "https://app.notion.com/p/new"]) {
    stub.on(/^POST \/pages$/, () => page(url));
    assert.equal(await client().create({ title: {} }), url);
  }
  for (const url of ["https://notion.com.evil.example.test/p/new", "javascript:alert(1)", undefined]) {
    stub.on(/^POST \/pages$/, () => page(url));
    await rejects(client().create({ title: {} }), { uncertain: true });
  }
});

test("create: each failure is classified as certain or uncertain, and POST is never retried", async () => {
  for (const [status, uncertain] of [[400, false], [401, false], [403, false], [404, false], [429, false], [409, true], [500, true], [503, true], [302, true]] as const) {
    stub = (stub.restore(), stubNotion());
    core.state.pausedUntilMs = 0;
    stub.on(/^POST \/pages$/, () => notionResponse({ message: "secret detail from Notion" }, status, { "retry-after": "3" }));
    await rejects(client().create({ title: {} }), { code: `notion_${status}`, uncertain });
    assert.equal(stub.calls.length, 1, String(status));
  }
  core.state.pausedUntilMs = 0;
  stub.on(/^POST \/pages$/, () => { throw new TypeError("network"); });
  await rejects(client().create({ title: {} }), { code: "notion_network", uncertain: true });
  stub.on(/^POST \/pages$/, () => new Response("{bad"));
  await rejects(client().create({ title: {} }), { code: "notion_response", uncertain: true });
});

test("no client error carries the token or Notion's reply, even when Notion echoes them", async () => {
  const failures: (() => Response)[] = [
    () => { throw new Error(`socket closed ${testToken}`); },
    ...[400, 401, 403, 404, 409, 429, 500, 302].map((status) => () => notionResponse({ message: `echo ${testToken}` }, status)),
    () => new Response(`{bad ${testToken}`),
    () => page(`https://evil.example.test/${testToken}`),
  ];
  for (const failure of failures) {
    core.state.pausedUntilMs = 0;
    stub.on(/^POST \/pages$/, failure);
    await assert.rejects(client().create({ title: {} }), (error: unknown) => {
      assert.ok(error instanceof AppError);
      assert.ok(!`${error.message} ${error.code} ${JSON.stringify(error.details)} ${error.stack}`.includes(testToken));
      return true;
    });
  }
});

test("a read failure is never uncertain", async () => {
  stub.on(/^POST \/data_sources/, () => notionResponse({}, 503));
  await rejects(client().requestPeoplePage(schema(), 50), { code: "notion_503", uncertain: false });
});

test("people: guests come from existing requests, property IDs are compared decoded, bots are left out, no filter_properties", async () => {
  const first = await client().requestPeoplePage(schema(), 50);
  assert.deepEqual(first, { people: [{ id: guestPerson, name: "Test Guest" }], next: "next-page" });
  assert.deepEqual(stub.calls[0]!.body, { page_size: 50 });
  const second = await client().requestPeoplePage(schema(), 50, first.next);
  assert.deepEqual(second, { people: [{ id: namelessGuest, name: "" }] });
  assert.deepEqual(stub.calls[1]!.body, { page_size: 50, start_cursor: "next-page" });
  assert.deepEqual((await client().usersPage()).people, [{ id: memberPerson, name: "Test Member" }]);
});

test("vendors: 20 stores, matched by exact host, with the product key ignoring what does not change the product", () => {
  assert.equal(vendors.length, 20);
  assert.equal(vendorForUrl("https://www.mcmaster.com/91251A537/")?.label, "McMaster");
  assert.equal(vendorForUrl("https://us.store.bambulab.com/products/x")?.label, "BambuLab");
  for (const bad of ["https://mcmaster.com.example.test/1", "https://mcmaster.com:8443/1", "https://user@mcmaster.com/1", "ftp://mcmaster.com/1", "nonsense"]) assert.equal(vendorForUrl(bad), undefined, bad);
  assert.equal(productUrlKey("https://www.revrobotics.com/rev-41-1600/?utm=a#top"), productUrlKey("https://revrobotics.com/REV-41-1600"));
  assert.notEqual(productUrlKey("https://andymark.com/products/x?variant=1"), productUrlKey("https://andymark.com/products/x?variant=2"));
  assert.equal(productSkuKey("https://www.revrobotics.com/a", " rev-1 "), productSkuKey("https://revrobotics.com/b", "REV-1"));
  assert.equal(productSkuKey("https://revrobotics.com/a", " "), "");
});
