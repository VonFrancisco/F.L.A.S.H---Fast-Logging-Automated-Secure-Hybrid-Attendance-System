import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { parseEnv } from "node:util";
import { supabaseUrl, supabaseKey } from "../../../CyberByte-Prototype/resources/js/supabase-config.mjs";
import { createIrisHandler } from "./handler.mjs";
import { generateContent, keyConfigured, MODEL, providerFailure } from "./gemini.mjs";

const host = "127.0.0.1";
const port = 8787;
const route = "/functions/v1/iris";
const envPath = new URL("../.env", import.meta.url);
const { GEMINI_API_KEY: geminiKey } = existsSync(envPath)
  ? parseEnv(readFileSync(envPath, "utf8")) : {};
const handle = createIrisHandler({ supabaseUrl, supabaseKey, geminiKey });

function localOrigin(origin) {
  try {
    const url = new URL(origin);
    return ["http:", "https:"].includes(url.protocol)
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      && origin === url.origin;
  } catch {
    return false;
  }
}

async function checkGemini() {
  if (!keyConfigured(geminiKey)) {
    console.error("Set GEMINI_API_KEY in supabase/functions/.env.");
    return 1;
  }
  try {
    const response = await generateContent(fetch, geminiKey, {
      contents: [{ parts: [{ text: "Reply with the single word Ready." }] }],
      generationConfig: { maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: "LOW" } },
    });
    if (!response.ok) {
      console.error(JSON.stringify({ model: MODEL, status: response.status, ...await providerFailure(response) }));
      return 1;
    }
    const data = await response.json();
    const generated = Boolean(data.candidates?.[0]?.content?.parts?.some(part => !part.thought && part.text?.trim()));
    console.log(JSON.stringify({ model: MODEL, status: response.status, generated }));
    return generated ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ model: MODEL, code: error.name === "TimeoutError"
      ? "provider_timeout" : "provider_connection_failed" }));
    return 1;
  }
}

if (process.argv.includes("--check-gemini")) {
  process.exitCode = await checkGemini();
} else {
  const server = createServer(async (incoming, outgoing) => {
    const origin = incoming.headers.origin;
    if (origin && !localOrigin(origin)) {
      outgoing.writeHead(403).end();
      return;
    }
    if (incoming.url === "/health" && incoming.method === "GET") {
      outgoing.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
        .end(JSON.stringify({ service: "iris", ready: true, geminiKeyConfigured: keyConfigured(geminiKey) }));
      return;
    }
    if (incoming.url !== route) {
      outgoing.writeHead(404).end();
      return;
    }
    try {
      const body = ["GET", "HEAD"].includes(incoming.method) ? null : Readable.toWeb(incoming);
      const result = await handle(new Request(`http://${host}:${port}${route}`, {
        method: incoming.method, headers: incoming.headers, body, duplex: "half",
      }));
      const headers = Object.fromEntries(result.headers);
      delete headers["access-control-allow-origin"];
      if (origin) headers["access-control-allow-origin"] = origin;
      headers.vary = "Origin";
      outgoing.writeHead(result.status, headers).end(Buffer.from(await result.arrayBuffer()));
    } catch {
      console.warn(JSON.stringify({ service: "iris", stage: "local_http", code: "request_failed" }));
      if (!outgoing.headersSent) outgoing.writeHead(500, origin ? { "access-control-allow-origin": origin } : {});
      outgoing.end();
    }
  });
  server.on("error", error => {
    console.error(error.code === "EADDRINUSE" ? `I.R.I.S. port ${port} is already in use.` : "I.R.I.S. could not start.");
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`I.R.I.S. listening at http://${host}:${port}${route}`);
    console.log(`Gemini key in supabase/functions/.env: ${keyConfigured(geminiKey) ? "configured" : "missing"}`);
  });
}
