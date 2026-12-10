// Shared professor/director report library. The RPC enforces scope server-side.
window.openFormalReports = async function (director = false) {
  if (document.querySelector("#formalReports")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "formalReports";
  dialog.className = "formal-reports";
  dialog.setAttribute("aria-labelledby", "formalReportsTitle");
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.innerHTML = `<header class="formal-reports__header">
      <h2 id="formalReportsTitle" class="formal-reports__title"><i class="ph-duotone ph-file-text" aria-hidden="true"></i>Attendance reports</h2>
      <button type="button" class="btn ghost" data-action="close"><i class="ph-bold ph-x" aria-hidden="true"></i>Close</button>
    </header>
    <p class="formal-reports__status" role="status"></p>
    <section class="formal-reports__body"></section>`;
  dialog.showModal();
  const body = dialog.querySelector("section");
  const status = dialog.querySelector("[role=status]");
  const escape = value => String(value ?? "").replace(/[&<>"']/g, ch =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
  const button = (action, label, variant = "ghost") =>
    `<button type="button" class="btn ${variant}" data-action="${action}">${label}</button>`;
  const period = report => `${escape(report.period_start)} &ndash; ${escape(report.period_end)}`;
  let courses, reports, selected, archived = false, busy = false;
  async function rpc(action, params = {}) {
    const sb = window.FlashBackend?.supabase;
    if (!sb) throw new Error("Database connection is not ready.");
    const { data, error } = await sb.rpc("manage_attendance_report", {action, params});
    if (error) throw error;
    return data;
  }
  async function library() {
    reports = await rpc("list");
    selected = null;
    const subset = reports.filter(r => r.archived === archived);
    body.innerHTML = `<div class="formal-reports__heading">
      <h3>${archived ? "Archived" : "Active"} reports</h3>
      ${button("toggle", archived ? "View active reports" : "View archived reports")}
    </div>
    ${subset.length ? `<ul class="formal-reports__list">${subset.map(report => `<li>
      <button type="button" class="formal-reports__item" data-action="view" data-id="${escape(report.id)}">
        <strong>${escape(report.title)}</strong>
        <span class="formal-reports__meta">${period(report)}</span>
        <i class="ph-bold ph-caret-right" aria-hidden="true"></i>
      </button>
    </li>`).join("")}</ul>` : `<p class="formal-reports__empty">No ${archived ? "archived" : "active"} reports.</p>`}
    <div class="formal-reports__actions">
      ${button("new", '<i class="ph-bold ph-plus" aria-hidden="true"></i>Generate report', "")}
    </div>`;
  }
  function editor() {
    body.innerHTML = `<form class="formal-reports__form">
      <h3>${selected ? "Edit report" : "Generate report"}</h3>
      <label class="formal-reports__field">Report title
        <input name="title" maxlength="150" required value="${escape(selected?.title)}">
      </label>
      ${selected ? "" : `<label class="formal-reports__field">${director ? "Strand" : "Class"}
        <select name="${director ? "strand" : "course"}">
          <option value="${director ? "all" : ""}">${director ? "All strands" : "All my available classes"}</option>
          ${courses.map(c => `<option value="${escape(c.id)}">${escape(c.label)}</option>`).join("")}
        </select>
      </label>
      <div class="formal-reports__dates">
        <label class="formal-reports__field">Period start <input name="start" type="date" required></label>
        <label class="formal-reports__field">Period end <input name="end" type="date" required></label>
      </div>`}
      <label class="formal-reports__field">Report notes
        <textarea name="notes" rows="3" maxlength="3000">${escape(selected?.notes)}</textarea>
      </label>
      <div class="formal-reports__actions">
        ${button("back", "Back")}
        <button class="btn" type="submit">${selected ? "Save changes" : "Generate and save"}</button>
      </div>
    </form>`;
    body.querySelector('[name="title"]').focus();
  }
  const headings = () => [selected?.summary?.[0]?.strand ? "Strand" : "Class","Sessions","Present","Late","Absent"];
  function rows() {
    return selected.summary.map(r => [r.strand === "ABD" ? "ABM" : (r.strand ?? r.class),r.sessions,r.present,r.late,r.absent]);
  }
  function reportHtml() {
    return `<div class="formal-reports__detail">
      <h3>${escape(selected.title)}</h3>
      <p class="formal-reports__meta">${period(selected)} &middot; Completed sessions (Philippine time)</p>
      ${selected.notes ? `<p class="formal-reports__notes">${escape(selected.notes)}</p>` : ""}
      <div class="formal-reports__table">
        <table>
          <thead><tr>${headings().map(h => `<th scope="col">${h}</th>`).join("")}</tr></thead>
          <tbody>${rows().map(row => `<tr>${row.map(cell => `<td>${escape(cell)}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>
      </div>
    </div>`;
  }
  function exportCsv() {
    const records = [[selected.title],[selected.period_start,selected.period_end],[selected.notes],headings(),...rows()];
    const csv = records.map(row => row.map(value => {
      const field = String(value);
      return '"' + (/^[\s]*[=+@-]/.test(field) ? "'" : "") + field.replace(/"/g,'""') + '"';
    }).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"}));
    const a = document.createElement("a"); a.href=url; a.download="attendance-report-"+selected.id+".csv"; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function perform(work) {
    if (busy) return;
    busy=true; status.textContent="Loading…";
    try { await work(); status.textContent=""; }
    catch (e) { status.textContent=e.message || "Unable to load report."; }
    finally { busy=false; }
  }
  dialog.onclick = event => {
    const btn = event.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action==="close") return dialog.close();
    void perform(async () => {
      if (action==="new" || action==="edit") return editor();
      if (action==="view") {
        selected=reports.find(r=>r.id===btn.dataset.id);
        body.innerHTML = `${reportHtml()}
          <div class="formal-reports__actions">
            ${button("back", "Back")}
            ${button("csv", "Export CSV")}
            ${button("print", "Print / PDF")}
            ${selected.archived ? button("unarchive", "Unarchive", "") : button("edit", "Edit") + button("archive", "Archive", "")}
          </div>`;
        return;
      }
      if (action==="csv") return exportCsv();
      if (action==="print") {
        const page=window.open("","_blank");
        if (!page) throw new Error("Allow pop-ups to print this report.");
        page.document.title=selected.title;
        page.document.body.innerHTML="<style>body{font:14px sans-serif}.formal-reports__notes{white-space:pre-wrap}table{border-collapse:collapse}td,th{border:1px solid;padding:8px}</style>"+reportHtml();
        page.focus(); page.print(); return;
      }
      if (action==="toggle") archived=!archived;
      if (action === "archive" || action === "unarchive") {
        await rpc(action === "unarchive" ? "restore" : action, {id: selected.id, revision: selected.revision});
      }
      await library();
    });
  };
  dialog.onsubmit = event => {
    event.preventDefault();
    const params=Object.fromEntries(new FormData(event.target));
    void perform(async () => {
      if (selected) await rpc("edit",{...params,id:selected.id,revision:selected.revision});
      else { await rpc("generate",{...params,course:params.course || null}); archived=false; }
      await library();
    });
  };
  await perform(async () => { courses=await rpc(director ? "strands" : "courses"); await library(); });
};
