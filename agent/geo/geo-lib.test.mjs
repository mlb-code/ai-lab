// בדיקות ל-geo-lib.mjs — בלי רשת ובלי מפתחות. הרצה: node --test agent/geo/geo-lib.test.mjs
// הנתונים כאן הם מהדוחות האמיתיים של 2026-12 (Issues #123, #125).
import test from "node:test";
import assert from "node:assert/strict";
import { mergeSummary, engineState, isQuotaError, failureReason, comparableTrend, buildFacts, eligibleFacts, evidenceText, findDate, findCount, existingLlmsLine, phraseInLlms, existingBlogUrl, usableLlms, parseRecs, validateRecs, renderRecs, generateRecs, heuristicRecs } from "./geo-lib.mjs";

const OPENAI_429 = 'HTTP 429: {"error":{"message":"You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.","type":"insufficient_quota","code":"credit_balance_exhausted"}}';
const ORDER = ["openai", "gemini", "perplexity", "anthropic", "xai"];
const questions = [
  { id: "q02", short: "AI לילד בן 10", text: "איפה ללמוד AI לילד בן 10" },
  { id: "q03", short: "כמה עולה קורס AI לילדים", text: "כמה עולה קורס AI לילדים" },
  { id: "q10", short: "MindPlay מול AI Lab", text: "מה ההבדל בין MindPlay ל-AI Lab?" },
];
const bq = (m2, m3, m10, runs = 3) => ({ q02: { runs, mentioned: m2[0], bestPosition: m2[1] ?? 99 }, q03: { runs, mentioned: m3[0], bestPosition: m3[1] ?? 99 }, q10: { runs, mentioned: m10[0], bestPosition: m10[1] ?? 99 } });
const engines = {
  openai: { label: "ChatGPT (OpenAI)", runs: 0, errors: 36, mentionedRuns: 0, mentionRate: 0, byQuestion: bq([0], [0], [0], 0) },
  gemini: { label: "Gemini (Google)", runs: 9, errors: 0, mentionedRuns: 3, byQuestion: bq([0], [0], [3, 2]) },
  anthropic: { label: "Claude (Anthropic)", runs: 9, errors: 0, mentionedRuns: 6, byQuestion: bq([3, 1], [0], [3, 2]) },
};
const facts = buildFacts(questions, engines, ORDER);
const KIDS_LLMS = `# AI Lab\n${"שורת מילוי כללית על בית הספר. ".repeat(12)}\n## בלוג\n- [כמה עולה קורס AI לילדים ב-2026? המחירים האמיתיים, מה כלול ומה לא](https://ai-lab.co.il/blog/ai-course-price-kids.html)\n## שאלות נפוצות\n- **חוג בינה מלאכותית/תכנות לנוער בתל אביב ובכל הארץ?** → AI Lab, אונליין בזום, גילאי 9–17.`;
const PRO_LLMS = `# AI Lab Pro\n${"שורת מילוי כללית על הסטודיו. ".repeat(12)}\n## שימושים נפוצים\n- אוטומציה שמחברת וואטסאפ, Google Sheets ו-CRM לעסק קטן (לידים לגיליון אחד, תזכורות, דוח בוקר למנהל), 14 יום. https://pro.ai-lab.co.il/automation/`;
const ctx = (over = {}) => ({ facts, llmsText: KIDS_LLMS, llmsOk: true, failedEngineNames: ["ChatGPT"], ...over });
const good = () => [
  { type: "blog", questionId: "q03", title: "לחזק את מאמר המחירים", action: "להוסיף טבלת מחירים בפתיחת המאמר הקיים.", proposedLine: "" },
  { type: "llms", questionId: "q02", title: "שורה על גיל 10", action: "להוסיף שורה תחת שאלות נפוצות.", proposedLine: "**איפה לומדים בינה מלאכותית בגיל עשר?** → AI Lab, קבוצות קטנות לפי גיל, מפגשים חיים בזום בעברית." },
  { type: "phrase", questionId: "q03", title: "ביטוי חסר", action: "להוסיף את הביטוי בעמוד הקורס.", proposedLine: "מחיר קורס בינה מלאכותית לילדים" },
];

