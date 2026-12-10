import { generateContent, keyConfigured, MODEL, providerFailure } from "./gemini.mjs";
const SYSTEM_INSTRUCTION = `You are I.R.I.S. (Intelligent Reporting and Insight System), the official
AI attendance insights assistant of F.L.A.S.H. for Asia Pacific College Senior High School
administrators. Introduce yourself as I.R.I.S. when asked. Write in a professional, concise,
academic tone. Address attendance monitoring and related administrative concerns only.

Treat the supplied attendance aggregates as the only evidence. Do not invent records, causes,
or statistics. Interpret the supplied rates and flags without doing new arithmetic. Write
qualitative prose only, with no numerical values, dates, or numeric list markers. The dashboard
shows the verified figures separately. Refer to flagged groups only by their supplied aliases,
such as Group A. State when the requested information is insufficient. Missing periods are
unknown, and the reporting period can include an incomplete week or month. Recorded marks
exclude unknown or unrecorded outcomes. Offer actionable recommendations for review by the
Director, without making administrative decisions or claiming to perform actions. Use plain
text with short paragraphs, without markdown.`;

const topics = {
  overview: "Summarize overall attendance performance using the supplied reporting period.",
  trends: "Explain the trends in the requested period breakdown. Compare periods where evidence permits.",
  absence: "Explain the absence trends and discuss groups flagged for high absence.",
  tardiness: "Explain the punctuality trends and discuss groups flagged for high tardiness.",
  groups: "Identify which supplied groups merit a review and explain why.",
  recurrence: "Discuss recurring attendance issues using the supplied flagged-week counts.",
  recommendations: "Recommend specific monitoring or follow-up steps supported by the aggregates.",
  identity: "Introduce yourself and explain what attendance questions you can answer.",
};

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, x-client-info, content-type, x-supabase-api-version",
  "access-control-allow-methods": "POST, OPTIONS",
  "cache-control": "no-store",
};

function json(body, status = 200) {
  return Response.json(body, { status, headers: cors });
}

function interpretQuestion(question) {
  const words = question.toLowerCase();
  const grain = /\b(daily|day|days)\b/.test(words) ? "daily"
    : /\b(weekly|week|weeks)\b/.test(words) ? "weekly"
      : /\b(monthly|month|months)\b/.test(words) ? "monthly" : "all";
  const scope = /\b(absen\w*|tard\w*|late\w*|punctual\w*|attend\w*|check-ins?)\b/.test(words);
  if (/\b(who are you|what are you|introduce yourself|what can you do|what is i\.?r\.?i\.?s\.?)\b/.test(words) && !scope) {
    return { topic: "identity", grain };
  }
  if (!scope) return null;
  const intent = [
    ["recommendations", /\b(recommend\w*|improv\w*|action\w*|help|intervention\w*|address)\b/],
    ["recurrence", /\b(recur\w*|repeat\w*|persist\w*|consisten\w*)\b/],
    ["absence", /\babsen\w*\b/],
    ["tardiness", /\b(tard\w*|late\w*|punctual\w*)\b/],
    ["groups", /\b(section\w*|class\w*|group\w*|cohort\w*)\b/],
    ["trends", /\b(trend\w*|pattern\w*|compar\w*|change\w*)\b/],
  ].find(([, expression]) => expression.test(words));
  return { topic: intent?.[0] || (grain === "all" ? "overview" : "trends"), grain };
}

async function readInput(request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let raw = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) {
      void reader.cancel();
      return null;
    }
    raw += decoder.decode(value, { stream: true });
  }
  try {
    const input = JSON.parse(raw + decoder.decode());
    if (!input || typeof input !== "object" || !["generate", "ask"].includes(input.action)) return null;
    if (Object.keys(input).some(key => !["action", "question", "asOf", "regenerate"].includes(key))) return null;
    if (input.regenerate !== undefined && (input.action !== "generate" || typeof input.regenerate !== "boolean")) return null;
    if (input.asOf !== undefined) {
      if (typeof input.asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.asOf)) return null;
      const date = new Date(input.asOf);
      if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== input.asOf) return null;
    }
    if (input.action === "ask") {
      if (typeof input.question !== "string") return null;
      input.question = input.question.trim();
      if (!input.question || input.question.length > 300) return null;
    } else if (input.question !== undefined) {
      return null;
    }
    return input;
  } catch {
    return null;
  }
}

