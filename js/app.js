/* מסכים, לוח תכנון ואינטראקציה. התוכן ב-content.js והחוקים ב-rules.js */
(function () {
  var C = window.CONTENT, R = window.Rules, T = C.TEXTS;
  var root = document.getElementById("app");
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var mobileMq = window.matchMedia("(max-width: 900px)");
  function isMobile() { return mobileMq.matches; }

  var state;
  var uidSeq = 0, staffSeq = 0, taskSeq = 0;
  function defaultTasks() { return C.TASKS.map(function (t) { return Object.assign({}, t); }); }
  function freshState(keep) {
    var pool = C.SCENARIOS.slice();
    for (var i = pool.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
    var picked = pool.slice(0, Math.min(C.SCENARIOS_PER_RUN, pool.length))
      .sort(function (a, b) { return R.toMin(a.time) - R.toMin(b.time); });
    return {
      screen: "welcome",
      // שעות וצוות נשמרים גם כשמתחילים יום חדש
      day: keep ? keep.day : { start: C.DAY.start, end: C.DAY.end, slotMinutes: C.DAY.slotMinutes },
      staff: keep ? keep.staff : C.STAFF.map(function (s) { return Object.assign({}, s); }),
      // בנק המשימות ניתן לעריכה: הוספה, שינוי ומחיקה
      tasks: keep ? keep.tasks : defaultTasks(),
      editor: null, // { mode: "new" | "edit", id, confirm }
      settingsOpen: false,
      // בנק משימות מוגדל: חלון צף שאפשר להזיז ולשנות את גודלו
      bankFloating: keep ? keep.bankFloating : false,
      bank: keep && keep.bank ? keep.bank : null, // { x, y, w, h }
      plan: [],
      selected: null,
      checked: false,
      running: false,
      clock: -1,
      result: null,
      error: "",
      scenarios: picked,
      scenarioIndex: 0,
      scenarioChoice: null,
      scenarioResults: []
    };
  }

  /* התוכן עם השעות והצוות של היום הנוכחי */
  function cfg() { return Object.assign({}, C, { DAY: state.day, STAFF: state.staff, TASKS: state.tasks }); }
  function times() { return R.slotTimes(cfg()); }

  /* ---------- helpers ---------- */
  function icon(name, cls) {
    return '<svg viewBox="0 0 24 24" class="ic ' + (cls || "") + '" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (C.ICONS[name] || "") + "</svg>";
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function fill(tpl, v) { return tpl.replace(/\{(\w+)\}/g, function (_, k) { return v[k] != null ? v[k] : ""; }); }
  function slotEnd(slot, n) { return R.fmt(R.toMin(times()[slot]) + n * state.day.slotMinutes); }
  function stepIndex() { return { welcome: -1, briefing: 0, plan: 1, surprise: 2, summary: 3 }[state.screen]; }
  function liveResult() { return state.checked ? R.evaluatePlan(cfg(), state.plan) : null; }
  function timeOptions(from, to) {
    var out = [];
    for (var m = R.toMin(from); m <= R.toMin(to); m += state.day.slotMinutes) out.push(R.fmt(m));
    return out;
  }

  var toastTimer;
  function toast(msg) {
    var el = document.getElementById("toast");
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2800);
  }

  /* ---------- top bar ---------- */
  function renderTop() {
    var si = stepIndex();
    var res = state.result;
    var scenMin = 0;
    state.scenarioResults.forEach(function (r) { scenMin += R.scoreScenarioChoice(C, r.option).minutes; });
    var saved = res ? Math.max(0, C.SCORING.baselineDeadMinutes - res.lostMinutes - scenMin) : null;
    var clock = state.clock >= 0 ? times()[state.clock] : (state.screen === "surprise" ? state.scenarios[state.scenarioIndex].time : state.day.start);

    var steps = T.steps.map(function (s, i) {
      var cls = i < si ? "done" : i === si ? "current" : "";
      return '<li class="step ' + cls + '"' + (i === si ? ' aria-current="step"' : "") + '><span class="step-dot">' + (i < si ? icon("check") : (i + 1)) + '</span><span class="step-label">' + s + "</span></li>";
    }).join("");

    return '<header class="topbar"><div class="topbar-inner">' +
      '<div class="brand">' + icon("clock", "brand-ic") + "<span>" + T.appTitle + "</span></div>" +
      (si >= 0 ? '<ol class="steps" aria-label="התקדמות">' + steps + "</ol>" : "") +
      (si >= 0 ? '<div class="meters">' +
        '<div class="meter"><span class="meter-label">' + T.clockLabel + '</span><span class="meter-value mono">' + clock + "</span></div>" +
        '<div class="meter meter-saved"><span class="meter-label">' + T.savedTopLabel + '</span><span class="meter-value mono">' + (saved == null ? "—" : saved + " דק'") + "</span></div>" +
        "</div>" : "") +
      "</div></header>";
  }

  /* ---------- settings: hours + staff ---------- */
  function renderSettings() {
    var H = C.HOURS_RANGE, d = state.day;
    var starts = timeOptions(H.earliestStart, H.latestStart);
    var ends = timeOptions(H.earliestEnd, H.latestEnd).filter(function (t) { return R.toMin(t) >= R.toMin(d.start) + 120; });
    function sel(id, key, list, val) {
      return '<select id="' + id + '" data-setting="' + key + '">' + list.map(function (t) {
        return '<option value="' + t + '"' + (t === val ? " selected" : "") + ">" + t + "</option>";
      }).join("") + "</select>";
    }
    var base = C.STAFF.map(function (s) { return s.id; });
    var full = state.staff.length >= C.MAX_STAFF;
    return '<div class="settings">' +
      '<div class="set-row"><span class="set-label">' + icon("clock") + T.hoursLabel + "</span>" +
      '<div class="set-hours"><label class="set-field">' + T.fromLabel + " " + sel("dayStart", "start", starts, d.start) + "</label>" +
      '<label class="set-field">' + T.toLabel + " " + sel("dayEnd", "end", ends, d.end) + "</label></div></div>" +
      '<div class="set-row"><span class="set-label">' + icon("teacher") + T.staffLabel + "</span>" +
      '<ul class="staff-chips">' + state.staff.map(function (s) {
        var removable = base.indexOf(s.id) < 0;
        return '<li class="staff-chip">' + icon(s.icon) + "<span>" + esc(s.name) + "</span>" +
          (removable ? '<button type="button" class="chip-x" data-action="removeStaff" data-id="' + s.id + '" aria-label="' + T.removeStaff + " " + esc(s.name) + '">' + icon("x") + "</button>" : "") + "</li>";
      }).join("") + "</ul></div>" +
      (full ? '<p class="set-note">' + fill(T.maxStaff, { n: C.MAX_STAFF }) + "</p>" :
        '<form class="add-staff" data-form="addStaff">' +
        '<input id="staffName" type="text" maxlength="24" placeholder="' + T.addStaffName + '" aria-label="' + T.addStaffName + '">' +
        '<select id="staffRole" aria-label="' + T.addStaffRole + '">' + C.ROLES.map(function (r) { return '<option value="' + r.id + '">' + r.label + "</option>"; }).join("") + "</select>" +
        '<button type="submit" class="btn btn-ghost btn-sm">' + icon("plus") + T.addStaffButton + "</button></form>") +
      "</div>";
  }

  function setDay(start, end) {
    var oldTimes = times();
    var c2 = Object.assign({}, cfg(), { DAY: Object.assign({}, state.day, { start: start, end: end }) });
    var n = R.slotTimes(c2).length, dropped = 0;
    state.plan = state.plan.filter(function (p) {
      var ns = R.slotOf(c2, oldTimes[p.slot]);
      if (ns < 0 || ns + R.pslots(c2, p) > n) { dropped++; return false; }
      p.slot = ns; return true;
    });
    state.day = c2.DAY;
    render();
    toast(dropped ? fill(T.droppedAfterHours, { n: dropped }) : fill(T.hoursChanged, { range: R.range(start, end) }));
  }

  function addStaff(name, roleId) {
    if (state.staff.length >= C.MAX_STAFF) return;
    var role = C.ROLES.filter(function (r) { return r.id === roleId; })[0] || C.ROLES[0];
    name = (name || "").trim() || role.label.split(" /")[0] + " " + (state.staff.length + 1);
    state.staff.push({ id: "staff-" + (++staffSeq), name: name, role: role.role, icon: role.icon });
    render();
    toast(fill(T.staffAdded, { name: name }));
  }
  /* מסיר שיבוצים שכבר לא נכנסים בלוח (אחרי שינוי משך או משימה שנמחקה) */
  function pruneUnfit() {
    var c = cfg(), kept = [], dropped = 0;
    state.plan.forEach(function (p) {
      if (R.taskById(c, p.task) && R.canPlace(c, kept, p.task, p.staff, p.slot, null, R.pslots(c, p))) kept.push(p); else dropped++;
    });
    state.plan = kept;
    return dropped;
  }

  function saveTask(form) {
    var ed = state.editor;
    var label = form.querySelector("#taskLabel").value.trim();
    if (!label) { toast(T.nameRequired); return; }
    var kindEl = form.querySelector("#taskKind");
    var slots = +form.querySelector("#taskSlots").value;
    var msg;
    if (ed.mode === "new") {
      var kind = kindEl ? kindEl.value : "supervision";
      state.tasks.push({ id: "custom-" + (++taskSeq), label: label, icon: "star", kind: kind, slots: slots, optional: true, custom: true });
      msg = fill(T.taskAdded, { name: label });
    } else {
      var t = R.taskById(cfg(), ed.id);
      t.label = label; t.slots = slots;
      if (kindEl) t.kind = kindEl.value;
      msg = T.taskSaved;
    }
    var dropped = pruneUnfit();
    state.editor = null;
    render();
    toast(dropped ? fill(T.droppedAfterEdit, { n: dropped }) : msg);
  }

  function deleteTask() {
    var ed = state.editor;
    if (!ed.confirm) { ed.confirm = true; render(); return; }
    state.tasks = state.tasks.filter(function (t) { return t.id !== ed.id; });
    state.plan = state.plan.filter(function (p) { return p.task !== ed.id; });
    if (state.selected === ed.id) state.selected = null;
    state.editor = null;
    render();
    toast(T.taskDeleted);
  }

  function removeStaff(id) {
    state.staff = state.staff.filter(function (s) { return s.id !== id; });
    state.plan = state.plan.filter(function (p) { return p.staff !== id; });
    render();
  }

  /* ---------- screens ---------- */
  function renderWelcome() {
    return '<section class="welcome">' +
      '<div class="welcome-text">' +
      '<p class="eyebrow">' + T.appSubtitle + "</p>" +
      "<h1>" + T.appTitle + "</h1>" +
      '<p class="lead">' + T.welcomeBody + "</p>" +
      '<ul class="points">' + T.welcomePoints.map(function (p) { return "<li>" + icon("check") + "<span>" + p + "</span></li>"; }).join("") + "</ul>" +
      '<button class="btn btn-primary btn-lg" data-action="start">' + T.startButton + "</button>" +
      "</div>" +
      '<div class="welcome-art" aria-hidden="true">' + renderMiniDay() + "</div>" +
      "</section>";
  }

  function renderMiniDay() {
    var rows = [
      ["08:00", "door", "קבלת ילדים", "apple", "הכנת ארוחה"],
      ["09:00", "circle", "מפגש בוקר", "scissors", "חומרי יצירה"],
      ["10:00", "palette", "פעילות יצירה", "ball", "ציוד לחצר"]
    ];
    return '<div class="mini">' +
      '<div class="mini-head"><span></span><span>' + icon("teacher") + C.STAFF[0].name + "</span><span>" + icon("assistant") + C.STAFF[1].name + "</span></div>" +
      rows.map(function (r) {
        return '<div class="mini-row"><span class="mini-time mono">' + r[0] + "</span>" +
          '<span class="mini-card sup">' + icon(r[1]) + r[2] + "</span>" +
          '<span class="mini-card op">' + icon(r[3]) + r[4] + "</span></div>";
      }).join("") +
      '<div class="mini-ok">' + icon("check") + "השגחה מלאה · ציוד מוכן</div></div>";
  }

  function renderBriefing() {
    var c = cfg();
    var sup = state.tasks.filter(function (t) { return t.kind === "supervision"; });
    var ops = state.tasks.filter(function (t) { return t.kind !== "supervision"; });
    function chip(t) {
      var showTime = t.window && t.kind === "supervision" && R.isRequired(c, t);
      return '<li class="chip ' + (t.kind === "supervision" ? "sup" : "op") + '">' + icon(t.icon) + "<span>" + t.label + "</span>" +
        (showTime ? '<span class="chip-time mono">' + R.resolveTime(c, t.window[0]) + "</span>" : (t.optional ? '<span class="chip-time">' + T.asNeeded + "</span>" : "")) + "</li>";
    }
    return '<section class="panel briefing">' +
      "<h2>" + T.briefingTitle + "</h2>" +
      '<h3 class="sub">' + T.settingsTitle + "</h3>" +
      renderSettings() +
      '<div class="task-cols">' +
      '<div><h3 class="sub">' + T.withKids + '</h3><ul class="chips">' + sup.map(chip).join("") + "</ul></div>" +
      '<div><h3 class="sub">' + T.operational + ' והכנות</h3><ul class="chips">' + ops.map(chip).join("") + "</ul></div>" +
      "</div>" +
      '<p class="challenge">' + icon("alert") + "<span>" + T.briefingChallenge + "</span></p>" +
      '<button class="btn btn-primary btn-lg" data-action="toPlan">' + T.briefingButton + "</button>" +
      "</section>";
  }

  function cardInner(t, onBoard) {
    var prepFor = t.prepFor ? R.taskById(cfg(), t.prepFor) : null;
    var meta;
    if (prepFor) meta = T.prepBadge + " · לפני " + prepFor.label;
    else if (onBoard) meta = "";
    else meta = (t.kind === "supervision" ? T.withKids : T.operational) + (t.optional ? " · " + T.asNeeded : "");
    return icon(t.icon, "card-ic") +
      '<span class="card-text"><span class="card-label">' + t.label + "</span>" +
      (meta ? '<span class="card-meta">' + meta + "</span>" : "") + "</span>";
  }

  function bankCard(t) {
    var sel = state.selected === t.id ? " selected" : "";
    var count = R.placementsOf(state.plan, t.id).length;
    var miss = state.error === "missing" && !count && R.isRequired(cfg(), t) ? " missing" : "";
    return '<div class="bank-item"><button type="button" class="card ' + (t.kind === "supervision" ? "sup" : "op") + (t.prepFor ? " prep" : "") + sel + miss + (count ? " used" : "") +
      '" data-card="' + t.id + '" aria-pressed="' + (state.selected === t.id) + '">' + cardInner(t, false) +
      (count ? '<span class="used-badge" title="' + T.placedBadge + '">' + icon("check") + (count > 1 ? '<span class="mono">' + count + "</span>" : "") + "</span>" : "") +
      "</button>" +
      '<button type="button" class="edit-btn" data-action="editTask" data-id="' + t.id + '" aria-label="' + T.editHint + " " + esc(t.label) + '" title="' + T.editHint + '">' + icon("pencil") + "</button></div>";
  }

  /* טופס הוספה / עריכה של משימה בבנק */
  function renderEditor() {
    var ed = state.editor;
    if (!ed) return "";
    var t = ed.mode === "edit" ? R.taskById(cfg(), ed.id) : { label: "", kind: "supervision", slots: 1 };
    var isPrep = !!t.prepFor;
    var lengths = [1, 2, 3, 4, 5, 6];
    return '<form class="task-editor" data-form="task">' +
      '<h3>' + (ed.mode === "edit" ? T.editTask : T.newTask) + "</h3>" +
      '<label class="ed-field"><span>' + T.taskName + '</span><input id="taskLabel" type="text" maxlength="28" value="' + esc(t.label) + '" required></label>' +
      '<div class="ed-row">' +
      (isPrep ? "" : '<label class="ed-field"><span>' + T.taskKind + '</span><select id="taskKind">' +
        '<option value="supervision"' + (t.kind === "supervision" ? " selected" : "") + ">" + T.withKids + "</option>" +
        '<option value="operational"' + (t.kind !== "supervision" ? " selected" : "") + ">" + T.operational + "</option></select></label>") +
      '<label class="ed-field"><span>' + T.taskLength + '</span><select id="taskSlots">' + lengths.map(function (n) {
        return '<option value="' + n + '"' + (t.slots === n ? " selected" : "") + ">" + (n * state.day.slotMinutes) + " דק'</option>";
      }).join("") + "</select></label></div>" +
      '<div class="ed-actions">' +
      '<button type="submit" class="btn btn-primary btn-sm">' + T.saveTask + "</button>" +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="cancelEdit">' + T.cancel + "</button>" +
      (ed.mode === "edit" ? '<button type="button" class="btn btn-danger btn-sm" data-action="deleteTask">' + (ed.confirm ? T.confirmDelete : T.deleteTask) + "</button>" : "") +
      "</div></form>";
  }

  function renderBank() {
    var c = cfg();
    var required = state.tasks.filter(function (t) { return R.isRequired(c, t); });
    var missing = R.unplaced(c, state.plan).length;
    var groups = [];
    state.tasks.forEach(function (t) {
      if (t.prepFor && R.taskById(c, t.prepFor)) return; // מוצג ליד המשימה שלו
      var prep = t.needsPrep ? R.taskById(c, t.needsPrep) : null;
      groups.push('<div class="bank-group' + (prep ? " paired" : "") + '">' + bankCard(t) + (prep ? bankCard(prep) : "") + "</div>");
    });
    var mobile = isMobile();
    var fl = state.bankFloating && !mobile, style = "";
    if (fl) {
      var b = clampBank();
      style = ' style="left:' + b.x + "px;top:" + b.y + "px;width:" + b.w + "px;height:" + b.h + 'px"';
    }
    var countHtml = missing ? '<span class="bank-count mono">' + (required.length - missing) + "/" + required.length + "</span>"
      : '<span class="bank-done">' + icon("check") + T.bankDone + "</span>";
    var head;
    if (mobile) {
      // בטלפון: הבנק הוא מגירה תחתונה שנפתחת ונסגרת
      head = '<button type="button" class="sheet-head" data-action="toggleSheet" aria-expanded="' + !!state.sheetOpen + '">' +
        '<span class="sheet-grab" aria-hidden="true"></span>' +
        "<h2>" + T.bankTitle + "</h2>" + countHtml +
        '<span class="sheet-chev">' + icon(state.sheetOpen ? "chevDown" : "chevUp") + "<span>" + (state.sheetOpen ? T.sheetClose : T.sheetOpen) + "</span></span></button>";
    } else {
      head = '<div class="bank-head"' + (fl ? ' data-bank-handle="1" title="' + T.bankMoveHint + '"' : "") + ">" +
        (fl ? '<span class="grip" aria-hidden="true">' + icon("grip") + "</span>" : "") +
        "<h2>" + T.bankTitle + "</h2>" + countHtml +
        '<button type="button" class="bank-size" data-action="toggleBank" aria-pressed="' + !!fl + '">' + icon(fl ? "dock" : "expand") + "<span>" + (fl ? T.bankDock : T.bankExpand) + "</span></button>" +
        "</div>";
    }
    var selTask = state.selected && R.taskById(c, state.selected);
    var selBar = mobile && selTask ? '<div class="sel-bar" role="status">' + icon(selTask.icon) +
      "<span>" + fill(T.selectedHint, { task: selTask.label }) + "</span>" +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="cancelSelect">' + T.cancel + "</button></div>" : "";
    return '<aside class="bank' + (fl ? " floating" : "") + (mobile ? " sheet" + (state.sheetOpen ? " open" : "") : "") + '" data-drop="bank" aria-label="' + T.bankTitle + '"' + style + ">" +
      head + selBar +
      (state.editor ? renderEditor() :
        '<button type="button" class="add-task" data-action="newTask">' + icon("plus") + T.newTask + "</button>") +
      '<div class="bank-cards">' + groups.join("") + "</div>" +
      '<button type="button" class="link-btn" data-action="restoreTasks">' + T.restoreTasks + "</button>" +
      '<div class="bank-actions">' +
      '<button class="btn btn-ghost" data-action="reset"' + (state.running ? " disabled" : "") + ">" + T.resetButton + "</button>" +
      '<button class="btn btn-primary" data-action="check"' + (state.running ? " disabled" : "") + ">" + (state.running ? T.runningDay : T.checkButton) + "</button>" +
      "</div></aside>";
  }

  /* הודעת "נותרו משימות" עם רשימת המשימות החסרות – לחיצה על משימה בוחרת אותה לשיבוץ */
  function renderMissing() {
    if (state.error !== "missing") return "";
    var list = R.unplaced(cfg(), state.plan);
    if (!list.length) return "";
    return '<div class="error" role="alert">' + icon("alert") +
      '<div class="err-body"><p>' + T.missingError + "</p>" +
      '<p class="err-sub">' + fill(T.missingList, { n: list.length }) + "</p>" +
      '<ul class="missing-list">' + list.map(function (t) {
        return '<li><button type="button" class="miss-chip' + (state.selected === t.id ? " selected" : "") + '" data-action="pickMissing" data-id="' + t.id + '">' + icon(t.icon) + "<span>" + esc(t.label) + "</span></button></li>";
      }).join("") + "</ul></div></div>";
  }

  function renderBoard(opts) {
    opts = opts || {};
    var res = opts.result || null, tl = times(), c = cfg();
    var n = state.staff.length, html = [];
    html.push('<div class="board" style="--cols:' + n + ";--rows:" + tl.length + '">');
    html.push('<div class="bh corner"></div>');
    state.staff.forEach(function (s, j) {
      html.push('<div class="bh" style="grid-column:' + (j + 2) + '">' + icon(s.icon) + "<span>" + esc(s.name) + "</span></div>");
    });
    tl.forEach(function (time, i) {
      var st = "";
      if (res && res.slots[i] && (!state.running || i <= state.clock)) st = res.slots[i].status;
      var now = state.running && i === state.clock ? " now" : "";
      html.push('<div class="band ' + st + now + '" style="grid-row:' + (i + 2) + '"></div>');
      html.push('<div class="tc ' + st + now + '" style="grid-row:' + (i + 2) + '"><span class="mono">' + time + "</span>" +
        (st ? '<span class="dot" aria-label="' + ({ good: "תקין", partial: "אזהרה", wrong: "שגיאה" }[st]) + '"></span>' : "") + "</div>");
      if (!opts.readOnly) {
        state.staff.forEach(function (s, j) {
          var can = state.selected && R.canPlace(c, state.plan, state.selected, s.id, i);
          html.push('<button type="button" class="cell' + (can ? " can-drop" : "") + '" style="grid-row:' + (i + 2) + ";grid-column:" + (j + 2) + '" data-staff="' + s.id + '" data-slot="' + i + '" aria-label="' + esc(s.name) + " " + time + '"></button>');
        });
      }
    });
    state.plan.forEach(function (p) {
      var t = R.taskById(c, p.task);
      var j = state.staff.findIndex(function (s) { return s.id === p.staff; });
      if (j < 0 || !t) return;
      var len = R.pslots(c, p), mins = len * state.day.slotMinutes;
      var range = R.range(tl[p.slot], slotEnd(p.slot, len));
      var active = !opts.readOnly && state.active === p.uid;
      var tag = opts.readOnly ? "div" : "button";
      var card = "<" + tag + (opts.readOnly ? "" : ' type="button"') + ' class="card placed ' + (t.kind === "supervision" ? "sup" : "op") + (t.prepFor ? " prep" : "") + (len > 1 ? " tall" : "") + (active ? " active" : "") +
        '" data-card="' + t.id + '" data-uid="' + p.uid + '"' + (opts.readOnly ? "" : ' aria-expanded="' + active + '"') + ' title="' + t.label + " · " + range + '">' + cardInner(t, true) +
        (len > 1 ? '<span class="dur mono">' + mins + " דק'</span>" : "") + "</" + tag + ">";
      // פס שליטה לשיבוץ שנבחר: קיצור / הארכה / הסרה
      var ctrl = "";
      if (active) {
        var canLonger = R.canPlace(c, state.plan, p.task, p.staff, p.slot, p.uid, len + 1);
        var last = p.slot + len >= tl.length - 1;
        ctrl = '<div class="len-ctrl' + (last ? " up" : "") + '" role="group" aria-label="' + T.lengthLabel + '">' +
          '<button type="button" data-action="shorter" data-uid="' + p.uid + '"' + (len <= 1 ? " disabled" : "") + ' aria-label="' + T.shorter + '">' + icon("minus") + "</button>" +
          '<span class="len-val mono">' + mins + " דק'<small>" + range + "</small></span>" +
          '<button type="button" data-action="longer" data-uid="' + p.uid + '"' + (canLonger ? "" : " disabled") + ' aria-label="' + T.longer + '">' + icon("plus") + "</button>" +
          '<button type="button" class="len-del" data-action="removePlaced" data-uid="' + p.uid + '" aria-label="' + T.removePlaced + '">' + icon("trash") + "</button>" +
          "</div>";
      }
      html.push('<div class="placed-wrap' + (active ? " is-active" : "") + '" style="grid-row:' + (p.slot + 2) + " / span " + len + ";grid-column:" + (j + 2) + '">' + card + ctrl + "</div>");
    });
    html.push("</div>");
    return '<div class="board-wrap">' + html.join("") + "</div>";
  }

  function renderFeedback(res) {
    if (!res || state.running) return "";
    var wrong = res.issues.filter(function (x) { return x.severity === "wrong"; });
    var level = res.issues.length === 0 ? "good" : wrong.length ? "wrong" : "partial";
    var head = level === "good" ? T.good : res.issues[0].message;
    var rest = level === "good" ? [] : res.issues.slice(1);
    var allPlaced = R.unplaced(cfg(), state.plan).length === 0;
    return '<div class="feedback ' + level + '" id="feedback" role="status" tabindex="-1">' +
      '<div class="fb-head">' + icon(level === "good" ? "check" : "alert", "fb-ic") +
      '<div><p class="fb-main">' + esc(head) + "</p>" +
      '<p class="fb-sub">' + (res.issues.length ? res.issues.length + " נקודות לתיקון · כ-" + res.lostMinutes + " דקות עיכוב" : "בלי עיכובים") + "</p></div></div>" +
      (rest.length ? '<ul class="fb-list">' + rest.map(function (x) { return '<li class="' + x.severity + '">' + esc(x.message) + "</li>"; }).join("") + "</ul>" : "") +
      '<div class="fb-actions">' +
      (level !== "good" ? '<button class="btn btn-ghost" data-action="fix">' + T.fixButton + "</button>" : "") +
      '<button class="btn btn-primary" data-action="toSurprise"' + (allPlaced ? "" : " disabled") + ">" + T.nextButton + "</button>" +
      "</div></div>";
  }

  function renderPlan() {
    var res = state.result && state.checked ? (state.running ? state.result : liveResult()) : null;
    var open = state.settingsOpen;
    return '<section class="planner' + (state.bankFloating && !isMobile() ? " bank-is-floating" : "") + '">' +
      '<div class="plan-main">' +
      '<div class="instr"><p class="instr-main">' + T.instruction + '</p><p class="instr-how">' + T.howTo + "</p></div>" +
      '<div class="settings-wrap' + (open ? " open" : "") + '">' +
      '<button type="button" class="settings-toggle" data-action="toggleSettings" aria-expanded="' + open + '">' + icon("settings") +
      "<span>" + T.settingsTitle + '</span><span class="settings-sum mono">' + R.range(state.day.start, state.day.end) + " · " + state.staff.length + " אנשי צוות</span></button>" +
      (open ? renderSettings() : "") + "</div>" +
      renderMissing() +
      renderFeedback(res) +
      renderBoard({ result: res }) +
      "</div>" +
      renderBank() +
      "</section>";
  }

  function renderSurprise() {
    var sc = state.scenarios[state.scenarioIndex];
    var chosen = state.scenarioChoice;
    var opts = sc.options.map(function (o, i) {
      var cls = chosen == null ? "" : (i === chosen ? " chosen " + o.grade : " dim");
      return '<button type="button" class="option' + cls + '" data-action="choose" data-i="' + i + '"' + (chosen != null ? " disabled" : "") + ">" +
        '<span class="opt-letter">' + "אבג"[i] + "</span><span>" + o.text + "</span></button>";
    }).join("");
    var fb = "";
    if (chosen != null) {
      var o = sc.options[chosen];
      fb = '<div class="feedback ' + o.grade + '" role="status"><div class="fb-head">' + icon(o.grade === "good" ? "check" : "alert", "fb-ic") +
        '<div><p class="fb-main">' + o.feedback + "</p></div></div>" +
        '<div class="fb-actions"><button class="btn btn-primary" data-action="nextScenario">' + T.nextButton + "</button></div></div>";
    }
    return '<section class="panel surprise">' +
      '<p class="eyebrow">תרחיש ' + (state.scenarioIndex + 1) + " מתוך " + state.scenarios.length + "</p>" +
      '<div class="alert-card">' + icon(sc.icon, "alert-ic") +
      '<div><p class="alert-kicker">' + T.surpriseTitle + ' <span class="mono">' + sc.time + "</span></p>" +
      "<h2>" + sc.title + "</h2><p>" + sc.body + "</p></div></div>" +
      '<h3 class="sub">' + T.surpriseQuestion + "</h3>" +
      '<div class="options">' + opts + "</div>" + fb +
      "</section>";
  }

  function renderSummary() {
    var s = R.computeSummary(cfg(), state.result, state.scenarioResults);
    var canPrint = window.self === window.top;
    return '<section class="summary">' +
      '<h1 class="sum-title">' + T.endTitle + "</h1>" +
      '<div class="sum-top">' +
      '<div class="saved-box"><span class="saved-num mono">' + s.savedMinutes + '</span><span class="saved-label">' + T.savedLabel + "</span>" +
      '<p class="saved-note">מתוך כ-' + s.baselineMinutes + " דקות המתנה ביום הסימולציה בלי תכנון מראש" + (s.lostMinutes ? " · " + s.lostMinutes + " דקות אבדו בעיכובים" : "") + "</p></div>" +
      '<div class="day-box"><span class="day-label">' + T.hoursLabel + '</span><span class="day-val mono">' + R.range(state.day.start, state.day.end) + "</span>" +
      '<span class="day-label">' + T.staffLabel + '</span><span class="day-staff">' + state.staff.map(function (x) { return esc(x.name); }).join(" · ") + "</span></div>" +
      "</div>" +
      '<div class="sum-cols">' +
      '<div class="sum-block keep"><h2>' + icon("check") + T.keepTitle + "</h2><ul>" + (s.keep.length ? s.keep.map(function (x) { return "<li>" + x + "</li>"; }).join("") : "<li>נבנה על זה בפעם הבאה.</li>") + "</ul></div>" +
      '<div class="sum-block improve"><h2>' + icon("alert") + T.improveTitle + "</h2><ul>" + (s.improve.length ? s.improve.map(function (x) { return "<li>" + x + "</li>"; }).join("") : "<li>אין נקודות לשיפור הפעם. כל הכבוד!</li>") + "</ul></div>" +
      "</div>" +
      '<div class="recs"><h2>' + icon("star") + T.recsTitle + "</h2><ol>" + s.recommendations.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ol></div>" +
      '<div class="sum-schedule"><h2>' + T.scheduleTitle + "</h2>" + renderBoard({ result: state.result, readOnly: true }) + "</div>" +
      '<div class="sum-actions">' +
      '<button class="btn btn-primary btn-lg" data-action="restart">' + T.restartButton + "</button>" +
      (canPrint ? '<button class="btn btn-ghost btn-lg" data-action="print">' + T.printButton + "</button>" : "") +
      "</div></section>";
  }

  function render() {
    var body = {
      welcome: renderWelcome, briefing: renderBriefing, plan: renderPlan,
      surprise: renderSurprise, summary: renderSummary
    }[state.screen]();
    var y = window.scrollY;
    var bc = root.querySelector(".bank-cards"), bankScroll = bc ? bc.scrollTop : 0;
    root.innerHTML = renderTop() + '<main class="main screen-' + state.screen + '">' + body + "</main>";
    window.scrollTo(0, y);
    bc = root.querySelector(".bank-cards");
    if (bc) bc.scrollTop = bankScroll;
  }
  function go(screen) { state.screen = screen; state.clock = -1; render(); window.scrollTo(0, 0); }

  /* ---------- plan actions ---------- */
  function placementBy(uid) { return state.plan.filter(function (p) { return p.uid === uid; })[0]; }
  function placeAt(taskId, staff, slot, uid) {
    var c = cfg();
    var existing = uid && placementBy(uid);
    var len = existing ? R.pslots(c, existing) : R.taskById(c, taskId).slots;
    if (!R.canPlace(c, state.plan, taskId, staff, slot, uid, len)) {
      if (len > 1 && R.canPlace(c, state.plan, taskId, staff, slot - 1, uid, len)) slot = slot - 1;
      else { toast(T.noRoom); if (!uid) render(); return false; }
    }
    if (existing) { existing.staff = staff; existing.slot = slot; }
    else state.plan.push({ uid: "p" + (++uidSeq), task: taskId, staff: staff, slot: slot });
    state.selected = null;
    state.active = null;
    render(); // רשימת המשימות החסרות (אם מוצגת) מתעדכנת ונעלמת כשהכול שובץ
    return true;
  }
  function removePlacement(uid) { state.plan = state.plan.filter(function (p) { return p.uid !== uid; }); if (state.active === uid) state.active = null; }

  /* שינוי משך של שיבוץ אחד בלוח (בחצאי שעה) */
  function resizePlacement(uid, delta) {
    var c = cfg(), p = placementBy(uid);
    if (!p) return;
    var len = R.pslots(c, p) + delta;
    if (len < 1) return;
    if (delta > 0 && !R.canPlace(c, state.plan, p.task, p.staff, p.slot, uid, len)) { toast(T.noRoomLonger); return; }
    p.slots = len;
    render();
  }

  function runCheck() {
    if (R.unplaced(cfg(), state.plan).length) {
      state.error = "missing";
      state.sheetOpen = false;
      render();
      var er = root.querySelector(".error");
      if (er) er.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
      return;
    }
    state.error = "";
    state.selected = null;
    state.result = R.evaluatePlan(cfg(), state.plan);
    state.checked = true;
    if (reduceMotion) { state.clock = -1; render(); focusFeedback(); return; }
    var n = times().length;
    state.running = true; state.clock = 0; render();
    var timer = setInterval(function () {
      state.clock++;
      if (state.clock >= n) {
        clearInterval(timer); state.running = false; state.clock = -1; render(); focusFeedback(); return;
      }
      render();
    }, Math.max(90, Math.min(170, 2000 / n)));
  }
  function focusFeedback() {
    var el = document.getElementById("feedback");
    if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" }); }
  }

  /* ---------- events ---------- */
  root.addEventListener("click", function (e) {
    var a = e.target.closest("[data-action]");
    if (a) {
      var act = a.getAttribute("data-action");
      if (act !== "restoreTasks") state.restoreConfirm = false;
      if (act === "start") go("briefing");
      else if (act === "toPlan") go("plan");
      else if (act === "toggleSettings") { state.settingsOpen = !state.settingsOpen; render(); }
      else if (act === "removeStaff") removeStaff(a.getAttribute("data-id"));
      else if (act === "newTask") { state.editor = { mode: "new" }; render(); var f = document.getElementById("taskLabel"); if (f) f.focus(); }
      else if (act === "editTask") { state.editor = { mode: "edit", id: a.getAttribute("data-id") }; render(); var g = document.getElementById("taskLabel"); if (g) g.focus(); }
      else if (act === "cancelEdit") { state.editor = null; render(); }
      else if (act === "deleteTask") deleteTask();
      else if (act === "toggleBank") { state.bankFloating = !state.bankFloating; render(); }
      else if (act === "toggleSheet") { state.sheetOpen = !state.sheetOpen; render(); }
      else if (act === "cancelSelect") { state.selected = null; render(); }
      else if (act === "pickMissing") {
        var mid = a.getAttribute("data-id");
        state.active = null;
        state.selected = state.selected === mid ? null : mid;
        if (isMobile()) state.sheetOpen = false;
        render();
        if (state.selected && !isMobile()) toast(fill(T.selectedHint, { task: R.taskById(cfg(), mid).label }));
      }
      else if (act === "shorter") resizePlacement(a.getAttribute("data-uid"), -1);
      else if (act === "longer") resizePlacement(a.getAttribute("data-uid"), 1);
      else if (act === "removePlaced") { removePlacement(a.getAttribute("data-uid")); render(); }
      else if (act === "restoreTasks") {
        if (!state.restoreConfirm) { state.restoreConfirm = true; a.textContent = "בטוח? לחצו שוב לשחזור"; return; }
        state.restoreConfirm = false; state.tasks = defaultTasks(); state.editor = null; state.selected = null;
        var dr = pruneUnfit(); render(); toast(T.restoreTasks + (dr ? " · " + fill(T.droppedAfterEdit, { n: dr }) : ""));
      }
      else if (act === "reset") { state.active = null; state.plan = []; state.selected = null; state.checked = false; state.result = null; state.error = ""; render(); }
      else if (act === "check") runCheck();
      else if (act === "fix") { var b = root.querySelector(".board-wrap"); if (b) b.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" }); }
      else if (act === "toSurprise") { state.result = R.evaluatePlan(cfg(), state.plan); state.scenarioIndex = 0; state.scenarioChoice = null; state.scenarioResults = []; go("surprise"); }
      else if (act === "choose") {
        var i = +a.getAttribute("data-i");
        state.scenarioChoice = i;
        state.scenarioResults.push({ scenario: state.scenarios[state.scenarioIndex], option: state.scenarios[state.scenarioIndex].options[i] });
        render();
      }
      else if (act === "nextScenario") {
        if (state.scenarioIndex < state.scenarios.length - 1) { state.scenarioIndex++; state.scenarioChoice = null; go("surprise"); }
        else go("summary");
      }
      else if (act === "restart") { state = freshState({ day: state.day, staff: state.staff, tasks: state.tasks, bankFloating: state.bankFloating, bank: state.bank }); go("briefing"); }
      else if (act === "print") window.print();
      return;
    }
    // מקלדת בלבד (detail===0): כרטיסים ומשבצות. הקלקות עכבר/מגע מטופלות ב-pointer events
    if (e.detail !== 0) return;
    var card = e.target.closest("[data-card]");
    if (card) { tapCard(card); return; }
    var cell = e.target.closest(".cell");
    if (cell) tapCell(cell);
  });

  root.addEventListener("change", function (e) {
    var s = e.target.closest("[data-setting]");
    if (!s) return;
    var start = s.getAttribute("data-setting") === "start" ? s.value : state.day.start;
    var end = s.getAttribute("data-setting") === "end" ? s.value : state.day.end;
    if (R.toMin(end) < R.toMin(start) + 120) end = R.fmt(R.toMin(start) + 120);
    setDay(start, end);
  });

  root.addEventListener("submit", function (e) {
    var tf = e.target.closest("[data-form=task]");
    if (tf) { e.preventDefault(); saveTask(tf); return; }
    var f = e.target.closest("[data-form=addStaff]");
    if (!f) return;
    e.preventDefault();
    addStaff(f.querySelector("#staffName").value, f.querySelector("#staffRole").value);
  });

  function tapCard(card) {
    if (state.running) return;
    var id = card.getAttribute("data-card"), uid = card.getAttribute("data-uid");
    // לחיצה על כרטיס בלוח פותחת את פס המשך (קיצור / הארכה / הסרה)
    if (uid) { state.active = state.active === uid ? null : uid; state.selected = null; render(); return; }
    state.active = null;
    state.selected = state.selected === id ? null : id;
    // בטלפון: אחרי בחירת כרטיס סוגרים את המגירה כדי לראות את הלוח
    if (state.selected && isMobile()) state.sheetOpen = false;
    render();
  }
  function tapCell(cell) {
    if (state.running) return;
    var staff = cell.getAttribute("data-staff"), slot = +cell.getAttribute("data-slot");
    if (state.selected) { placeAt(state.selected, staff, slot); return; }
    // כרטיס בלוח פתוח + לחיצה על משבצת = הזזה
    if (state.active) { var p = placementBy(state.active); if (p) placeAt(p.task, staff, slot, p.uid); return; }
    toast("בחרו קודם כרטיסייה מבנק המשימות");
  }

  /* גרירה + הקשה עם pointer events (עובד גם במגע) */
  var drag = null;
  root.addEventListener("pointerdown", function (e) {
    if (state.screen !== "plan" || state.running || e.button > 0) return;
    var card = e.target.closest("[data-card]");
    var cell = !card && e.target.closest(".cell");
    if (!card && !cell) return;
    drag = { card: card, cell: cell, x: e.clientX, y: e.clientY, moved: false, ghost: null,
      id: card ? card.getAttribute("data-card") : null, uid: card ? card.getAttribute("data-uid") : null, pid: e.pointerId };
  });
  window.addEventListener("pointermove", function (e) {
    if (!drag || !drag.card || e.pointerId !== drag.pid) return;
    var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 8) {
      drag.moved = true;
      var r = drag.card.getBoundingClientRect();
      var g = drag.card.cloneNode(true);
      g.classList.add("ghost"); g.removeAttribute("style");
      g.style.width = Math.min(r.width, 240) + "px";
      document.body.appendChild(g);
      drag.ghost = g;
      if (drag.uid) drag.card.classList.add("dragging");
      markDropTargets();
    }
    if (drag.moved) {
      e.preventDefault();
      drag.ghost.style.transform = "translate(" + (e.clientX - 20) + "px," + (e.clientY - 20) + "px)";
      var over = document.elementFromPoint(e.clientX, e.clientY);
      root.querySelectorAll(".cell.over").forEach(function (c) { c.classList.remove("over"); });
      var c = over && over.closest(".cell");
      if (c) c.classList.add("over");
    }
  });
  function markDropTargets() {
    var c = cfg();
    var dp = drag.uid && placementBy(drag.uid), len = dp ? R.pslots(c, dp) : null;
    root.querySelectorAll(".cell").forEach(function (el) {
      el.classList.toggle("can-drop", R.canPlace(c, state.plan, drag.id, el.getAttribute("data-staff"), +el.getAttribute("data-slot"), drag.uid, len));
    });
  }
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    var d = drag; drag = null;
    if (!d.moved) {
      if (e.type === "pointercancel") return;
      if (d.card) tapCard(d.card); else if (d.cell) tapCell(d.cell);
      return;
    }
    if (d.ghost) d.ghost.remove();
    var over = e.type === "pointerup" ? document.elementFromPoint(e.clientX, e.clientY) : null;
    var cell = over && over.closest(".cell");
    var placed = over && over.closest(".card.placed");
    var bank = over && over.closest("[data-drop=bank]");
    if (!cell && placed && placed.getAttribute("data-uid") !== d.uid) {
      // שחרור מעל כרטיס אחר – חישוב המשבצת לפי המיקום
      var pp = placementBy(placed.getAttribute("data-uid"));
      var pr = placed.getBoundingClientRect(), span = R.pslots(cfg(), pp);
      var slot = pp.slot + Math.min(span - 1, Math.floor((e.clientY - pr.top) / (pr.height / span)));
      placeAt(d.id, pp.staff, slot, d.uid);
      return;
    }
    if (cell) { placeAt(d.id, cell.getAttribute("data-staff"), +cell.getAttribute("data-slot"), d.uid); return; }
    if (bank && d.uid) { removePlacement(d.uid); state.selected = null; render(); return; }
    state.selected = null; render();
  }
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
  window.addEventListener("touchmove", function (e) { if (drag && drag.moved) e.preventDefault(); }, { passive: false });

  /* ---------- floating bank: move by header, resize from corner ---------- */
  function clampBank() {
    var vw = window.innerWidth, vh = window.innerHeight;
    var b = state.bank || { w: Math.min(560, vw - 32), h: Math.min(Math.round(vh * 0.72), 640), x: 16, y: 96 };
    b.w = Math.max(260, Math.min(b.w, vw - 16));
    b.h = Math.max(240, Math.min(b.h, vh - 16));
    b.x = Math.max(8, Math.min(b.x, vw - b.w - 8));
    b.y = Math.max(8, Math.min(b.y, vh - 80));
    state.bank = b;
    return b;
  }
  var bankMove = null;
  root.addEventListener("pointerdown", function (e) {
    var h = e.target.closest("[data-bank-handle]");
    if (!h || e.target.closest("button") || e.button > 0) return;
    var el = h.closest(".bank"), r = el.getBoundingClientRect();
    bankMove = { el: el, dx: e.clientX - r.left, dy: e.clientY - r.top, pid: e.pointerId };
    el.classList.add("moving");
    e.preventDefault();
  });
  window.addEventListener("pointermove", function (e) {
    if (!bankMove || e.pointerId !== bankMove.pid) return;
    var el = bankMove.el;
    var x = Math.max(8, Math.min(e.clientX - bankMove.dx, window.innerWidth - el.offsetWidth - 8));
    var y = Math.max(8, Math.min(e.clientY - bankMove.dy, window.innerHeight - 80));
    el.style.left = x + "px"; el.style.top = y + "px";
  });
  function endBankMove(e) {
    if (!bankMove || e.pointerId !== bankMove.pid) return;
    var el = bankMove.el; bankMove = null;
    el.classList.remove("moving");
    state.bank = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
  }
  window.addEventListener("pointerup", endBankMove);
  window.addEventListener("pointercancel", endBankMove);
  // שמירת הגודל כשמשנים אותו מהפינה, כדי שיישאר גם אחרי ציור מחדש
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(function (entries) {
      entries.forEach(function (en) {
        var el = en.target;
        if (!el.classList.contains("floating") || !state.bank) return;
        state.bank.w = el.offsetWidth; state.bank.h = el.offsetHeight;
      });
    });
    new MutationObserver(function () {
      var el = root.querySelector(".bank.floating");
      ro.disconnect();
      if (el) ro.observe(el);
    }).observe(root, { childList: true, subtree: true });
  }
  window.addEventListener("resize", function () { if (state.bankFloating && state.screen === "plan" && !isMobile()) render(); });
  if (mobileMq.addEventListener) mobileMq.addEventListener("change", function () { if (state.screen === "plan") render(); });

  state = freshState();
  render();
})();
