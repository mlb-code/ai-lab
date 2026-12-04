// דוח GA4 לפי דרישה — מריצים דרך workflow ga-report (gh workflow run ga-report -f days=7).
// רק טבלת הכניסות לפי קוד אישי (?c=) של AI Lab Pro: gh workflow run ga-report -f days=7 -f property=557307412 -f table=codes
// מדפיס Markdown ל-stdout ול-GITHUB_STEP_SUMMARY. מסנן localhost ותנועת בדיקות פנימית (selftest / qa, מ-25.10.2026).
import crypto from "node:crypto";
import fs from "node:fs";
import { excludeQA, QA_NOTE } from "./ga4-qa-filter.mjs";
const sa = JSON.parse(process.env.GSC_SERVICE_ACCOUNT_JSON);
const GA4 = process.env.GA4_PROPERTY_ID;
const DAYS = Number(process.env.DAYS || 7);
const TABLE = (process.env.TABLE || "").trim(); // "codes" = רק טבלת הכניסות לפי קוד אישי (?c=), בלי שאר הדוח

async function googleToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const enc = o => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = enc({ alg: "RS256", typ: "JWT" }) + "." + enc({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const sig = crypto.createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${unsigned}.${sig}` });
  const d = await res.json(); if (!d.access_token) throw new Error(JSON.stringify(d)); return d.access_token;
}
async function report(token, dims, metrics, range, limit = 15, filter = null) {
  const body = { dateRanges: [range], dimensions: [...dims, { name: "hostName" }].map(d => typeof d === "string" ? { name: d } : d), metrics: metrics.map(m => ({ name: m })), limit: 500 };
  body.dimensionFilter = excludeQA(filter); // תמיד: מחריג תנועת בדיקות פנימית, ומשלב עם הסינון של הטבלה אם יש
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4}:runReport`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`GA4 ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = await res.json(); const merged = new Map();
  for (const r of j.rows || []) {
    const keys = r.dimensionValues.map(d => d.value); const host = keys.pop();
    if (/localhost|127\.0\.0\.1/.test(host || "")) continue;
    if (keys.some(k => /localhost|127\.0\.0\.1/.test(k || ""))) continue; // גם כמקור/מפנה (בדיקות מקומיות של סשן האתר)
    const vals = r.metricValues.map(m => Number(m.value)); const id = keys.join(" | ");
    const cur = merged.get(id) || { k: id, v: vals.map(() => 0) }; cur.v = cur.v.map((x, i) => x + vals[i]); merged.set(id, cur);
  }
  return [...merged.values()].sort((a, b) => b.v[0] - a.v[0]).slice(0, limit);
}
const table = (title, rows, cols) => `\n### ${title}\n| ${cols.join(" | ")} |\n|${cols.map(() => "---").join("|")}|\n` + rows.map(r => `| ${r.k} | ${r.v.join(" | ")} |`).join("\n") + "\n";

// טבלה שתלויה בממד מותאם (customEvent:*) שלא קיים בכל נכס, למשל בנכס של AI Lab Pro: מדלגים במקום להפיל את הדוח (25.11.2026)
const safe = async (title, cols, fn) => { try { return table(title, await fn(), cols); } catch (e) { return `\n### ${title}\n_לא זמין בנכס הזה (${String(e.message).slice(0, 80)})_\n`; } };

// ---- כניסות לפי קוד אישי (?c=) — 04.12.2026 ----
// המייל היומי של AI Lab Pro מוסיף לכל קישור קוד סתמי (&c=d4k7q2m). כאן יוצאת טבלה מלאה (בלי תקרת שורות) של כל כניסה שדף הנחיתה שלה
// כולל c=: קוד, תאריך, שעת הצפייה הראשונה והאחרונה, דף נחיתה, מדינה, מכשיר, סשנים, סשנים מעורבים, שניות מעורבות וצפיות, ואחריה אירועים לפי קוד.
// מדינה + מכשיר + שניות = מה שמבדיל אדם מסורק אבטחה של מייל. הריפו והיומן ציבוריים: מודפסים רק הקוד (תווים A-Z a-z 0-9 _ -) ונתיב הדף בלי
// מחרוזת השאילתה. ההתאמה של קוד לנמען נעשית רק במחשב של מאיר (clicks_report.py), לא כאן.
async function rawRows(token, dims, metrics, range, filter) {
  const rows = []; let tz = "";
  for (let offset = 0; ; offset += 10000) {
    const body = { dateRanges: [range], dimensions: [...dims, "hostName"].map(name => ({ name })), metrics: metrics.map(name => ({ name })), limit: 10000, offset, dimensionFilter: excludeQA(filter) };
    const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${GA4}:runReport`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`GA4 ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = await res.json(); tz = j.metadata?.timeZone || tz;
    for (const r of j.rows || []) {
      const d = r.dimensionValues.map(x => x.value); const host = d.pop();
      if (/localhost|127\.0\.0\.1/.test(host || "")) continue;
      rows.push({ d, m: r.metricValues.map(x => Number(x.value)) });
    }
    if (offset + 10000 >= (j.rowCount || 0)) break;
  }
  return { rows, tz };
}
const codeOf = lp => (/[?&]c=([A-Za-z0-9_-]{1,40})/.exec(lp || "") || [])[1] || "";
const cleanCell = s => String(s || "").replace(/[|\s]+/g, " ").trim().slice(0, 80) || "-";
const pathOf = lp => cleanCell(String(lp || "").split(/[?#]/)[0]);
const isoDate = d => /^\d{8}/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : "-";
async function codesSection(token, range) {
  const LP = "landingPagePlusQueryString";
  const filter = { filter: { fieldName: LP, stringFilter: { matchType: "PARTIAL_REGEXP", value: "[?&]c=" } } };
  const notes = [];
  const a = await rawRows(token, ["date", LP, "country", "deviceCategory"], ["sessions", "engagedSessions", "userEngagementDuration", "screenPageViews"], range, filter);
  const visits = new Map();
  for (const { d: [date, lp, country, device], m } of a.rows) {
    const code = codeOf(lp); if (!code) continue;
    const id = [code, date, pathOf(lp), cleanCell(country), cleanCell(device)].join("|");
    const cur = visits.get(id) || { code, date, path: pathOf(lp), country: cleanCell(country), device: cleanCell(device), m: [0, 0, 0, 0], first: "", last: "" };
    cur.m = cur.m.map((x, i) => x + m[i]); visits.set(id, cur);
  }
  try { // שעת הצפייה: שאילתה נפרדת, כי סשן שנמשך כמה דקות היה נספר כמה פעמים אילו הדקה הייתה ממד בטבלת הסשנים
    const b = await rawRows(token, ["dateHourMinute", LP, "country", "deviceCategory"], ["screenPageViews"], range, filter);
    for (const { d: [t, lp, country, device] } of b.rows) {
      const code = codeOf(lp); if (!code || !/^\d{12}$/.test(t)) continue;
      const cur = visits.get([code, t.slice(0, 8), pathOf(lp), cleanCell(country), cleanCell(device)].join("|")); if (!cur) continue;
      const hm = `${t.slice(8, 10)}:${t.slice(10, 12)}`;
      if (!cur.first || hm < cur.first) cur.first = hm;
      if (!cur.last || hm > cur.last) cur.last = hm;
    }
  } catch (e) { notes.push(`שעות הצפייה לא זמינות (${String(e.message).slice(0, 80)})`); }
  const rows = [...visits.values()].sort((x, y) => (x.date + x.first + x.code).localeCompare(y.date + y.first + y.code));
  let md = `\n### כניסות לפי קוד (c=)\n_${DAYS} ימים אחרונים · ${rows.length} שורות · אזור הזמן של הנכס: ${a.tz || "לא ידוע"} · שורה = קוד + יום + דף נחיתה + מדינה + מכשיר${notes.length ? " · " + notes.join(" · ") : ""}_\n`
    + "| קוד | תאריך | שעה ראשונה | שעה אחרונה | דף נחיתה | מדינה | מכשיר | סשנים | מעורבים | שניות מעורבות | צפיות |\n|---|---|---|---|---|---|---|---|---|---|---|\n"
    + rows.map(r => `| ${r.code} | ${isoDate(r.date)} | ${r.first || "-"} | ${r.last || "-"} | ${r.path} | ${r.country} | ${r.device} | ${r.m[0]} | ${r.m[1]} | ${Math.round(r.m[2])} | ${r.m[3]} |`).join("\n") + "\n";
  md += "\n### אירועים לפי קוד (c=)\n";
  try {
    const c = await rawRows(token, ["date", LP, "eventName"], ["eventCount"], range, filter);
    const ev = new Map();
    for (const { d: [date, lp, name], m } of c.rows) {
      const code = codeOf(lp); if (!code) continue;
      const id = [code, date, cleanCell(name)].join("|"); ev.set(id, (ev.get(id) || 0) + m[0]);
    }
    md += "| קוד | תאריך | אירוע | כמה |\n|---|---|---|---|\n"
      + [...ev.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([id, n]) => { const [code, date, name] = id.split("|"); return `| ${code} | ${isoDate(date)} | ${name} | ${n} |`; }).join("\n") + "\n";
  } catch (e) { md += `_לא זמין (${String(e.message).slice(0, 80)})_\n`; }
  return md;
}

const token = await googleToken(sa);
const cur = { startDate: `${DAYS}daysAgo`, endDate: "today" }, prev = { startDate: `${DAYS * 2}daysAgo`, endDate: `${DAYS + 1}daysAgo` };
if (TABLE === "codes") { // רק טבלת הקודים: מהיר, ובלי תקרות השורות של שאר הדוח
  const only = `## GA4 · נכס ${GA4} · כניסות לפי קוד · ${DAYS} ימים אחרונים (עד היום)\n_${QA_NOTE}_\n` + await codesSection(token, cur);
  console.log(only);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, only);
  process.exit(0);
}
let md = `## GA4 · ai-lab.co.il · ${DAYS} ימים אחרונים (עד היום)\n_${QA_NOTE}_\n`;
const tot = await report(token, [], ["sessions", "totalUsers", "screenPageViews"], cur, 1);
const totp = await report(token, [], ["sessions", "totalUsers", "screenPageViews"], prev, 1);
md += `\n**סה"כ:** ביקורים ${tot[0]?.v[0] ?? 0} (תקופה קודמת ${totp[0]?.v[0] ?? 0}) · משתמשים ${tot[0]?.v[1] ?? 0} · צפיות ${tot[0]?.v[2] ?? 0}\n`;
md += table("לפי יום", await report(token, ["date"], ["sessions", "totalUsers"], cur, 40), ["תאריך", "ביקורים", "משתמשים"]);
md += table("מקור / מדיום", await report(token, ["sessionSource", "sessionMedium"], ["sessions", "totalUsers", "engagedSessions"], cur, 15), ["מקור | מדיום", "ביקורים", "משתמשים", "מעורבים"]);
md += table("קמפיינים (UTM)", await report(token, ["sessionCampaignName", "sessionSource"], ["sessions", "totalUsers", "engagedSessions"], cur, 15), ["קמפיין | מקור", "ביקורים", "משתמשים", "מעורבים"]);
md += table("תוכן UTM (utm_content)", await report(token, ["sessionManualAdContent"], ["sessions", "engagedSessions"], cur, 15), ["utm_content", "ביקורים", "מעורבים"]);
md += table("דפי נחיתה", await report(token, ["landingPagePlusQueryString"], ["sessions", "engagedSessions"], cur, 15), ["דף נחיתה", "ביקורים", "מעורבים"]);
md += table("דפים נצפים", await report(token, ["pagePath"], ["screenPageViews", "totalUsers"], cur, 15), ["דף", "צפיות", "משתמשים"]);
md += table("דפים כולל פרמטרים (למשל קוד חברה ?c=)", await report(token, ["pagePathPlusQueryString"], ["screenPageViews", "totalUsers"], cur, 60), ["דף", "צפיות", "משתמשים"]);
md += table("אירועים לפי דף (בלי צפיות וגלילה)", await report(token, ["eventName", "pagePathPlusQueryString"], ["eventCount"], cur, 60,
  { notExpression: { filter: { fieldName: "eventName", inListFilter: { values: ["page_view", "session_start", "first_visit", "user_engagement", "scroll"] } } } }), ["אירוע | דף", "כמה"]);
md += await safe("לחיצות CTA (cta_click)", ["סקשן | כפתור", "לחיצות"], () => report(token, ["customEvent:cta_section", "customEvent:cta_label"], ["eventCount"], cur, 20, { filter: { fieldName: "eventName", stringFilter: { value: "cta_click" } } }));
// דף הנחיתה להורים: צפיות (landing_view) מול לחיצות (cta_click בסקשן landing_parents) — כדי לראות אם הדף ממיר בכלל (13.09.2026)
md += await safe("דף הנחיתה /parents: אירועים", ["אירוע | כפתור", "כמה"], () => report(token, ["eventName", "customEvent:cta_label"], ["eventCount"], cur, 20,
  { filter: { fieldName: "pagePath", stringFilter: { matchType: "BEGINS_WITH", value: "/parents" } } }));
md += table("מכשיר", await report(token, ["deviceCategory"], ["sessions"], cur, 5), ["מכשיר", "ביקורים"]);
try { md += await codesSection(token, cur); } catch (e) { md += `\n### כניסות לפי קוד (c=)\n_לא זמין (${String(e.message).slice(0, 80)})_\n`; }
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
