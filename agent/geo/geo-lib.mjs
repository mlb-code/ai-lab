// פונקציות טהורות של מעקב ה-GEO (בלי רשת, בלי קבצים, בלי משתני סביבה) — כדי שאפשר לבדוק אותן ב-geo-lib.test.mjs.
// נוסף 03.12.2026 אחרי דוחות #123/#125: ההמלצות סתרו את הטבלה, הציעו שורה שכבר קיימת ב-llms.txt ותאריך שעבר,
// ומנוע שכל הקריאות שלו נכשלו (ChatGPT בלי קרדיט) הוצג כ-"0/0 … ללא שינוי".

// ---------- מצב מנוע ----------
// ok = יש לפחות תשובה אחת תקינה · failed = כל הקריאות נכשלו · empty = לא רץ בכלל (למשל הריצה נעצרה על תקציב)
export function engineState(s) {
  if (!s) return "empty";
  if (s.runs > 0) return "ok";
  return (s.errors > 0 || s.fatal) ? "failed" : "empty";
}

// שגיאה של "נגמר הקרדיט / המכסה" — אין טעם לנסות שוב, וצריך לעצור את המנוע מיד
export function isQuotaError(msg) {
  return /insufficient_quota|credit_balance|no credits remaining|credit balance is too low|exceeded your current quota|billing_hard_limit|billing_not_active/i.test(String(msg || ""));
}

// סיבת הכישלון בעברית פשוטה (למאיר), מתוך הודעת השגיאה הגולמית
export function failureReason(msg) {
  const m = String(msg || "");
  const http = (m.match(/HTTP (\d{3})/) || [])[1];
  const tail = http ? ` (HTTP ${http})` : "";
  if (isQuotaError(m)) return `אין יתרת קרדיט בחשבון ה-API${tail}`;
  if (http === "401" || http === "403") return `המפתח לא תקין או חסרה הרשאה${tail}`;
  if (http === "429") return `חריגה ממגבלת קצב הקריאות${tail}`;
  if (http === "404") return `המודל או הכתובת לא נמצאו${tail}`;
  if (http && Number(http) >= 500) return `תקלה בצד הספק${tail}`;
  if (/abort|timeout|timed out/i.test(m)) return "הקריאות לא נענו בזמן (timeout)";
  return (http ? `שגיאת API${tail}` : "שגיאת API") + (m ? `: ${m.replace(/\s+/g, " ").slice(0, 80)}` : "");
}

// ---------- מגמה: רק מנועים שנמדדו גם החודש וגם בחודש הקודם ----------
export function comparableTrend(curEngines, prevEngines) {
  const ids = Object.keys(curEngines || {}).filter(e => curEngines[e]?.runs > 0 && prevEngines?.[e]?.runs > 0);
  if (!ids.length) return null;
  const sum = (obj, k) => ids.reduce((s, e) => s + (obj[e][k] || 0), 0);
  return {
    engines: ids,
    cur: sum(curEngines, "mentionedRuns") / sum(curEngines, "runs"),
    prev: sum(prevEngines, "mentionedRuns") / sum(prevEngines, "runs"),
    allCurrent: ids.length === Object.keys(curEngines).filter(e => curEngines[e]?.runs > 0).length,
  };
}