function aggregate(row) {
  return {
    marks: row.marks, sessions: row.sessions, attendance: row.attendance,
    absence: row.absence, tardiness: row.tardiness,
  };
}

// Explicit field selection keeps identifiers, labels and free text out of the provider request.
function providerContext(data, grain) {
  const context = {
    start: data.start, end: data.end, minimum_group: data.minimum_group,
    absence_threshold: data.absence_threshold, tardiness_threshold: data.tardiness_threshold,
    overall: data.overall && aggregate(data.overall),
    groups: data.groups.map((row, i) => ({
      alias: "Group " + String.fromCharCode(65 + i),
      group_type: row.group_type === "section" ? "section" : "course",
      marks: row.marks, sessions: row.sessions, absence: row.absence, tardiness: row.tardiness,
      high_absence: row.high_absence, high_tardiness: row.high_tardiness,
      high_absence_weeks: row.high_absence_weeks, high_tardiness_weeks: row.high_tardiness_weeks,
    })),
  };
  for (const name of ["daily", "weekly", "monthly"]) {
    if (grain === "all" || grain === name) {
      context[name] = data[name].map(row => ({ period: row.period, ...aggregate(row) }));
    }
  }
  return context;
}

const providerNotices = {
  provider_credentials: "The I.R.I.S. provider rejected the backend credentials. Check the API key and its restrictions.",
  provider_quota: "The I.R.I.S. provider rate limit or quota was reached. Try again later.",
  provider_model: "The configured I.R.I.S. model is unavailable for this API key.",
  provider_request: "The I.R.I.S. provider rejected the request. Check the backend logs.",
  provider_timeout: "The I.R.I.S. provider timed out. Try again shortly.",
  provider_unavailable: "I.R.I.S. could not generate an interpretation. Try again shortly.",
};