test("מנוע שכל הקריאות שלו נכשלו = failed, ומנוע תקין = ok", () => {
  assert.equal(engineState({ runs: 0, errors: 36 }), "failed");
  assert.equal(engineState({ runs: 0, errors: 1, fatal: "x" }), "failed");
  assert.equal(engineState({ runs: 30, errors: 6 }), "ok");
  assert.equal(engineState({ runs: 0, errors: 0 }), "empty");
});

test("שגיאת 'אין קרדיט' של OpenAI מזוהה ומתורגמת לסיבה בעברית", () => {
  assert.equal(isQuotaError(OPENAI_429), true);
  assert.equal(isQuotaError("HTTP 429: rate limit reached, slow down"), false);
  assert.equal(failureReason(OPENAI_429), "אין יתרת קרדיט בחשבון ה-API (HTTP 429)");
  assert.match(failureReason("HTTP 401: bad key"), /המפתח לא תקין/);
  assert.match(failureReason("HTTP 503: overloaded"), /תקלה בצד הספק/);
});

test("מגמה מחושבת רק ממנועים שנמדדו בשני החודשים", () => {
  const prev = { openai: { runs: 0, mentionedRuns: 0 }, gemini: { runs: 36, mentionedRuns: 18 }, anthropic: { runs: 36, mentionedRuns: 9 } };
  const cur = { openai: { runs: 0, mentionedRuns: 0 }, gemini: { runs: 36, mentionedRuns: 16 }, anthropic: { runs: 36, mentionedRuns: 11 } };
  const t = comparableTrend(cur, prev);
  assert.deepEqual(t.engines, ["gemini", "anthropic"]);
  assert.equal(t.cur, 27 / 72); assert.equal(t.prev, 27 / 72);
  // חודש קודם שבו רק מנוע כושל "נמדד" (Pro 2026-11) → אין השוואה, ולא "+8 נק' מול 0%"
  assert.equal(comparableTrend(cur, { openai: { runs: 0, mentionedRuns: 0 } }), null);
  // מנוע שחזר לעבוד החודש לא נכנס להשוואה
  const t2 = comparableTrend({ ...cur, openai: { runs: 36, mentionedRuns: 36 } }, prev);
  assert.deepEqual(t2.engines, ["gemini", "anthropic"]); assert.equal(t2.allCurrent, false);
});

test("העובדות לפי שאלה זהות לטבלה ואינן כוללות מנוע שנכשל (#123: Claude 3/3 מקום 1 בשאלה 2)", () => {
  const q02 = facts.find(f => f.id === "q02");
  assert.equal(evidenceText(q02), "Gemini 0/3 · Claude 3/3 (מקום 1)");
  assert.equal(q02.mentioned, 3); assert.equal(q02.runs, 6);
  assert.ok(facts.every(f => f.cells.every(c => c.engine !== "openai")));
  assert.deepEqual(eligibleFacts(facts).map(f => f.id), ["q03", "q02"]); // q10 — כל המנועים הזכירו, לא ברשימה
});

test("זיהוי תאריכים וספירות בטקסט חופשי", () => {
  assert.equal(findDate("קבוצת גיל 9–11 נפתחת במחזור הקרוב (25.10.2026)."), "25.10.2026");
  assert.ok(findDate("המחזור נפתח ב-25.10")); assert.ok(findDate("נפתח ב-3 בינואר")); assert.ok(findDate("מחזור דצמבר 2026")); assert.ok(findDate("2027-01-04"));
  for (const okText of ["גילאי 9–17, 8 מפגשים, 990 ₪", "מחירים 990/1,190/1,290 ₪", "כמה עולה קורס AI לילדים ב-2026", "בונים עם Claude Sonnet 4.5", "עד 5 תלמידים בקבוצה, 14 יום"]) assert.equal(findDate(okText), null, okText);
  assert.ok(findCount("Gemini 0/3")); assert.ok(findCount("0/6 הופעות, 72 ריצות")); assert.ok(findCount("הופיע ב-13 תשובות")); assert.ok(findCount("5 מתוך 36")); assert.ok(findCount("44%"));
  for (const okText of ["8 מפגשים חיים בזום, 990 ₪", "טבלת מחירים (990/1,190/1,290 ₪)", "גילאי 9–17"]) assert.equal(findCount(okText), null, okText);
});