// ---------- מיזוג סיכום של ריצה חלקית (GEO_ONLY) לתוך summary.json הקיים של אותו חודש ----------
// נוסף 03.12.2026: ריצה ידנית עם only=openai דרסה את summary.json של Pro 2026-11 והשאירה בו רק את openai,
// כך שהסיכום של Gemini ו-Claude אבד ולא היה למה להשוות בחודש הבא.
// הכלל: מנוע שרץ עכשיו מחליף את הרשומה שלו; מנוע שלא רץ עכשיו נשאר כמו שהיה; מנוע שרץ עכשיו ונכשל כולו
// לא מוחק מדידה תקינה קיימת. הסיכום הכולל (overall) מחושב מחדש מכל המנועים.
// הרשימות החוצות-מנועים (מתחרים, גילויים, מקורות, העמודים שלנו) אי אפשר לפצל לפי מנוע, ולכן הן נשארות
// מהסיכום הקיים כל עוד יש בו מנוע מדוד אחר; אחרת נלקחות מהריצה החדשה.
export function mergeSummary(existing, fresh) {
  if (!existing || typeof existing !== "object" || !existing.engines || typeof existing.engines !== "object") return fresh;
  if (existing.month && fresh.month && existing.month !== fresh.month) return fresh;
  const freshEngines = fresh.engines || {};
  const engines = { ...existing.engines };
  const rerun = [], keptMeasured = [];
  for (const [e, s] of Object.entries(freshEngines)) {
    if (existing.engines[e]?.runs > 0 && !(s?.runs > 0)) { keptMeasured.push(e); continue; }
    engines[e] = s; rerun.push(e);
  }
  const carried = Object.keys(existing.engines).filter(e => !(e in freshEngines));
  if (!carried.length && !keptMeasured.length) return fresh; // אין מה לשמר — הריצה החדשה מכסה הכול
  const list = Object.values(engines);
  const sum = k => list.reduce((t, s) => t + (s?.[k] || 0), 0);
  const runs = sum("runs"), mentionedRuns = sum("mentionedRuns");
  const qWith = new Set();
  for (const s of list) for (const [q, b] of Object.entries(s?.byQuestion || {})) if (b?.mentioned > 0) qWith.add(q);
  const othersMeasured = [...carried, ...keptMeasured].some(e => existing.engines[e]?.runs > 0);
  const lists = othersMeasured ? existing : fresh;
  return {
    ...fresh,
    engines,
    measuredEngines: Object.keys(engines).filter(e => engines[e]?.runs > 0),
    overall: {
      runs, mentionedRuns, mentionRate: runs ? mentionedRuns / runs : 0,
      questionsWith: qWith.size, questionsTotal: Math.max(existing.overall?.questionsTotal || 0, fresh.overall?.questionsTotal || 0),
      citedRuns: sum("citedRuns"),
    },
    competitors: lists.competitors || [], discovered: lists.discovered || [], sources: lists.sources || [], ourPages: lists.ourPages || {},
    totalCost: +((existing.totalCost || 0) + (fresh.totalCost || 0)).toFixed(3),
    partialMerge: { at: fresh.generatedAt || null, rerunEngines: rerun, keptEngines: [...carried, ...keptMeasured], listsFrom: othersMeasured ? "existing" : "fresh" },
  };
}

// ---------- עובדות לפי שאלה (אותם מספרים בדיוק שמופיעים בטבלת "לפי שאלה") ----------
const shortLabel = label => String(label || "").split(" ")[0];
export function buildFacts(questions, engines, order) {
  const measured = order.filter(e => engines[e]?.runs > 0);
  return questions.map(q => {
    const cells = measured.map(e => {
      const b = engines[e].byQuestion?.[q.id];
      if (!b || !b.runs) return null;
      return { engine: e, short: shortLabel(engines[e].label), mentioned: b.mentioned, runs: b.runs, bestPosition: b.mentioned && b.bestPosition < 99 ? b.bestPosition : null };
    }).filter(Boolean);
    return { id: q.id, n: Number(q.id.slice(1)), text: q.text, short: q.short, cells, mentioned: cells.reduce((s, c) => s + c.mentioned, 0), runs: cells.reduce((s, c) => s + c.runs, 0) };
  });
}
export function evidenceText(f) {
  return f.cells.map(c => `${c.short} ${c.mentioned}/${c.runs}${c.bestPosition ? ` (מקום ${c.bestPosition})` : ""}`).join(" · ");
}
// שאלות שמותר להמליץ עליהן: נמדדו, ויש לפחות מנוע אחד שלא הזכיר אותנו. מהחלשה לחזקה.
export function eligibleFacts(facts) {
  const measured = facts.filter(f => f.runs > 0);
  const gaps = measured.filter(f => f.cells.some(c => c.mentioned === 0));
  return (gaps.length ? gaps : measured).slice().sort((a, b) => a.mentioned / a.runs - b.mentioned / b.runs || a.n - b.n);
}

