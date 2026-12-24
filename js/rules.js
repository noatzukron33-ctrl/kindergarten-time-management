/*
 * מנוע החוקים – לוגיקה טהורה, בלי DOM.
 * C: התוכן (CONTENT) עם DAY ו-STAFF של היום הנוכחי
 * plan: מערך שיבוצים [{ uid, task, staff, slot }] – אותה משימה יכולה להופיע כמה פעמים
 */
(function () {
  function toMin(t) { var p = t.split(":"); return (+p[0]) * 60 + (+p[1]); }
  function fmt(min) {
    var h = Math.floor(min / 60), m = min % 60;
    return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m;
  }
  /* טווח שעות שמוצג נכון בתוך טקסט מימין לשמאל (בידוד LTR) */
  function range(a, b) { return "⁦" + a + "–" + b + "⁩"; }
  function fill(tpl, vars) {
    return tpl.replace(/\{(\w+)\}/g, function (_, k) { return vars[k] != null ? vars[k] : ""; });
  }
  function joinHe(list) {
    if (list.length <= 1) return list.join("");
    if (list.length === 2) return "גם " + list[0] + " וגם " + list[1];
    return list.slice(0, -1).join(", ") + " ו" + list[list.length - 1];
  }

  /* "start", "end-60", "09:30" → דקות מתחילת היממה */
  function resolveMin(C, s) {
    var m = /^(start|end)([+-]\d+)?$/.exec(s);
    if (m) return toMin(m[1] === "start" ? C.DAY.start : C.DAY.end) + (m[2] ? +m[2] : 0);
    return toMin(s);
  }
  function resolveTime(C, s) { return fmt(resolveMin(C, s)); }

  function slotTimes(C) {
    var s = toMin(C.DAY.start), e = toMin(C.DAY.end), out = [];
    for (var t = s; t < e; t += C.DAY.slotMinutes) out.push(fmt(t));
    return out;
  }
  function slotOfMin(C, min) { return Math.round((min - toMin(C.DAY.start)) / C.DAY.slotMinutes); }
  function slotOf(C, time) { return slotOfMin(C, toMin(time)); }
  function taskById(C, id) { for (var i = 0; i < C.TASKS.length; i++) if (C.TASKS[i].id === id) return C.TASKS[i]; return null; }
  function staffById(C, id) { for (var i = 0; i < C.STAFF.length; i++) if (C.STAFF[i].id === id) return C.STAFF[i]; return null; }

  /* חלון ההתחלה של משימה במשבצות, או null אם אין חלון / החלון מחוץ לשעות הגן */
  function windowSlots(C, t) {
    if (!t.window) return null;
    var n = slotTimes(C).length;
    var a = slotOfMin(C, resolveMin(C, t.window[0])), b = slotOfMin(C, resolveMin(C, t.window[1]));
    if (b < 0 || a > n - t.slots) return null;
    return [Math.max(0, a), Math.min(n - t.slots, b)];
  }

  /* האם משימה חובה ביום הזה (משימה שהחלון שלה מחוץ לשעות הגן אינה חובה) */
  function isRequired(C, t) {
    if (t.optional) return false;
    if (t.prepFor) { var main = taskById(C, t.prepFor); return !!main && isRequired(C, main); }
    if (t.window && !windowSlots(C, t)) return false;
    return true;
  }

  function placementsOf(plan, taskId) { return plan.filter(function (p) { return p.task === taskId; }); }

  /* משך שיבוץ במשבצות: משך שנקבע לשיבוץ הזה, אחרת משך ברירת המחדל של המשימה */
  function pslots(C, p) {
    if (p.slots) return p.slots;
    var t = taskById(C, p.task);
    return t ? t.slots : 1;
  }

  /* occupancy[staffId][slot] = placement */
  function buildOccupancy(C, plan) {
    var n = slotTimes(C).length, occ = {};
    C.STAFF.forEach(function (s) { occ[s.id] = new Array(n).fill(null); });
    plan.forEach(function (p) {
      if (!taskById(C, p.task) || !occ[p.staff]) return;
      var len = pslots(C, p);
      for (var k = 0; k < len; k++) if (p.slot + k < n) occ[p.staff][p.slot + k] = p;
    });
    return occ;
  }

  /* האם אפשר לשבץ משימה במשבצת (מקום פנוי ורצוף).
     ignoreUid = שיבוץ שמזיזים / משנים, len = משך במשבצות (ברירת מחדל: משך המשימה) */
  function canPlace(C, plan, taskId, staffId, slot, ignoreUid, len) {
    var t = taskById(C, taskId), n = slotTimes(C).length;
    len = len || (t && t.slots);
    if (!t || !staffById(C, staffId) || slot < 0 || slot + len > n) return false;
    var occ = buildOccupancy(C, plan.filter(function (p) { return p.uid !== ignoreUid; }));
    for (var k = 0; k < len; k++) if (occ[staffId][slot + k]) return false;
    return true;
  }

  /* משימות חובה שעדיין לא שובצו אפילו פעם אחת */
  function unplaced(C, plan) {
    return C.TASKS.filter(function (t) { return isRequired(C, t) && placementsOf(plan, t.id).length === 0; });
  }

  /* בדיקת התנגשויות: שעות בלי השגחה, שתי פעילויות שונות עם ילדים במקביל, ושתי נשות צוות על אותה משימה תפעולית */
  function checkConflicts(C, plan) {
    var times = slotTimes(C), occ = buildOccupancy(C, plan), issues = [];
    var runs = { gap: null, overlap: null, dup: null };

    function endOf(slot) { return fmt(toMin(times[slot]) + C.DAY.slotMinutes); }
    function flush(kind) {
      var r = runs[kind];
      if (!r) return;
      var n = r.slots.length;
      if (n > 1) r.vars.time = range(times[r.slots[0]], endOf(r.slots[n - 1]));
      r.message = fill(r.tpl, r.vars);
      if (n > 1) r.message = r.message.replace("בשעה ", "בשעות ");
      delete r.tpl; delete r.vars; delete r.key;
      issues.push(r); runs[kind] = null;
    }
    function track(kind, i, key, make) {
      var r = runs[kind];
      if (r && r.key === key && r.slots[r.slots.length - 1] === i - 1) { r.slots.push(i); return; }
      flush(kind);
      var x = make(); x.slots = [i]; x.key = key; runs[kind] = x;
    }

    times.forEach(function (time, i) {
      var sup = [], busy = [];
      C.STAFF.forEach(function (s) {
        var p = occ[s.id][i];
        if (!p) return;
        var t = taskById(C, p.task);
        if (t.kind === "supervision") sup.push({ staff: s, task: t }); else busy.push({ staff: s, task: t });
      });

      // 1. אין אף אחת עם הילדים
      if (sup.length === 0) {
        var gkey = C.STAFF.map(function (s) { return occ[s.id][i] ? occ[s.id][i].uid : "-"; }).join("|");
        track("gap", i, gkey, function () {
          var tpl, vars = { time: time };
          if (busy.length === 0) tpl = C.FEEDBACK.gapEmpty;
          else {
            var labels = [];
            busy.forEach(function (b) { if (labels.indexOf(b.task.label) < 0) labels.push(b.task.label); });
            tpl = busy.length === 1 ? C.FEEDBACK.gapOne : C.FEEDBACK.gapBusy;
            vars.who = joinHe(busy.map(function (b) { return b.staff.name; }));
            vars.task = labels.join(" ו");
          }
          return { type: "gap", severity: "wrong", tpl: tpl, vars: vars };
        });
      } else flush("gap");

      // 2. שתי פעילויות שונות עם הילדים באותה שעה
      var supIds = [];
      sup.forEach(function (x) { if (supIds.indexOf(x.task.id) < 0) supIds.push(x.task.id); });
      if (supIds.length > 1) {
        track("overlap", i, supIds.slice().sort().join("|"), function () {
          return { type: "overlap", severity: "partial", tpl: C.FEEDBACK.overlap,
            vars: { time: time, task: joinHe(supIds.map(function (id) { return taskById(C, id).label; })) } };
        });
      } else flush("overlap");

      // 3. אותה משימה תפעולית אצל שתי נשות צוות באותה שעה
      var byTask = {};
      busy.forEach(function (b) { (byTask[b.task.id] = byTask[b.task.id] || []).push(b); });
      var dupId = Object.keys(byTask).filter(function (id) { return byTask[id].length > 1; })[0];
      if (dupId) {
        track("dup", i, dupId, function () {
          return { type: "dup", severity: "partial", tpl: C.FEEDBACK.dup,
            vars: { time: time, task: taskById(C, dupId).label, who: joinHe(byTask[dupId].map(function (b) { return b.staff.name; })) } };
        });
      } else flush("dup");
    });
    flush("gap"); flush("overlap"); flush("dup");
    return issues;
  }

  /* ציוד: לכל התחלה של משימה שדורשת הכנה, צריכה להיות הכנה שמסתיימת לפניה */
  function checkPrep(C, plan) {
    var issues = [], times = slotTimes(C);
    C.TASKS.forEach(function (t) {
      if (!t.needsPrep) return;
      var prep = taskById(C, t.needsPrep);
      if (!prep) return; // כרטיס ההכנה נמחק מהבנק
      var preps = placementsOf(plan, t.needsPrep);
      var starts = [];
      placementsOf(plan, t.id).forEach(function (p) { if (starts.indexOf(p.slot) < 0) starts.push(p.slot); });
      starts.sort(function (a, b) { return a - b; }).forEach(function (s) {
        var ok = preps.some(function (pp) { return pp.slot + pslots(C, pp) <= s; });
        if (!ok) {
          var tpl = C.FEEDBACK.prep[t.needsPrep] || C.FEEDBACK.prep.default;
          issues.push({ type: "prep", severity: "partial", slots: [s], taskId: t.id,
            message: fill(tpl, { prep: prep.label, task: t.label, time: times[s] }) });
        }
      });
    });
    return issues;
  }

  /* סדר היום: נבדק רק השיבוץ הראשון של כל משימה – שיבוץ נוסף (למשל חצר שנייה ביום ארוך) מותר בכל שעה */
  function checkWindows(C, plan) {
    var issues = [], times = slotTimes(C);
    C.TASKS.forEach(function (t) {
      var w = windowSlots(C, t), ps = placementsOf(plan, t.id);
      if (!w || !ps.length) return;
      var p = ps.reduce(function (a, b) { return b.slot < a.slot ? b : a; });
      if (p.slot < w[0] || p.slot > w[1]) {
        var a = resolveTime(C, t.window[0]), b = resolveTime(C, t.window[1]);
        issues.push({ type: "window", severity: "partial", slots: [p.slot], taskId: t.id,
          message: fill(C.FEEDBACK.window, { task: t.label, time: times[p.slot], range: a === b ? a : range(a, b) }) });
      }
    });
    return issues;
  }

  /* הובלה פדגוגית: אם המשימה שובצה, לפחות שיבוץ אחד שלה אצל מי שאמורה להוביל */
  function checkLead(C, plan) {
    var issues = [];
    C.TASKS.forEach(function (t) {
      if (!t.lead) return;
      var lead = staffById(C, t.lead), ps = placementsOf(plan, t.id);
      if (!lead || !ps.length) return;
      if (ps.some(function (p) { return p.staff === t.lead; })) return;
      issues.push({ type: "lead", severity: "partial", slots: [ps[0].slot], taskId: t.id,
        message: fill(C.FEEDBACK.lead, { task: t.label, lead: lead.name }) });
    });
    return issues;
  }

  function penalties(C, issues) {
    var S = C.SCORING, pts = 0, min = 0;
    issues.forEach(function (x) {
      if (x.severity === "wrong") { pts += S.wrongPenalty; min += S.wrongMinutes; }
      else if (x.severity === "partial") { pts += S.partialPenalty; min += S.partialMinutes; }
    });
    return { points: pts, minutes: min };
  }

  /* הערכת תכנון מלאה: סטטוס לכל שעה, רשימת בעיות, דקות עיכוב */
  function evaluatePlan(C, plan) {
    var times = slotTimes(C);
    var issues = [].concat(checkConflicts(C, plan), checkPrep(C, plan), checkWindows(C, plan), checkLead(C, plan));
    issues.sort(function (a, b) {
      if (a.severity !== b.severity) return a.severity === "wrong" ? -1 : 1;
      return a.slots[0] - b.slots[0];
    });
    var slots = times.map(function (time, i) { return { index: i, time: time, status: "good" }; });
    issues.forEach(function (x) {
      x.slots.forEach(function (i) {
        if (!slots[i]) return;
        if (x.severity === "wrong") slots[i].status = "wrong";
        else if (slots[i].status !== "wrong") slots[i].status = "partial";
      });
    });
    var p = penalties(C, issues);
    return { slots: slots, issues: issues, deduction: p.points, lostMinutes: p.minutes, score: Math.max(0, C.SCORING.start - p.points) };
  }

  function scoreScenarioChoice(C, option) {
    var S = C.SCORING;
    if (option.grade === "wrong") return { points: S.wrongPenalty, minutes: S.wrongMinutes };
    if (option.grade === "partial") return { points: S.partialPenalty, minutes: S.partialMinutes };
    return { points: 0, minutes: 0 };
  }

  /* סיכום סופי: דקות שנחסכו, נקודות לשימור/שיפור, 2 המלצות */
  function computeSummary(C, planResult, scenarioResults) {
    var S = C.SCORING, counts = {};
    planResult.issues.forEach(function (x) { counts[x.type] = (counts[x.type] || 0) + (x.severity === "wrong" ? 3 : 1); });
    var scenPts = 0, scenMin = 0;
    scenarioResults.forEach(function (r) {
      var s = scoreScenarioChoice(C, r.option);
      scenPts += s.points; scenMin += s.minutes;
      if (r.option.grade !== "good") counts.scenario = (counts.scenario || 0) + (r.option.grade === "wrong" ? 3 : 1);
    });
    var lost = planResult.lostMinutes + scenMin;
    var types = ["gap", "prep", "dup", "overlap", "window", "lead", "scenario"];
    var improve = types.filter(function (t) { return counts[t]; }).sort(function (a, b) { return counts[b] - counts[a]; });
    var keep = types.filter(function (t) { return !counts[t]; });
    var recs = improve.slice(0, 2).map(function (t) { return C.RECOMMENDATIONS[t]; });
    if (recs.length < 2) recs.push(C.RECOMMENDATIONS.default1);
    if (recs.length < 2) recs.push(C.RECOMMENDATIONS.default2);
    return {
      score: Math.max(0, S.start - planResult.deduction - scenPts),
      savedMinutes: Math.max(0, S.baselineDeadMinutes - lost),
      lostMinutes: lost,
      baselineMinutes: S.baselineDeadMinutes,
      keep: keep.map(function (t) { return C.KEEP[t]; }),
      improve: improve.map(function (t) { return C.IMPROVE[t]; }),
      recommendations: recs
    };
  }

  window.Rules = {
    toMin: toMin, fmt: fmt, range: range, slotTimes: slotTimes, slotOf: slotOf, resolveTime: resolveTime,
    taskById: taskById, staffById: staffById, isRequired: isRequired, placementsOf: placementsOf, pslots: pslots,
    buildOccupancy: buildOccupancy, canPlace: canPlace, unplaced: unplaced,
    checkConflicts: checkConflicts, evaluatePlan: evaluatePlan,
    scoreScenarioChoice: scoreScenarioChoice, computeSummary: computeSummary
  };
})();