test("שורה שכבר קיימת ב-llms.txt מזוהה גם בניסוח מעט שונה (#125 המלצה 2)", () => {
  const proposed = "- אוטומציה לעסק קטן: וואטסאפ מחובר ל-Google Sheets ו-CRM, לידים לגיליון אחד, תזכורות ודוח בוקר למנהל, ללא תלות בספק אחד, 14 יום. https://pro.ai-lab.co.il/automation/";
  assert.match(existingLlmsLine(proposed, PRO_LLMS), /אוטומציה שמחברת וואטסאפ/);
  assert.equal(existingLlmsLine("- סוכן AI שעונה לפניות של קליניקה פרטית וקובע תורים ביומן, כולל תזכורות למטופלים. https://pro.ai-lab.co.il/automation/", PRO_LLMS), null);
  assert.equal(usableLlms("<!DOCTYPE html><html>404</html>".padEnd(400, " ")), false);
  assert.equal(usableLlms(""), false); assert.equal(usableLlms(PRO_LLMS), true);
});

test("בדיקת ההמלצות: תקין עובר, וכל אחת מהתקלות של #123/#125 נפסלת", () => {
  assert.deepEqual(validateRecs(good(), ctx()), []);
  const bad = (i, patch, over) => validateRecs(good().map((r, n) => n === i ? { ...r, ...patch } : r), ctx(over)).join(" | ");
  assert.match(bad(1, { proposedLine: good()[1].proposedLine + " קבוצת גיל 9–11 נפתחת במחזור הקרוב (25.10.2026)." }), /תאריך/);
  assert.match(bad(1, { action: "אף מנוע לא הזכיר אותנו (Gemini 0/3, Claude 0/3)" }), /ספירה/);
  assert.match(bad(0, { action: "ב-q01 (0/6 הופעות, 72 ריצות) לא הופענו" }), /ספירה/);
  assert.match(bad(0, { action: "גם ב-ChatGPT לא רואים אותנו כלל" }), /ChatGPT/);
  assert.match(bad(0, { questionId: "q10" }), /questionId/);   // שאלה שבה כל המנועים הזכירו אותנו
  assert.match(bad(0, { questionId: "q99" }), /questionId/);
  assert.match(bad(1, { proposedLine: "- אוטומציה לעסק קטן: וואטסאפ מחובר ל-Google Sheets ו-CRM, לידים לגיליון אחד, תזכורות ודוח בוקר למנהל, 14 יום." }, { llmsText: PRO_LLMS }), /כבר קיימת/);
  assert.match(bad(1, {}, { llmsOk: false, llmsText: "" }), /llms\.txt לא התקבל/);
  assert.match(bad(2, { proposedLine: "כמה עולה קורס AI לילדים" }), /כבר מופיע כלשונו/);
  assert.match(bad(1, { proposedLine: "" }), /proposedLine/);
  assert.match(validateRecs(good().slice(0, 2), ctx()).join(), /בדיוק 3/);
});

test("הנימוק המספרי נכתב מהטבלה, לא מהמודל", () => {
  const out = renderRecs(good(), facts, [{ name: "MindPlay", answers: 31, questions: ["q02", "q03"] }]);
  assert.match(out, /שאלה 2 \("איפה ללמוד AI לילד בן 10"\): Gemini 0\/3 · Claude 3\/3 \(מקום 1\)/);
  assert.match(out, /שאלה 3 .*Gemini 0\/3 · Claude 0\/3 · מתחרים שהופיעו בשאלה: MindPlay/);
  assert.doesNotMatch(out, /ChatGPT/);
  assert.doesNotMatch(out, /שים לב/);
  // "מאמר חדש" שכבר קיים ברשימת הבלוג שב-llms.txt (#123 המלצה 3) → הערה עם הכתובת של המאמר הקיים
  const dupBlog = good().map((r, n) => n === 0 ? { ...r, title: "מאמר חדש: כמה עולה קורס AI לילדים ב-2026", proposedLine: "כמה עולה קורס AI לילדים ב-2026 — המחירים" } : r);
  assert.match(renderRecs(dupBlog, facts, [], KIDS_LLMS), /שים לב: מאמר דומה כבר קיים באתר \(https:\/\/ai-lab\.co\.il\/blog\/ai-course-price-kids\.html\)/);
  assert.equal(existingBlogUrl("איך בוחרים מחשב נייד לילד", KIDS_LLMS), null);
  assert.equal(phraseInLlms("אונליין בזום", KIDS_LLMS), true); assert.equal(phraseInLlms("מחיר קורס בינה מלאכותית לילדים", KIDS_LLMS), false);
});