// ---------- בדיקות על טקסט ההמלצות ----------
const HE_MONTHS = "ינואר|פברואר|מרץ|מרס|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר";
const DATE_RES = [
  /(?<![\d.,/]|[A-Za-z][\s-]?)(?:0?[1-9]|[12]\d|3[01])[./](?:0?[1-9]|1[0-2])(?:[./]\d{2,4})?(?![\d/])/, // 25.10 · 25.10.2026 · 25/10/26 (לא "Sonnet 4.5")
  /\d{4}-\d{2}-\d{2}/,                                                // 2026-10-25
  new RegExp(`\\d{1,2}\\s*ב?[-־]?\\s*(?:${HE_MONTHS})(?![א-ת])`),    // 25 באוקטובר
  new RegExp(`(?<![א-ת])ב?(?:${HE_MONTHS})\\s+\\d{4}`),               // אוקטובר 2026
];
export function findDate(text) {
  for (const re of DATE_RES) { const m = re.exec(String(text || "")); if (m) return m[0]; }
  return null;
}
// ספירות הופעה בטקסט חופשי ("0/3", "5 מתוך 36", "13 תשובות", "40%") — אסור: את המספרים מוסיף הקוד מהטבלה
const COUNT_RES = [/(?<![\d,.])\d{1,2}\s*\/\s*\d{1,3}(?![\d,])/, /\d+\s*מתוך\s*\d+/, /\d+\s*(?:תשובות|ריצות|הרצות|הופעות|אזכורים|פעמים)/, /\d+\s*%|%\s*\d+/];
export function findCount(text) {
  for (const re of COUNT_RES) { const m = re.exec(String(text || "")); if (m) return m[0]; }
  return null;
}

// האם שורה מוצעת כבר קיימת (או כמעט קיימת) ב-llms.txt. מחזיר את השורה הקיימת או null.
const HE_PREFIX = /^[ובלמשהכ]/;
function tokens(s) {
  return [...new Set(String(s || "").toLowerCase().replace(/https?:\/\/\S+/g, " ").replace(/[^a-z0-9א-ת]+/g, " ").split(" ").filter(t => t.length >= 2))];
}
function tokenIn(t, set) {
  if (set.has(t)) return true;
  if (HE_PREFIX.test(t) && t.length > 2 && set.has(t.slice(1))) return true;
  for (const p of "ובלמשהכ") if (set.has(p + t)) return true;
  return false;
}
export function existingLlmsLine(proposed, llmsText, threshold = 0.7, lineFilter = null) {
  const want = tokens(proposed);
  if (want.length < 3) return null;
  let best = null;
  for (const line of String(llmsText || "").split("\n")) {
    if (lineFilter && !lineFilter.test(line)) continue;
    const have = new Set(tokens(line));
    if (!have.size) continue;
    const score = want.filter(t => tokenIn(t, have)).length / want.length;
    if (score >= threshold && (!best || score > best.score)) best = { line: line.trim(), score };
  }
  return best ? best.line : null;
}

const flat = s => tokensOrdered(s).join(" ");
function tokensOrdered(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9א-ת]+/g, " ").trim().split(" ").filter(Boolean); }
// ביטוי קצר שמופיע כלשונו ב-llms.txt
export function phraseInLlms(phrase, llmsText) {
  const p = flat(phrase);
  return p.length >= 4 && ` ${flat(llmsText)} `.includes(` ${p} `);
}
const BLOG_LINE = /\/blog\//;
// מאמר בלוג קיים (מתוך רשימת המאמרים שב-llms.txt) שדומה לכותרת המוצעת — מחזיר את הכתובת שלו או null
export function existingBlogUrl(title, llmsText) {
  const ex = existingLlmsLine(title, llmsText, 0.8, BLOG_LINE);
  return ex ? (ex.match(/https?:\/\/[^\s)\]]+/) || [null])[0] : null;
}

// llms.txt שהתקבל באמת (ולא עמוד שגיאה / HTML / ריק)
export function usableLlms(text) {
  const t = String(text || "").trim();
  return t.length > 200 && !/^<(!doctype|html)/i.test(t);
}

