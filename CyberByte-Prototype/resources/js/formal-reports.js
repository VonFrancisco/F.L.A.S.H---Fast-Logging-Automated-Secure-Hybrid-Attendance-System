// Shared professor/director report library. The RPC enforces scope server-side.
window.openFormalReports = async function (director = false) {
  if (document.querySelector("#formalReports")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "formalReports";
  dialog.setAttribute("aria-label", "Manage attendance reports");
  dialog.style.cssText = "margin:auto;width:min(94vw,760px);max-height:88vh;overflow:auto;padding:24px;border:1px solid #ccc;border-radius:16px";
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.innerHTML = `<header style="display:flex;justify-content:space-between;align-items:center"><h2>Attendance reports</h2><button class="btn ghost" data-action="close">Close</button></header>
    <p role="status" aria-live="polite"></p><section></section>`;
  dialog.showModal();
  const body = dialog.querySelector("section");
  const status = dialog.querySelector("[role=status]");
  const escape = value => String(value ?? "").replace(/[&<>"']/g, ch =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
  const button = (action, label) => `<button type="button" class="btn ghost" data-action="${action}">${label}</button>`;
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
    body.innerHTML = button("new","Generate report") + button("toggle",archived ? "View active reports" : "View archived reports") +
      `<h3>${archived ? "Archived" : "Active"} reports</h3>` +
      (subset.map(r => `<p><button class="btn ghost" data-action="view" data-id="${escape(r.id)}">${escape(r.title)}</button> ${escape(r.period_start)} – ${escape(r.period_end)}</p>`).join("") || "<p>No reports yet.</p>");
  }
  function editor() {
    body.innerHTML = `<form><h3>${selected ? "Edit report" : "Generate report"}</h3>
      <p><label>Report title <input name="title" maxlength="150" required value="${escape(selected?.title)}"></label></p>
      ${selected ? "" : `<p><label>${director ? "Strand" : "Class"} <select name="${director ? "strand" : "course"}"><option value="${director ? "all" : ""}">${director ? "All strands" : "All my available classes"}</option>${courses.map(c => `<option value="${escape(c.id)}">${escape(c.label)}</option>`).join("")}</select></label></p>
      <p><label>Period start <input name="start" type="date" required></label> <label>Period end <input name="end" type="date" required></label></p>`}
      <p><label>Report notes <textarea name="notes" maxlength="3000">${escape(selected?.notes)}</textarea></label></p>
      <button class="btn" type="submit">${selected ? "Save changes" : "Generate and save"}</button> ${button("back","Back")}</form>`;
  }
  const headings = () => [selected?.summary?.[0]?.strand ? "Strand" : "Class","Sessions","Present","Late","Absent"];
  function rows() {
    return selected.summary.map(r => [r.strand === "ABD" ? "ABM" : (r.strand ?? r.class),r.sessions,r.present,r.late,r.absent]);
  }
  function reportHtml() {
    return `<h2>${escape(selected.title)}</h2><p>${escape(selected.period_start)} – ${escape(selected.period_end)} · Completed sessions (Philippine time)</p>
      <p style="white-space:pre-wrap">${escape(selected.notes)}</p><table><thead><tr>${headings().map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>
      ${rows().map(row=>`<tr>${row.map(cell=>`<td>${escape(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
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
        body.innerHTML=reportHtml()+button("csv","Export CSV")+button("print","Print / PDF")+
          (selected.archived ? button("restore","Restore") : button("edit","Edit")+button("archive","Archive"))+button("back","Back");
        return;
      }
      if (action==="csv") return exportCsv();
      if (action==="print") {
        const page=window.open("","_blank");
        if (!page) throw new Error("Allow pop-ups to print this report.");
        page.document.title=selected.title;
        page.document.body.innerHTML="<style>body{font:14px sans-serif}table{border-collapse:collapse}td,th{border:1px solid;padding:8px}</style>"+reportHtml();
        page.focus(); page.print(); return;
      }
      if (action==="toggle") archived=!archived;
      if (action==="archive" || action==="restore") await rpc(action,{id:selected.id,revision:selected.revision});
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
