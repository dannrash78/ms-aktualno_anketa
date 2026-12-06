/**
 * MS-Актуално — Apps Script receiver, Version 4
 * Keeps existing sheet rows/columns, adds missing fields, and returns
 * an explicit iframe postMessage acknowledgement to the GitHub Pages form.
 */
const SPREADSHEET_ID = "1AA-cQk5AywsnkW98ZZOt9ha7vKvGzkxxQKFAUj_a4SQ";
const SHEET_NAME = "Отговори";

const REQUIRED_HEADERS = [
  "timestamp", "years_ms", "age", "smoking", "smoking_since", "smoking_amount",
  "smoking_quit_since", "alcohol", "alcohol_frequency", "alcohol_type",
  "alcohol_weak_amount", "alcohol_strong_amount", "edss_diagnosis", "edss_current",
  "symptoms", "symptoms_other", "what_helps", "relapse_12m", "mri_12m",
  "walking_aid", "daily_impact", "therapy_status", "therapy_first",
  "therapy_first_other", "therapy_second", "therapy_second_other", "therapy_other",
  "hsct", "hsct_time", "hsct_edss_before", "hsct_edss_change", "hsct_effects",
  "supplements", "supplement_type", "supplement_other", "vitamin_d_dose",
  "diet", "diet_type", "diet_other", "exercise", "exercise_type", "exercise_other",
  "exercise_frequency", "exercise_duration", "psych_need", "psych_support",
  "psych_type", "consent", "submission_id"
];

function resultPage(result) {
  const safeJson = JSON.stringify({
    type: "ms-survey-result",
    request_id: result.request_id || "",
    ok: !!result.ok,
    duplicate: !!result.duplicate,
    row: result.row || null,
    error: result.error || ""
  }).replace(/</g, "\\u003c");

  const html = '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
    '<script>window.parent.postMessage(' + safeJson + ', "*");</script>' +
    '</body></html>';

  return HtmlService.createHtmlOutput(html)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  let requestId = "";

  try {
    const raw = e && e.parameter && e.parameter.payload
      ? e.parameter.payload
      : (e && e.postData && e.postData.contents ? e.postData.contents : "");
    if (!raw) throw new Error("Липсва съдържание на заявката.");

    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Невалиден формат на данните.");
    }

    requestId = String(data.request_id || "").trim();
    if (!requestId) throw new Error("Липсва идентификатор на изпращането.");
    if (String(data.consent || "").trim() !== "Да") {
      throw new Error("Липсва потвърдено съгласие.");
    }
    if (!lock.tryLock(15000)) throw new Error("Системата е заета. Опитайте отново.");

    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
    let headers = [];

    if (sheet.getLastRow() > 0 && sheet.getLastColumn() > 0) {
      headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
        .map(h => String(h || "").trim());
    }
    if (!headers.length || headers.every(h => !h)) {
      headers = REQUIRED_HEADERS.slice();
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }

    const known = new Set(headers.filter(Boolean));
    const incoming = Object.keys(data).filter(k => k !== "request_id");
    const missing = [...REQUIRED_HEADERS.filter(k => k !== "submission_id"), ...incoming]
      .filter((h, i, arr) => h && !known.has(h) && arr.indexOf(h) === i);
    if (missing.length) {
      sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
      headers = headers.concat(missing);
    }

    const submissionColumn = headers.indexOf("submission_id") + 1;
    if (submissionColumn > 0 && sheet.getLastRow() >= 2) {
      const ids = sheet.getRange(2, submissionColumn, sheet.getLastRow() - 1, 1)
        .getValues().flat().map(String);
      const existingIndex = ids.indexOf(requestId);
      if (existingIndex !== -1) {
        return resultPage({ok:true, duplicate:true, request_id:requestId, row:existingIndex + 2});
      }
    }

    const rowData = Object.assign({}, data, {submission_id: requestId});
    delete rowData.request_id;
    const row = headers.map(header => {
      const value = rowData[header];
      if (value === undefined || value === null) return "";
      if (Array.isArray(value)) return value.join(", ");
      if (typeof value === "object") return JSON.stringify(value);
      return value;
    });

    const targetRow = sheet.getLastRow() + 1;
    sheet.getRange(targetRow, 1, 1, row.length).setValues([row]);
    SpreadsheetApp.flush();
    return resultPage({ok:true, request_id:requestId, row:targetRow});

  } catch (err) {
    return resultPage({
      ok:false,
      request_id:requestId,
      error:String(err && err.message ? err.message : err)
    });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}
