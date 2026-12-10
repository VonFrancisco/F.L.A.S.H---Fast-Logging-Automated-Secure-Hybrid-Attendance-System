import assert from "node:assert/strict";
import test from "node:test";
import { createIrisHandler } from "../functions/iris/handler.mjs";

const rate = { marks: 30, sessions: 3, attendance: 90, absence: 10, tardiness: 20 };
const context = {
  start: "2026-07-01", end: "2026-12-09", minimum_group: 10,
  absence_threshold: 10, tardiness_threshold: 10,
  overall: rate,
  daily: [{ ...rate, period: "2026-12-07", student_id: "private-id" }],
  weekly: [], monthly: [],
  groups: [{ ...rate, group_type: "section", label: "Private Section Label", high_absence: true,
    high_tardiness: true, high_absence_weeks: 2, high_tardiness_weeks: 2 }],
};

function setup(settings = {}) {
  const calls = [];
  const logs = [];
  const handler = createIrisHandler({
    supabaseUrl: "https://database.example",
    supabaseKey: "publishable-test-value",
    geminiKey: settings.geminiKey ?? "provider-test-value",
    logger: { warn: entry => logs.push(JSON.parse(entry)) },
    fetcher: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/auth/v1/user")) return Response.json({}, { status: settings.authStatus ?? 200 });
      if (url.includes("/rpc/")) return Response.json(settings.rpcBody ?? settings.context ?? context, { status: settings.rpcStatus ?? 200 });
      if (settings.providerBody) return Response.json(settings.providerBody, { status: settings.providerStatus });
      return Response.json({
        candidates: [{ finishReason: "STOP", content: { parts: [
          { text: "Internal trace", thought: true },
          { text: settings.answer ?? "Review the recurring absence pattern in Group A." },
        ] } }],
      }, { status: settings.providerStatus ?? 200 });
    },
  });
  const submit = (body, token = "Bearer validated-test-token") => handler(new Request("https://flash.example/iris", {
    method: "POST", headers: { "content-type": "application/json", authorization: token },
    body: JSON.stringify(body),
  }));
  return { calls, logs, submit };
}

test("missing and invalid sessions, other roles, and rate limits never reach Gemini", async () => {
  const invalid = setup({ authStatus: 401 });
  assert.equal((await invalid.submit({ action: "generate" }, "")).status, 401);
  assert.equal((await invalid.submit({ action: "generate" })).status, 401);
  assert.equal(invalid.calls.length, 1);
  for (const status of [403, 429]) {
    const restricted = setup({ rpcStatus: status });
    assert.equal((await restricted.submit({ action: "generate" })).status, status);
    assert.equal(restricted.calls.length, 2);
  }
});

test("validates malformed requests before consulting the database", async () => {
  const { calls, submit } = setup();
  for (const body of [
    { action: "generate", asOf: "2026-02-30" },
    { action: "ask", question: " " },
    { action: "ask", question: "A".repeat(301) },
    { action: "generate", statistics: {} },
    { action: "generate", question: "A".repeat(4500) },
  ]) assert.equal((await submit(body)).status, 400);
  assert.equal(calls.length, 0);
});

test("typed questions reach Gemini only as a fixed attendance intent and anonymized aggregates", async () => {
  const { calls, submit } = setup();
  const result = await (await submit({
    action: "ask", question: "Which daily absences include Jane Doe, jane@school.test, Student ID 56789?",
    asOf: "2026-12-09",
  })).json();
  assert.equal(result.topic, "absence");
  assert.equal(result.grain, "daily");
  assert.equal(result.text, "Review the recurring absence pattern in Group A.");
  assert.equal(result.data.groups[0].label, context.groups[0].label);
  assert.equal(calls[1].options.headers.authorization, "Bearer validated-test-token");
  const { url, options } = calls[2];
  assert.match(url, /gemini-3\.6-flash:generateContent$/);
  assert.equal(options.headers["x-goog-api-key"], "provider-test-value");
  assert.equal(options.headers.authorization, undefined);
  assert.doesNotMatch(options.body, /Jane Doe|jane@school|56789|Private Section Label|private-id|student_id/);
  const payload = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
  assert.equal(payload.attendance.groups[0].alias, "Group A");
  assert.equal(payload.attendance.daily[0].absence, 10);
  assert.equal(payload.attendance.monthly, undefined);
});

test("cached summaries preserve their timestamp, while regenerate calls Gemini again", async () => {
  const { calls, submit } = setup();
  const first = await (await submit({ action: "generate" })).json();
  const second = await (await submit({ action: "generate" })).json();
  assert.equal(second.generatedAt, first.generatedAt);
  assert.equal(calls.filter(call => call.url.includes("googleapis")).length, 1);
  await submit({ action: "generate", regenerate: true });
  assert.equal(calls.filter(call => call.url.includes("googleapis")).length, 2);
  assert.equal(calls.filter(call => call.url.includes("/rpc/")).length, 3);
});

test("verified figures remain available when configuration, Gemini, or its output fails", async () => {
  for (const settings of [
    { geminiKey: "YOUR_API_KEY_HERE" },
    { providerStatus: 503 },
    { answer: "I can confirm an unsupported rate of 99%." },
  ]) {
    const { submit } = setup(settings);
    const response = await (await submit({ action: "generate" })).json();
    assert.ok(response.notice);
    assert.equal(response.text, undefined);
    assert.equal(response.data.overall.attendance, 90);
  }
});

test("empty data and out-of-scope questions do not call the provider", async () => {
  const { calls, submit } = setup({ context: { ...context, overall: null } });
  const empty = await (await submit({ action: "generate" })).json();
  assert.match(empty.notice, /too few students/);
  assert.equal((await submit({ action: "ask", question: "Who won the game?" })).status, 400);
  const identity = await (await submit({ action: "ask", question: "Who are you?" })).json();
  assert.match(identity.text, /^I am I\.R\.I\.S\./);
  assert.equal(calls.filter(call => call.url.includes("googleapis")).length, 0);
});

test("missing attendance migration is distinguished from a provider outage", async () => {
  const { calls, logs, submit } = setup({ rpcStatus: 404, rpcBody: { code: "PGRST202" } });
  const response = await submit({ action: "generate" });
  const result = await response.json();
  assert.equal(response.status, 503);
  assert.equal(result.code, "attendance_rpc_missing");
  assert.equal(result.requestId, logs[0].requestId);
  assert.equal(calls.length, 2);
});

test("provider errors are classified and logs omit upstream error text and inputs", async () => {
  for (const [status, reason, code] of [
    [400, "API_KEY_INVALID", "provider_credentials"],
    [403, "private-reason", "provider_credentials"],
    [404, "", "provider_model"],
    [429, "", "provider_quota"],
    [503, "", "provider_unavailable"],
  ]) {
    const { logs, submit } = setup({ providerStatus: status, providerBody: {
      error: { message: "private-error", details: [{ reason }] },
    } });
    const result = await (await submit({ action: "ask", question: "Jane Doe attendance" })).json();
    assert.equal(result.code, code);
    assert.equal(result.requestId, logs[0].requestId);
    assert.doesNotMatch(JSON.stringify(logs), /private-error|private-reason|Jane Doe|provider-test-value|private-id/);
  }
});