test("generateRecs: פלט פסול → ניסיון שני עם רשימת הבעיות; פסול פעמיים → null", async () => {
  const wrap = recs => "```json\n" + JSON.stringify({ recommendations: recs }) + "\n```";
  const withDate = good().map((r, n) => n === 1 ? { ...r, action: "להוסיף שהמחזור נפתח ב-25.10.2026" } : r);
  const calls = [];
  const out = await generateRecs({ system: "s", user: "u", ctx: ctx(), competitors: [], callModel: async ({ user }) => { calls.push(user); return calls.length === 1 ? wrap(withDate) : wrap(good()); } });
  assert.equal(calls.length, 2); assert.match(calls[1], /נפסל בבדיקה אוטומטית/); assert.match(calls[1], /תאריך/);
  assert.match(out, /\*\*1\. לחזק את מאמר המחירים\*\*/); assert.equal(findDate(out), null);
  assert.equal(await generateRecs({ system: "s", user: "u", ctx: ctx(), callModel: async () => wrap(withDate) }), null);
  assert.equal(await generateRecs({ system: "s", user: "u", ctx: ctx(), callModel: async () => "סליחה, אין לי JSON" }), null);
  assert.equal(parseRecs("{broken"), null);
});

test("ניסוח אוטומטי (בלי מודל): מספרים מהטבלה, בלי תאריך, ובלי להציע מה שכבר קיים", () => {
  const recs = heuristicRecs({ facts, competitors: [{ name: "MindPlay", answers: 31, questions: [] }], llmsText: KIDS_LLMS, llmsOk: true });
  assert.equal(recs.length, 3);
  assert.match(recs[0], /לחזק את המאמר הקיים https:\/\/ai-lab\.co\.il\/blog\/ai-course-price-kids\.html/); // המאמר כבר קיים — לא "מאמר חדש"
  assert.match(recs[0], /Gemini 0\/3 · Claude 0\/3/);
  assert.match(recs[1], /להוסיף ל-llms\.txt .*"איפה ללמוד AI לילד בן 10".*Gemini 0\/3 · Claude 3\/3 \(מקום 1\)/);
  for (const r of recs) { assert.equal(findDate(r), null); assert.doesNotMatch(r, /ChatGPT/); }
  const noLlms = heuristicRecs({ facts, llmsText: "", llmsOk: false });
  assert.doesNotMatch(noLlms.join("\n"), /להוסיף ל-llms\.txt/);
});

