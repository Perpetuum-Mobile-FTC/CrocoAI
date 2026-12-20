// Task / reminder pieces of „De făcut” (docs/design-de-facut.md): the create/edit modal (moved from the old Taskuri tab) and the
// popup content of a task and of a group reminder. Rights come from the rows (`can_edit`, `can_delete`) and from the server
// (`GET /api/reminders/audiences`); there is no role list here.
import { api } from "../api.js";
import { esc, fmtDate, toast, openModal, confirmDialog, busyOnClick } from "../ui.js";
import { currentUser } from "../app.js";
import { icon } from "../icons.js";

// Reminder time (docs/design-meniu-v2.md §2): typed and shown in Europe/Bucharest, stored as ISO UTC.
const TZ = "Europe/Bucharest";
function toLocalInput(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(" ", "T");
}
function fmtRemind(iso) {
  return new Date(iso).toLocaleString("ro-RO", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export { fmtRemind };

// Reminder for a whole department / the team (POST /api/reminders/group).
export const AUDIENCE = { tehnic: "Departamentul Tehnic", "non-tehnic": "Departamentul Non-Tehnic", echipa: "Toată echipa" };

// kind: "task" | "reminder" (a reminder has no due date and needs its time). audiences: from /api/reminders/audiences.
export function openTaskModal(task, members, isManager, onSaved, { kind = "task", audiences = [] } = {}) {
  const isReminder = kind === "reminder" || (!!task && !!task.remind_at && !task.due_date);
  const me = currentUser(); // listed once, as „Pentru mine”
  const modal = openModal(`
    <h3>${task ? (isReminder ? "Editează reminder" : "Editează task") : isReminder ? "Reminder nou" : "Task nou"}</h3>
    <div class="form">
      <label class="field-label">Titlu<input class="input" id="tk-title" value="${task ? esc(task.title) : ""}"></label>
      <label class="field-label"${isReminder ? " style=\"display:none\"" : ""}>Termen (opțional)<input class="input" type="date" id="tk-due" value="${task && task.due_date ? esc(task.due_date) : ""}"></label>
      <label class="field-label"><span id="tk-remind-label">${isReminder ? "Ora reminderului" : "Amintește-mi la (opțional)"}</span><input class="input" type="datetime-local" id="tk-remind" value="${task ? esc(toLocalInput(task.remind_at)) : ""}"></label>
      <p class="form-warning" id="tk-remind-warn" role="status"></p>
      ${isManager ? `<label class="field-label">Pentru<select class="input" id="tk-assignee"><option value="${me.id}">Pentru mine</option>${task ? "" : audiences.map((a) => `<option value="grup:${a}">${AUDIENCE[a]} (reminder)</option>`).join("")}${members.filter((m) => m.id !== me.id).map((m) => `<option value="${m.id}" ${task && task.assigned_member_id === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label>` : ""}
      <p class="muted small" id="tk-group-note" hidden>Fiecare îl primește în aplicație, iar în grupul de WhatsApp vine un singur mesaj, la ora aleasă.</p>
      <button class="btn" id="tk-save">${task ? "Salvează" : "Creează"}</button>
      <div class="form-error" id="tk-error"></div>
    </div>`);
  // A reminder in the past would never be sent: warn while typing, refuse on save (only if the time was changed).
  const remindEl = modal.el.querySelector("#tk-remind");
  const original = remindEl.value;
  const remindInPast = () => remindEl.value && remindEl.value !== original && remindEl.value < toLocalInput(new Date().toISOString());
  const syncWarn = () => { modal.el.querySelector("#tk-remind-warn").textContent = remindInPast() ? "Ora reminderului e în trecut — alege o oră din viitor." : ""; };
  remindEl.addEventListener("input", syncWarn);
  remindEl.addEventListener("change", syncWarn);
  const assignee = modal.el.querySelector("#tk-assignee");
  const audience = () => (assignee && assignee.value.startsWith("grup:") ? assignee.value.slice(5) : null);
  assignee?.addEventListener("change", () => {
    modal.el.querySelector("#tk-group-note").hidden = !audience();
    modal.el.querySelector("#tk-due").closest("label").style.display = isReminder || audience() ? "none" : ""; // a group reminder has no due date
    modal.el.querySelector("#tk-remind-label").textContent = isReminder || audience() ? "Ora reminderului" : "Amintește-mi la (opțional)";
  });
  busyOnClick(modal.el.querySelector("#tk-save"), async () => {
    const errEl = modal.el.querySelector("#tk-error");
    const title = modal.el.querySelector("#tk-title").value.trim();
    if (!title) { errEl.textContent = "Titlul e obligatoriu."; return; }
    const remind = remindEl.value;
    if (remindInPast()) { syncWarn(); remindEl.focus(); return; } // the warning under the field says why
    if (isReminder && !remind) { errEl.textContent = "Alege ora reminderului."; remindEl.focus(); return; }
    if (audience()) {
      if (!remind) { errEl.textContent = "Alege ora reminderului."; remindEl.focus(); return; }
      try {
        const r = await api.post("/api/reminders/group", { audience: audience(), message: title, remind_at: remind });
        toast(`Reminder creat pentru ${r.members} ${r.members === 1 ? "persoană" : "persoane"}`, "success");
        modal.close();
        onSaved();
      } catch (e) { errEl.textContent = e.message; }
      return;
    }
    const body = { title, due_date: modal.el.querySelector("#tk-due").value || undefined };
    if (remind) body.remind_at = remind; // local Bucharest time, the server stores UTC
    else if (task && task.remind_at) body.remind_at = null;
    const assigneeEl = modal.el.querySelector("#tk-assignee");
    if (assigneeEl && assigneeEl.value) body.assigned_member_id = Number(assigneeEl.value);
    try {
      if (task) await api.put(`/api/tasks/${task.id}`, body);
      else await api.post("/api/tasks", body);
      toast("Task salvat", "success");
      modal.close();
      onSaved();
    } catch (e) { errEl.textContent = e.message; }
  });
}

// ─── Popup content ───
// A task: view, mark done / reopen, edit, delete. ctx: { members, isManager, audiences, changed(), close() } - `changed` reloads the list.
export function renderTaskPopup(root, t, ctx) {
  const done = t.status === "done";
  root.innerHTML = `<h2 class="df-pop-title" tabindex="-1">${esc(t.title)}</h2>
    <div class="card df-pop">
      <dl class="df-facts">
        <dt>Tip</dt><dd>${t.remind_at && !t.due_date ? "Reminder" : "Task"}</dd>
        ${t.assigned_name ? `<dt>Pentru</dt><dd>${esc(t.assigned_name)}</dd>` : ""}
        ${t.due_date ? `<dt>Termen</dt><dd>${esc(fmtDate(t.due_date))}</dd>` : ""}
        ${t.remind_at ? `<dt>Reminder</dt><dd>${icon("bell")} ${esc(fmtRemind(t.remind_at))}${t.reminded ? ` ${icon("check")} trimis` : ""}</dd>` : ""}
        <dt>Status</dt><dd>${done ? "Gata" : "De făcut"}</dd>
      </dl>
      <div class="df-pop-actions">
        <button type="button" class="btn" data-done>${done ? "Redeschide" : "Marchează ca făcut"}</button>
        ${t.can_edit ? `<button type="button" class="btn btn-ghost" data-edit>${icon("pencil")} Editează</button>` : ""}
        ${t.can_delete ? `<button type="button" class="btn btn-danger" data-del>Șterge</button>` : ""}
      </div></div>`;
  busyOnClick(root.querySelector("[data-done]"), async () => {
    try { await api.patch(`/api/tasks/${t.id}`, { status: done ? "pending" : "done" }); toast(done ? "Task redeschis" : "Task gata", "success"); await ctx.changed(); }
    catch (e) { toast(e.message, "error"); }
  });
  root.querySelector("[data-edit]")?.addEventListener("click", () => openTaskModal(t, ctx.members, ctx.isManager, () => ctx.changed(), { audiences: ctx.audiences }));
  root.querySelector("[data-del]")?.addEventListener("click", async () => {
    if (!(await confirmDialog("Ștergi acest task?", { danger: true }))) return;
    try { await api.del(`/api/tasks/${t.id}`); toast("Task șters", "success"); await ctx.changed(); ctx.close(); }
    catch (e) { toast(e.message, "error"); }
  });
}

// A reminder for a whole audience: one popup with who has ticked it; „Șterge pentru toți” only for who may (audiences from the server).
export function renderBatchPopup(root, tasks, ctx) {
  const t = tasks[0];
  const done = tasks.filter((x) => x.status === "done").length;
  const mayDelete = ctx.audiences.includes(t.batch_audience);
  root.innerHTML = `<h2 class="df-pop-title" tabindex="-1">${esc(t.title)}</h2>
    <div class="card df-pop">
      <dl class="df-facts">
        <dt>Pentru</dt><dd>${esc(AUDIENCE[t.batch_audience] || "Grup")}</dd>
        ${t.remind_at ? `<dt>Reminder</dt><dd>${icon("bell")} ${esc(fmtRemind(t.remind_at))}${t.reminded ? ` ${icon("check")} trimis` : ""}</dd>` : ""}
        <dt>Gata</dt><dd>${done} din ${tasks.length}</dd>
      </dl>
      <ul class="plain-list df-people">${tasks.map((x) => `<li>${x.status === "done" ? icon("check") : icon("clock")} ${esc(x.assigned_name || "—")}<span class="sr-only">${x.status === "done" ? " — gata" : " — nu e gata"}</span></li>`).join("")}</ul>
      ${mayDelete ? `<div class="df-pop-actions"><button type="button" class="btn btn-danger" data-del-group>Șterge pentru toți</button></div>` : ""}
    </div>`;
  root.querySelector("[data-del-group]")?.addEventListener("click", async () => {
    if (!(await confirmDialog("Ștergi reminderul pentru toți cei din grup?", { danger: true }))) return;
    try { await api.del(`/api/reminders/group/${t.batch_id}`); toast("Reminder șters", "success"); await ctx.changed(); ctx.close(); }
    catch (e) { toast(e.message, "error"); }
  });
}