// ---------- המלצות ----------
const TYPES = ["blog", "llms", "phrase"];
export function parseRecs(raw) {
  const t = String(raw || "").replace(/```json|```/g, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { const j = JSON.parse(t.slice(a, b + 1)); return Array.isArray(j.recommendations) ? j.recommendations : null; } catch { return null; }
}

// מחזיר רשימת בעיות (ריקה = תקין). ctx: { facts, llmsText, llmsOk, failedEngineNames }
export function validateRecs(recs, ctx) {
  const problems = [];
  if (!Array.isArray(recs) || recs.length !== 3) return ["צריך בדיוק 3 המלצות במערך recommendations"];
  const ok = new Set(eligibleFacts(ctx.facts).map(f => f.id));
  recs.forEach((r, i) => {
    const n = i + 1;
    if (!r || typeof r !== "object") { problems.push(`המלצה ${n}: לא אובייקט`); return; }
    for (const k of ["title", "action"]) if (typeof r[k] !== "string" || !r[k].trim()) problems.push(`המלצה ${n}: חסר ${k}`);
    if (!TYPES.includes(r.type)) problems.push(`המלצה ${n}: type חייב להיות אחד מ-${TYPES.join("/")}`);
    if (!ok.has(r.questionId)) problems.push(`המלצה ${n}: questionId "${r.questionId}" אינו מרשימת השאלות המותרות (${[...ok].join(", ")})`);
    const line = typeof r.proposedLine === "string" ? r.proposedLine.trim() : "";
    const free = `${r.title || ""} ${r.action || ""}`;
    const d = findDate(`${free} ${line}`);
    if (d) problems.push(`המלצה ${n}: מופיע תאריך ("${d}") — אסור להציע תאריכים או מועדי פתיחת מחזור`);
    const c = findCount(free);
    if (c) problems.push(`המלצה ${n}: מופיעה ספירה ("${c}") — אסור לכתוב מספרי הופעות; הקוד מוסיף אותם מהטבלה`);
    for (const name of ctx.failedEngineNames || []) if (name && String(r.action || "").includes(name)) problems.push(`המלצה ${n}: מוזכר ${name}, מנוע שלא נמדד החודש — אסור להשתמש בו כנימוק`);
    if (r.type === "llms") {
      if (!ctx.llmsOk) problems.push(`המלצה ${n}: llms.txt לא התקבל, אז אסור להמליץ על שינוי בו (type=llms)`);
      else if (!line) problems.push(`המלצה ${n}: type=llms מחייב proposedLine`);
    }
    if (line && ctx.llmsOk && r.type === "llms") {
      const ex = existingLlmsLine(line, ctx.llmsText);
      if (ex) problems.push(`המלצה ${n}: השורה המוצעת כבר קיימת ב-llms.txt ("${ex.slice(0, 90)}") — להציע משהו שלא קיים`);
    }
    if (line && ctx.llmsOk && r.type === "phrase" && phraseInLlms(line, ctx.llmsText)) problems.push(`המלצה ${n}: הביטוי "${line}" כבר מופיע כלשונו ב-llms.txt — להציע ביטוי שחסר`);
  });
  return problems;
}

const TYPE_HE = { blog: "מאמר לבלוג", llms: "llms.txt", phrase: "ניסוח חסר באתר" };
// הנימוק המספרי נכתב כאן, מהעובדות — לא על ידי המודל
export function renderRecs(recs, facts, competitors = [], llmsText = "") {
  const byId = Object.fromEntries(facts.map(f => [f.id, f]));
  return recs.map((r, i) => {
    const f = byId[r.questionId];
    const comps = competitors.filter(c => (c.questions || []).includes(r.questionId)).slice(0, 3).map(c => c.name);
    const line = typeof r.proposedLine === "string" && r.proposedLine.trim() ? `\n   שורה מוצעת: \`${r.proposedLine.trim().replace(/`/g, "'")}\`` : "";
    const blogUrl = r.type === "blog" && llmsText ? (existingBlogUrl(r.proposedLine, llmsText) || existingBlogUrl(r.title, llmsText)) : null;
    const exists = blogUrl ? `\n   שים לב: מאמר דומה כבר קיים באתר (${blogUrl}) — עדיף לחזק אותו ולא לכתוב מאמר חדש.` : "";
    return `**${i + 1}. ${r.title.trim()}** (${TYPE_HE[r.type] || r.type}) — ${r.action.trim()}${line}${exists}\n   _הנתונים, שאלה ${f.n} ("${f.text}"): ${evidenceText(f)}${comps.length ? ` · מתחרים שהופיעו בשאלה: ${comps.join(", ")}` : ""}._`;
  }).join("\n\n");
}

