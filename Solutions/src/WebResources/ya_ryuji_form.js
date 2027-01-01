// 区画の状態 (SlotStatus) のフォーム: 同じ区画に、期間の重なる状態を保存できないようにする。
var RyujiForm = window.RyujiForm || {};
window.RyujiForm = RyujiForm;

(function () {
  "use strict";
  const NOTICE = "ya_overlap";
  const PERIOD = "ya_period";
  const SKIP = [5, 6]; // 非アクティブ化と再アクティブ化の保存
  const ACTIONS = { 2: "saveandclose", 59: "saveandnew" }; // ほかの保存は、開いたまま保存する

  const value = (form, name) => {
    const attribute = form.getAttribute(name);
    return attribute ? attribute.getValue() : null;
  };
  const guid = (id) => id.replace(/[{}]/g, "").toLowerCase();
  const pad = (n) => String(n).padStart(2, "0");
  const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const show = (text) => (text ? new Date(text).toLocaleDateString("ja-JP") : "");

  function read(form) {
    const slot = value(form, "ya_parkingslot");
    const start = value(form, "ya_startdate");
    const end = value(form, "ya_enddate");
    const id = form.data.entity.getId();
    return {
      id: id ? guid(id) : null,
      slot: slot && slot.length ? guid(slot[0].id) : null,
      start: start ? day(start) : null,
      end: end ? day(end) : null,
    };
  }
  const keyOf = (input) => [input.id, input.slot, input.start, input.end].join("|");

  // 開始日と終了日の当日も期間に含める。空の開始日と終了日は、期限がないものとして扱う
  async function findOverlaps(input) {
    const condition = (name, operator, v) => `<condition attribute="${name}" operator="${operator}"${v === undefined ? "" : ` value="${v}"`} />`;
    const openOr = (name, operator, v) => (v ? `<filter type="or">${condition(name, "null")}${condition(name, operator, v)}</filter>` : "");
    const xml = `<fetch top="6"><entity name="ya_slotstatus"><attribute name="ya_startdate" /><attribute name="ya_enddate" /><order attribute="ya_startdate" />
      <filter type="and">${condition("statecode", "eq", 0)}${condition("ya_parkingslot", "eq", input.slot)}${input.id ? condition("ya_slotstatusid", "ne", input.id) : ""}
      ${openOr("ya_enddate", "on-or-after", input.start)}${openOr("ya_startdate", "on-or-before", input.end)}</filter>
      <link-entity name="ya_status" from="ya_statusid" to="ya_status" link-type="outer" alias="s"><attribute name="ya_name" /></link-entity></entity></fetch>`;
    const result = await Xrm.WebApi.retrieveMultipleRecords("ya_slotstatus", "?fetchXml=" + encodeURIComponent(xml));
    return result.entities.map((e) => `${e["s.ya_name"] || "状態なし"} (${show(e.ya_startdate)}～${show(e.ya_enddate)})`);
  }

  function checkPeriod(form) {
    const input = read(form);
    const wrong = Boolean(input.start && input.end && input.end < input.start);
    const control = form.getControl("ya_enddate");
    if (control) {
      if (wrong) {
        control.setNotification("終了日は、開始日以降の日付にしてください。", PERIOD);
      } else {
        control.clearNotification(PERIOD);
      }
    }
    return !wrong;
  }

  // 重なりがなければ true を返す。確認できなかったときも保存しない
  async function check(form) {
    const input = read(form);
    const key = keyOf(input);
    form.ryujiChecked = null;
    form.ui.clearFormNotification(NOTICE);
    if (!checkPeriod(form)) {
      return false;
    }
    let message = "";
    if (input.slot) {
      try {
        const found = await findOverlaps(input);
        if (found.length) {
          message = `この区画には、期間が重なる状態が登録されています。期間を変更してください。${found.slice(0, 5).join("、")}${found.length > 5 ? "、ほか" : ""}`;
        }
      } catch (error) {
        message = "期間の重なりを確認できませんでした。時間をおいて、もう一度保存してください。";
      }
    }
    if (key !== keyOf(read(form))) {
      return false; // 確認の間に、入力が変わった
    }
    if (message) {
      form.ui.setFormNotification(message, "ERROR", NOTICE);
      return false;
    }
    form.ryujiChecked = key;
    return true;
  }

  function onSave(context) {
    const form = context.getFormContext();
    const args = context.getEventArgs();
    const mode = args.getSaveMode();
    if (SKIP.includes(mode)) {
      return;
    }
    if (form.ryujiChecked && form.ryujiChecked === keyOf(read(form))) {
      form.ryujiChecked = null; // 保存のたびに確認し直す
      return;
    }
    // 確認が終わるまで保存を止め、重なりがなければ同じ操作で保存し直す
    args.preventDefault();
    check(form).then((ok) => {
      if (ok) {
        form.data.entity.save(ACTIONS[mode]); // data.save の saveMode では、保存した後にフォームが閉じない
      }
    });
  }

  const onChange = (context) => {
    check(context.getFormContext());
  };

  // 新しい行を保存した後にも呼ばれるので、二重に登録しないように、外してから登録する
  RyujiForm.onLoad = function (context) {
    const form = context.getFormContext();
    ["ya_parkingslot", "ya_startdate", "ya_enddate"].forEach((name) => {
      const attribute = form.getAttribute(name);
      if (attribute) {
        attribute.removeOnChange(onChange);
        attribute.addOnChange(onChange);
      }
    });
    form.data.entity.removeOnSave(onSave);
    form.data.entity.addOnSave(onSave);
  };
})();
