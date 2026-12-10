export const MODEL = "gemini-3.6-flash";

export function generateContent(fetcher, apiKey, body, timeout = 45000) {
  return fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey.trim() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
}

export function keyConfigured(key) {
  return Boolean(key?.trim() && key.trim() !== "YOUR_API_KEY_HERE");
}

export async function providerFailure(response) {
  const { error } = await response.json().catch(() => ({}));
  const reason = error?.details?.find?.(detail => detail?.reason)?.reason;
  const credentialReason = ["API_KEY_INVALID", "API_KEY_EXPIRED", "API_KEY_SERVICE_BLOCKED", "API_KEY_HTTP_REFERRER_BLOCKED",
    "API_KEY_IP_ADDRESS_BLOCKED", "API_KEY_ANDROID_APP_BLOCKED", "API_KEY_IOS_APP_BLOCKED",
    "SERVICE_DISABLED", "CONSUMER_INVALID", "CREDENTIALS_MISSING"].includes(reason);
  if (credentialReason || response.status === 401 || response.status === 403) {
    return { code: "provider_credentials", ...(credentialReason ? { reason } : {}) };
  }
  if (response.status === 429) return { code: "provider_quota" };
  if (response.status === 404) return { code: "provider_model" };
  if (response.status === 400) return { code: "provider_request" };
  return { code: "provider_unavailable" };
}