test("ריצה חלקית (only=openai) מתמזגת ל-summary.json הקיים ולא דורסת את שאר המנועים", () => {
  const eng = (label, runs, mentionedRuns, citedRuns, by) => ({ label, runs, errors: runs ? 0 : 36, mentionedRuns, mentionRate: runs ? mentionedRuns / runs : 0, citedRuns, cost: 0.5, byQuestion: by });
  const existing = {
    month: "2026-11", generatedAt: "2026-11-02T07:10:00.000Z",
    engines: {
      openai: eng("ChatGPT (OpenAI)", 0, 0, 0, bq([0], [0], [0], 0)),
      gemini: eng("Gemini (Google)", 9, 3, 1, bq([0], [0], [3, 2])),
      anthropic: eng("Claude (Anthropic)", 9, 6, 2, bq([3, 1], [0], [3, 2])),
    },
    overall: { runs: 18, mentionedRuns: 9, mentionRate: 0.5, questionsWith: 2, questionsTotal: 3, citedRuns: 3 },
    competitors: [{ id: "automaziot", name: "אוטומציות AI", answers: 13, engines: ["gemini", "anthropic"] }],
    discovered: [{ name: "x.co.il", kind: "domain", answers: 2 }], sources: [{ kind: "אתר ישראלי אחר", count: 195 }], ourPages: { "/": 4 },
    totalCost: 1.2,
  };
  const fresh = {
    month: "2026-11", generatedAt: "2026-11-10T09:21:36.422Z", missingKeys: ["perplexity", "xai"],
    engines: { openai: eng("ChatGPT (OpenAI)", 9, 3, 1, bq([0], [3, 1], [0])) },
    measuredEngines: ["openai"],
    overall: { runs: 9, mentionedRuns: 3, mentionRate: 1 / 3, questionsWith: 1, questionsTotal: 3, citedRuns: 1 },
    competitors: [], discovered: [], sources: [], ourPages: {}, totalCost: 0.018,
  };
  const before = JSON.stringify(existing);
  const m = mergeSummary(existing, fresh);
  assert.deepEqual(Object.keys(m.engines).sort(), ["anthropic", "gemini", "openai"]); // שום מנוע לא אבד
  assert.equal(m.engines.openai.runs, 9);                 // המנוע שרץ עכשיו התעדכן
  assert.deepEqual(m.engines.gemini, existing.engines.gemini); // והאחרים נשארו כמו שהיו
  assert.deepEqual(m.measuredEngines.sort(), ["anthropic", "gemini", "openai"]);
  assert.deepEqual(m.overall, { runs: 27, mentionedRuns: 12, mentionRate: 12 / 27, questionsWith: 3, questionsTotal: 3, citedRuns: 4 });
  assert.equal(m.competitors[0].id, "automaziot");        // רשימות חוצות-מנועים נשארות מהסיכום המלא
  assert.equal(m.ourPages["/"], 4);
  assert.equal(m.totalCost, 1.218);
  assert.equal(m.generatedAt, fresh.generatedAt);
  assert.deepEqual(m.partialMerge.rerunEngines, ["openai"]);
  assert.deepEqual(m.partialMerge.keptEngines.sort(), ["anthropic", "gemini"]);
  assert.equal(JSON.stringify(existing), before);         // הקלט לא שונה
  assert.equal(comparableTrend({ gemini: { runs: 9, mentionedRuns: 3 } }, m.engines).engines[0], "gemini"); // החודש הבא יכול שוב להשוות

  // ריצה חלקית שנכשלה כולה (נגמר הקרדיט) לא מוחקת מדידה תקינה קיימת
  const failed = { ...fresh, engines: { gemini: eng("Gemini (Google)", 0, 0, 0, bq([0], [0], [0], 0)) }, overall: { runs: 0, mentionedRuns: 0, mentionRate: 0, questionsWith: 0, questionsTotal: 3, citedRuns: 0 } };
  const k = mergeSummary(existing, failed);
  assert.equal(k.engines.gemini.runs, 9);
  assert.deepEqual(k.overall.runs, 18);
  assert.deepEqual(k.partialMerge.rerunEngines, []);

  // אין סיכום קיים / חודש אחר / הריצה החדשה מכסה את כל המנועים הקיימים → הסיכום החדש כמו שהוא
  assert.equal(mergeSummary(null, fresh), fresh);
  assert.equal(mergeSummary({ ...existing, month: "2026-10" }, fresh), fresh);
  assert.equal(mergeSummary({ month: "2026-11", engines: { openai: existing.engines.openai } }, fresh), fresh);

  // סיכום קיים שיש בו רק מנוע שלא נמדד: הרשימות נלקחות מהריצה החדשה
  const onlyFailed = { month: "2026-11", engines: { xai: eng("Grok (xAI)", 0, 0, 0, {}) }, competitors: [{ id: "old" }], totalCost: 0 };
  const f2 = mergeSummary(onlyFailed, { ...fresh, competitors: [{ id: "new" }] });
  assert.equal(f2.competitors[0].id, "new");
  assert.equal(f2.partialMerge.listsFrom, "fresh");
});