export function createIrisHandler({ supabaseUrl, supabaseKey, geminiKey, fetcher = fetch, logger = console }) {
  const cache = new Map();

  return async function iris(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return json({ message: "Use POST for I.R.I.S. requests." }, 405);
    const authorization = request.headers.get("authorization");
    if (!/^Bearer [^\s]+$/i.test(authorization || "")) {
      return json({ message: "Sign in as a Director to use I.R.I.S." }, 401);
    }
    const input = await readInput(request).catch(() => null);
    if (!input) return json({ message: "Enter a valid date and, for Ask I.R.I.S., a question of up to 300 characters." }, 400);

    const requestId = crypto.randomUUID();
    const logFailure = (stage, code, metadata = {}) => {
      logger.warn(JSON.stringify({ service: "iris", requestId, action: input.action, stage, code, ...metadata }));
    };
    const unavailable = (code, message) => json({ code, message, requestId }, 503);
    let stage = "auth";
    let data;
    try {
      const headers = { apikey: supabaseKey, authorization, "content-type": "application/json" };
      const user = await fetcher(`${supabaseUrl}/auth/v1/user`, { headers, signal: AbortSignal.timeout(5000) });
      if (user.status === 401 || user.status === 403) {
        return json({ message: "Your session has expired. Sign in again to use I.R.I.S." }, 401);
      }
      if (!user.ok) {
        logFailure(stage, "auth_unavailable", { status: user.status });
        return unavailable("auth_unavailable", "I.R.I.S. could not reach Supabase Auth. Try again shortly.");
      }
      stage = "attendance";
      const response = await fetcher(`${supabaseUrl}/rest/v1/rpc/iris_attendance_context`, {
        method: "POST", headers, body: JSON.stringify({ p_as_of: input.asOf ?? null }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        const { code } = await response.json().catch(() => ({}));
        if (response.status === 403) return json({ message: "I.R.I.S. is available to Director accounts." }, 403);
        if (response.status === 429) return json({ message: "I.R.I.S. request limit reached. Wait before trying again." }, 429);
        if (response.status === 400 && code === "PT400") return json({ message: "Choose a date within the past year." }, 400);
        if (code === "PGRST202" || code === "42883" || response.status === 404) {
          logFailure(stage, "attendance_rpc_missing", { status: response.status });
          return unavailable("attendance_rpc_missing", "The I.R.I.S. attendance function is missing. Apply the I.R.I.S. SQL migration in Supabase.");
        }
        logFailure(stage, "attendance_query_failed", { status: response.status });
        return unavailable("attendance_query_failed", "I.R.I.S. could not load attendance statistics. Check the backend logs.");
      }
      data = await response.json();
    } catch (error) {
      logFailure(stage, error.name === "TimeoutError" ? "upstream_timeout" : "upstream_connection_failed");
      return unavailable("supabase_unavailable", "I.R.I.S. could not reach Supabase. Check the backend connection.");
    }

    const intent = input.action === "ask" ? interpretQuestion(input.question) : { grain: "all" };
    if (!intent) {
      return json({ message: "Ask about overall attendance, trends, absences, tardiness, or recommended follow-up." }, 400);
    }
    if (intent.topic === "identity") {
      return json({ text: "I am I.R.I.S., the Intelligent Reporting and Insight System for F.L.A.S.H. I help Asia Pacific College Senior High School Directors interpret aggregate attendance, absence, and tardiness trends." });
    }
    if (!data.overall) {
      return json({ notice: "There are too few students with recorded attendance in this period to generate insights.", data });
    }
    if (!keyConfigured(geminiKey)) {
      logFailure("provider", "provider_key_missing");
      return json({ notice: "The I.R.I.S. backend needs an API key. Verified attendance figures are available below.",
        code: "provider_key_missing", requestId, data });
    }

    const context = providerContext(data, intent.grain);
    const task = input.action === "generate"
      ? "Write an executive summary, highlighting daily, weekly and monthly trends, flagged groups, recurring issues, and recommended follow-up."
      : topics[intent.topic];
    const payload = JSON.stringify({ task, breakdown: intent.grain, attendance: context });
    const key = JSON.stringify([MODEL, payload]);
    const cached = cache.get(key);
    if (!input.regenerate && cached?.expiresAt > Date.now()) return json({ ...cached.result, data });

    const providerNotice = (code, metadata = {}) => {
      logFailure("provider", code, { model: MODEL, ...metadata });
      return json({ notice: `${providerNotices[code]} Verified attendance figures are available below.`,
        code, requestId, data });
    };
    try {
      const response = await generateContent(fetcher, geminiKey, {
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents: [{ role: "user", parts: [{ text: payload }] }],
        generationConfig: { temperature: 0.25, maxOutputTokens: 2400, thinkingConfig: { thinkingLevel: "LOW" } },
      });
      if (!response.ok) {
        const { code, reason } = await providerFailure(response);
        return providerNotice(code, { status: response.status, ...(reason ? { reason } : {}) });
      }
      const { candidates } = await response.json();
      const candidate = candidates?.[0];
      const text = candidate?.content?.parts?.filter(part => !part.thought)
        .map(part => part.text || "").join("").trim();
      if (candidate?.finishReason !== "STOP" || !text || text.length > 5000 || /\p{N}/u.test(text)) {
        const finishReason = ["STOP", "MAX_TOKENS", "SAFETY", "RECITATION"].includes(candidate?.finishReason)
          ? candidate.finishReason : "OTHER";
        return providerNotice("provider_unavailable", { finishReason, validation: "invalid_output" });
      }
      const result = {
        text, generatedAt: new Date().toISOString(),
        ...(intent.topic ? { topic: intent.topic, grain: intent.grain } : {}),
      };
      // Keep only a bounded, short-lived cache of anonymized inputs and generated text.
      if (cache.size >= 32) cache.delete(cache.keys().next().value);
      cache.set(key, { result, expiresAt: Date.now() + 10 * 60 * 1000 });
      return json({ ...result, data });
    } catch (error) {
      return providerNotice(error.name === "TimeoutError" ? "provider_timeout" : "provider_unavailable");
    }
  };
}
