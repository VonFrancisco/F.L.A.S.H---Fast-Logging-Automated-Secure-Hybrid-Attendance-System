window.FlashIris = (() => {
  const timeZone = "Asia/Manila";
  const dateFormat = new Intl.DateTimeFormat("en-PH", {
    timeZone, year: "numeric", month: "long", day: "numeric",
  });
  const timeFormat = new Intl.DateTimeFormat("en-PH", {
    timeZone, dateStyle: "medium", timeStyle: "short",
  });
  const topics = {
    overview: "Attendance performance",
    trends: "Attendance trends",
    absence: "Absence",
    tardiness: "Tardiness",
    groups: "Sections and courses",
    recurrence: "Recurring issues",
    recommendations: "Recommended follow-up",
  };
  const results = { generate: {}, ask: {} };
  const localPreview = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  let asOf;
  let pending;
  let mounted;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function manilaToday() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts().map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function formatDate(value) {
    return dateFormat.format(new Date(`${value}T00:00:00+08:00`));
  }

  function table(title, headings, rows) {
    const wrap = element("div", "", "iris-table-wrap");
    const grid = element("table");
    const header = grid.createTHead().insertRow();
    for (const heading of headings) {
      const label = element("th", heading);
      label.scope = "col";
      header.append(label);
    }
    const body = grid.createTBody();
    for (const row of rows) {
      const line = body.insertRow();
      for (const value of row) line.insertCell().textContent = value;
    }
    grid.createCaption().textContent = title;
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", title);
    wrap.append(grid);
    return wrap;
  }

  function verifiedFigures(data, grain = "all") {
    if (!data.overall) return null;
    const details = element("details", "", "iris-evidence");
    const overall = data.overall;
    const percent = value => `${Number(value).toFixed(1)}%`;
    details.append(
      element("summary", "Verified attendance figures"),
      element("p", `${formatDate(data.start)} to ${formatDate(data.end)} · Philippine time`),
      element("p", `Attendance ${percent(overall.attendance)} · Absence ${percent(overall.absence)} · Tardiness ${percent(overall.tardiness)}`),
      element("p", `Based on ${overall.marks.toLocaleString()} recorded marks across ${overall.sessions.toLocaleString()} completed sessions. Each reported group or period includes at least ${data.minimum_group} students.`),
    );
    for (const [key, title] of [["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]]) {
      if ((grain !== "all" && grain !== key) || !data[key].length) continue;
      details.append(table(title, ["Period starting", "Marks", "Attendance", "Absence", "Tardiness"],
        data[key].map(row => [formatDate(row.period), row.marks, percent(row.attendance), percent(row.absence), percent(row.tardiness)])));
    }
    const thresholds = `Review thresholds are ${data.absence_threshold}% absence or ${data.tardiness_threshold}% tardiness. A recurring flag requires at least two weeks at the threshold.`;
    details.append(element("p", data.groups.length ? thresholds : `No eligible sections or courses met the review criteria. ${thresholds}`));
    if (data.groups.length) {
      details.append(table("Flagged sections and courses",
        ["Group", "Type", "Absence", "Tardiness", "High-absence weeks", "High-tardiness weeks"],
        data.groups.map((row, index) => [
          `Group ${String.fromCharCode(65 + index)} · ${row.label}`,
          row.group_type === "section" ? "Section" : "Course",
          percent(row.absence), percent(row.tardiness), row.high_absence_weeks, row.high_tardiness_weeks,
        ])));
    }
    return details;
  }

  function renderResult(container, result, emptyText = "") {
    const { response } = result;
    container.replaceChildren();
    container.hidden = !response && !emptyText;
    if (!response) {
      container.textContent = emptyText;
      return;
    }
    if (response.topic && topics[response.topic]) {
      const grain = response.grain === "all" ? "" : ` · ${response.grain}`;
      container.append(element("strong", topics[response.topic] + grain));
    }
    if (response.data?.end) container.append(element("p", `Reporting through ${formatDate(response.data.end)}`));
    const notice = response.notice && response.requestId
      ? `${response.notice} (Request ${response.requestId})` : response.notice;
    for (const paragraph of (response.text || notice || "").split(/\n\s*\n/)) {
      if (paragraph.trim()) container.append(element("p", paragraph.trim()));
    }
    const figures = response.data && verifiedFigures(response.data, response.grain);
    if (figures) container.append(figures);
  }

  function render() {
    if (!mounted?.root.isConnected) return;
    const { date, generate, ask, timestamp, summary, answer, summaryStatus, askStatus } = mounted;
    date.disabled = generate.disabled = ask.disabled = Boolean(pending);
    generate.textContent = results.generate.lastGenerated ? "Regenerate Insights" : "Generate Insights";
    timestamp.textContent = results.generate.lastGenerated
      ? `Last generated ${timeFormat.format(new Date(results.generate.lastGenerated))} (Philippine time)`
      : "";
    for (const [action, status] of [["generate", summaryStatus], ["ask", askStatus]]) {
      const loading = pending === action;
      const { error } = results[action];
      status.toggleAttribute("data-loading", loading);
      status.toggleAttribute("data-error", Boolean(error));
      status.textContent = loading
        ? (action === "generate" ? "Generating attendance insights…" : "Reviewing attendance statistics…")
        : error || "";
    }
    renderResult(summary, results.generate, "Generate a summary of recorded attendance.");
    renderResult(answer, results.ask);
  }

  function responseError(payload, status) {
    if (status === 401) return new Error(payload?.message || "Your session has expired. Sign in again to use I.R.I.S.");
    if (status === 404) return new Error(localPreview
      ? "The local I.R.I.S. route is missing. Restart the backend from the repository root."
      : "The I.R.I.S. Edge Function is not deployed to this Supabase project.");
    if (payload?.message) return new Error(payload.message + (payload.requestId ? ` (Request ${payload.requestId})` : ""));
    return new Error("I.R.I.S. could not complete the request. Check the backend logs.");
  }

  async function requestInsights(client, body) {
    if (!localPreview) {
      const { data, error } = await client.functions.invoke("iris", { body });
      if (error) {
        const payload = await error.context?.json?.().catch(() => null);
        throw responseError(payload, error.context?.status);
      }
      return data;
    }
    const { data, error } = await client.auth.getSession();
    if (error || !data?.session?.access_token) throw responseError(null, 401);
    let response;
    try {
      response = await fetch("http://127.0.0.1:8787/functions/v1/iris", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("The local I.R.I.S. backend is unreachable. Run node supabase/functions/iris/local.mjs and leave it running.");
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw responseError(payload, response.status);
    return payload;
  }

  async function run(action, question) {
    if (pending || !mounted.date.reportValidity()) return;
    const result = results[action];
    const body = {
      action, asOf: mounted.date.value,
      ...(action === "ask" ? { question } : { regenerate: Boolean(result.lastGenerated) }),
    };
    pending = action;
    result.error = null;
    render();
    try {
      const client = window.FlashBackend?.supabase;
      if (!client) throw new Error("The attendance service is still loading. Try again shortly.");
      const data = await requestInsights(client, body);
      if (!data?.text && !data?.notice) throw new Error("I.R.I.S. returned an incomplete response. Try again shortly.");
      result.response = data;
      if (data.generatedAt) result.lastGenerated = data.generatedAt;
    } catch (error) {
      result.error = error.message || "I.R.I.S. is temporarily unavailable.";
    } finally {
      pending = null;
      render();
    }
  }

  function mount(root) {
    if (!root) return;
    const get = selector => root.querySelector(selector);
    const date = get("[data-iris-date]");
    const form = get("[data-iris-ask]");
    const today = manilaToday();
    const earliest = new Date(`${today}T00:00:00Z`);
    earliest.setUTCDate(earliest.getUTCDate() - 365);
    date.min = earliest.toISOString().slice(0, 10);
    date.max = today;
    date.value = asOf || today;
    date.addEventListener("change", () => { asOf = date.value; });
    mounted = {
      root, date, generate: get("[data-iris-generate]"), ask: form.querySelector("button"),
      timestamp: get("[data-iris-timestamp]"), summary: get("[data-iris-summary]"),
      summaryStatus: get("[data-iris-summary-status]"), answer: get("[data-iris-answer]"),
      askStatus: get("[data-iris-ask-status]"),
    };
    mounted.generate.addEventListener("click", () => { void run("generate"); });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const question = form.elements.question.value.trim();
      if (question) void run("ask", question);
      else {
        results.ask.error = "Enter an attendance question.";
        render();
      }
    });
    render();
  }

  return { mount };
})();