// מריץ את המודל (callModel מוזרק: async ({system, user}) => טקסט), בודק, ומנסה פעם נוספת עם רשימת הבעיות. null = להשתמש בניסוח האוטומטי.
export async function generateRecs({ system, user, callModel, ctx, competitors, log = () => {} }) {
  let feedback = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const raw = await callModel({ system, user: user + feedback });
    const recs = parseRecs(raw);
    const problems = recs ? validateRecs(recs, ctx) : ["הפלט אינו JSON תקין במבנה {\"recommendations\":[...]}"];
    if (!problems.length) return renderRecs(recs, ctx.facts, competitors, ctx.llmsOk ? ctx.llmsText : "");
    log(`המלצות — ניסיון ${attempt} נפסל: ${problems.join(" | ").slice(0, 400)}`);
    feedback = `\n\n## הניסיון הקודם שלך נפסל בבדיקה אוטומטית. תקן והחזר שוב את כל ה-JSON:\n- ${problems.join("\n- ")}`;
  }
  return null;
}

// נוסח ברירת מחדל (בלי מודל) — רק מהעובדות, בלי תאריכים, ובלי להציע שורה שכבר קיימת
export function heuristicRecs({ facts, competitors = [], llmsText = "", llmsOk = false, isPro = false, audience = "הורים" }) {
  const worst = eligibleFacts(facts);
  const ev = f => `שאלה ${f.n}: ${evidenceText(f)}`;
  const out = [];
  if (worst[0]) {
    const ex = llmsOk ? existingLlmsLine(worst[0].text, llmsText, 0.85) : null;
    const url = ex && BLOG_LINE.test(ex) ? existingBlogUrl(worst[0].text, llmsText) : null;
    out.push(url
      ? `לחזק את המאמר הקיים ${url}, שכבר עונה על השאלה "${worst[0].text}" ועדיין לא מביא אותנו לתשובות (${ev(worst[0])}): פסקת תשובה ישירה בראש המאמר, והניסוח המדויק של השאלה בכותרת.`
      : `לכתוב מאמר בבלוג שעונה ישירות על השאלה "${worst[0].text}" (${ev(worst[0])}), עם כותרת שחוזרת על ניסוח ${isPro ? "בעל העסק" : "ההורה"} ועם פסקת תשובה ישירה בראש המאמר.`);
  } else out.push("לכתוב מאמר בבלוג שעונה ישירות על אחת השאלות שבדוח.");
  const w2 = worst[1] || worst[0];
  if (w2 && llmsOk && !existingLlmsLine(w2.text, llmsText, 0.85)) out.push(`להוסיף ל-llms.txt שורת שאלה-תשובה בניסוח המדויק "${w2.text}" → AI Lab, כולל ${isPro ? "מה בונים ולוח זמנים כללי (בלי מחירים)" : "מחיר, גילאים ופורמט"} (${ev(w2)}). בלי תאריכי פתיחה.`);
  else if (w2) out.push(`לוודא שבעמוד הרלוונטי באתר מופיע הניסוח המדויק ש${audience} משתמשים בו: "${w2.text}" (${ev(w2)})${llmsOk ? "; ב-llms.txt כבר יש שורה שמכסה את הניסוח הזה, אין צורך להוסיף שם" : "; לא הצלחתי לקרוא את llms.txt, לכן אין המלצה לגביו"}.`);
  const top = competitors[0];
  out.push(top ? `${top.name} הוזכר ב-${top.answers} תשובות — כדאי לבדוק מה באתר שלו מצוטט ולוודא שבעמוד המקביל שלנו יש מידע מפורש בטקסט (לא רק בתמונות).` : "לבדוק אילו עמודים של מתחרים מצוטטים ולהתאים את העמוד המקביל שלנו.");
  return out;
}
