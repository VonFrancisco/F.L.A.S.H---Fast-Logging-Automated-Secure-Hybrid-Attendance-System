import { createIrisHandler } from "./handler.mjs";

const publishableKeys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");

Deno.serve(createIrisHandler({
  supabaseUrl: Deno.env.get("SUPABASE_URL"),
  supabaseKey: publishableKeys.default || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY"),
  geminiKey: Deno.env.get("GEMINI_API_KEY"),
}));
