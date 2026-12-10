// בדיקות ל-geo-lib.mjs — בלי רשת ובלי מפתחות. הרצה: node --test agent/geo/geo-lib.test.mjs
// הנתונים כאן הם מהדוחות האמיתיים של 2026-12 (Issues #123, #125).
import test from "node:test";
import assert from "node:assert/strict";
import { mergeSummary, engineState, isQuotaError, failureReason, comparableTrend, buildFacts, eligibleFacts, evidenceText, findDate, findCount, findUnpublishedDate, findUnpublishedSchedule, publishedScheduleLines, existingLlmsLine, phraseInLlms, existingBlogUrl, usableLlms, parseRecs, validateRecs, renderRecs, generateRecs, heuristicRecs, brandAnswers, buildAccuracyPrompt, parseClaims, validateClaims, checkAccuracy, renderAccuracy, mergeAccuracy, quoteIn, hasPriceAmount, findSchedule } from "./geo-lib.mjs";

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

// ---------- בדיקת דיוק ("דיוק: מה ה-AI אומר עלינו") ----------
const ACC_LLMS = `# AI Lab\n${"שורת מילוי כללית על בית הספר. ".repeat(10)}\n## פרטים מעשיים\n- **גילאים:** ילדים ונוער 9–17.\n- **מספר מפגשים:** 8 מפגשים בכל קורס לילדים ונוער.\n- **גודל קבוצה:** עד 5 תלמידים בכיתה, בקבוצות גיל נפרדות.\n- **פורמט:** מפגשים חיים בזום, בעברית.\n- **מחיר:** בינה מלאכותית ויזמות — 990 ₪. תכנות באמצעות AI — 1,290 ₪.\n- **המחזור הקרוב:** המחזור הבא ייפתח בקרוב; פרטים בוואטסאפ 054-650-0794.`;
const ACC_PRO_LLMS = `# AI Lab Pro\n> סוכני AI, אוטומציות, מערכות פנימיות ואפליקציות לעסקים בישראל.\n${"שורת מילוי כללית על הסטודיו. ".repeat(10)}\n- טלפון/וואטסאפ: 054-6500795 · מייל: meir@ai-lab.co.il\n## מוצרים\nאין מחירון באתר. המחיר נקבע אחרי שיחה קצרה או מיפוי, נכתב במסמך ולא זז.\n- אוטומציה ב-14 יום (תהליך אחד).\n- תשלום באבני דרך 40/40/20.`;
const ans = (questionId, run, text, mentioned = true) => ({ questionId, question: questions.find(q => q.id === questionId)?.text || questionId, run, text, analysis: { mentioned } });
const G_PRICE = "**AI Lab** מציע קורס של 8 מפגשים בזום לגילאי 9–17, במחיר 1,490 ₪ לקורס.";
const C_OK = "AI Lab – קורס לגילאי 9-17, 8 מפגשים חיים בזום, בעלות 990₪, עד 5 תלמידים בכיתה. יש גם מורה פרטי ב-250 ₪ לשיעור.";
const engineData = {
  openai: { answers: [{ questionId: "q03", run: 1, error: "HTTP 429" }] },
  gemini: { answers: [ans("q03", 1, G_PRICE), ans("q02", 1, "MindPlay מציעה חוגים. לא הוזכר אף אחד אחר.", false)] },
  anthropic: { answers: [ans("q02", 1, C_OK), ans("q02", 2, C_OK)] },
};
const accAnswers = brandAnswers(engineData, ["gemini", "anthropic"]);
const vctx = (over = {}) => ({ profile: "kids", answers: accAnswers, llmsText: ACC_LLMS, ...over });
const claim = (over = {}) => ({ engine: "anthropic", questionId: "q02", factType: "price", quote: "בעלות 990₪, עד 5 תלמידים בכיתה", claimed: "990 ₪", truth: "בינה מלאכותית ויזמות — 990 ₪", verdict: "נכון", ...over });
const WRONG_PRICE = claim({ engine: "gemini", questionId: "q03", quote: "במחיר 1,490 ₪ לקורס", claimed: "1,490 ₪", verdict: "שגוי" });
const accArgs = (over = {}) => ({ profile: "kids", site: "https://ai-lab.co.il", brand: "AI Lab", audience: "הורים", answers: accAnswers, llmsText: ACC_LLMS, ...over });
const rOpts = { profile: "kids", brand: "AI Lab", site: "https://ai-lab.co.il", questions, engineShort: e => ({ gemini: "Gemini", anthropic: "Claude" })[e] || e };
const wrapClaims = claims => "```json\n" + JSON.stringify({ claims }) + "\n```";

test("דיוק: נבדקות רק תשובות שהזכירו אותנו, ורק ממנועים שנמדדו", () => {
  assert.deepEqual(accAnswers.map(a => `${a.engine}/${a.questionId}#${a.run}`), ["gemini/q03#1", "anthropic/q02#1", "anthropic/q02#2"]);
  assert.equal(brandAnswers(engineData, ["openai"]).length, 0);
  const { system, user, included } = buildAccuracyPrompt(accArgs());
  assert.equal(included.length, 3);
  assert.match(user, /engine: gemini \| questionId: q03/); assert.doesNotMatch(user, /openai/); assert.doesNotMatch(user, /MindPlay מציעה/);
  assert.ok(user.includes(ACC_LLMS)); assert.match(system, /cohort_date/); assert.doesNotMatch(system, /990|9–17|עד 5|054/); // האמת לא כתובה בפרומפט הקבוע, רק ב-llms.txt המצורף
  assert.equal(quoteIn("**בעלות 990₪**,  עד 5 תלמידים", C_OK), true);  // Markdown ורווחים לא משנים
  assert.equal(quoteIn("לגילאי 9–17", C_OK), true);                    // סוג המקף לא משנה
  assert.equal(quoteIn("בעלות 890₪", C_OK), false);
  assert.equal(hasPriceAmount(ACC_LLMS), true); assert.equal(hasPriceAmount(ACC_PRO_LLMS), false); assert.equal(hasPriceAmount("כ-20$ לחודש"), true);
});

test("דיוק: טענה נכונה עוברת, ומחיר שגוי מסומן שגוי עם ציטוט מהתשובה ומ-llms.txt", () => {
  const v = validateClaims([claim(), WRONG_PRICE, claim({ factType: "age", quote: "קורס לגילאי 9-17", claimed: "גילאי 9-17", truth: "ילדים ונוער 9–17" })], vctx());
  assert.deepEqual(v.dropped, []);
  assert.deepEqual(v.claims.map(c => c.verdict), ["נכון", "שגוי", "נכון"]);
  const out = renderAccuracy({ status: "ok", answersChecked: 3, answersTotal: 3, engines: ["gemini", "anthropic"], counts: { correct: 2, wrong: 1, unverifiable: 0 }, claims: v.claims }, rOpts);
  assert.match(out.split("\n")[0], /נבדקו 3 תשובות .*\(Gemini, Claude\).*\*\*2 נכון · 1 שגוי · 0 לא ניתן לאימות\*\*/);
  assert.match(out, /\*\*Gemini\*\*, שאלה 3 \("כמה עולה קורס AI לילדים"\) · מחיר/);
  assert.match(out, /נאמר: "במחיר 1,490 ₪ לקורס"/); assert.match(out, /הנכון \(llms\.txt\): "בינה מלאכותית ויזמות — 990 ₪"/);
  assert.doesNotMatch(out, /בעלות 990₪/); // טענות נכונות לא מודפסות, רק נספרות
  // אותה טענה שגויה גם בחודש הקודם → מסומנת כחוזרת
  const prev = { month: "2026-12", accuracy: { status: "ok", claims: [{ ...WRONG_PRICE, engine: "anthropic", questionId: "q01" }] } };
  assert.match(renderAccuracy({ status: "ok", answersChecked: 3, answersTotal: 3, engines: ["gemini"], counts: { correct: 0, wrong: 1, unverifiable: 0 }, claims: [v.claims[1]] }, { ...rOpts, prev }), /חוזר גם מ-2026-12/);
  // אין טענות שגויות → שורה אחת
  assert.match(renderAccuracy({ status: "ok", answersChecked: 3, answersTotal: 3, engines: ["anthropic"], counts: { correct: 1, wrong: 0, unverifiable: 0 }, claims: [v.claims[0]] }, rOpts), /\nלא נמצאה אף טענה שגויה\.$/);
});

test("דיוק: ציטוט מומצא נמחק (מהתשובה או מ-llms.txt), ומנוע שלא נמדד נמחק", () => {
  const v = validateClaims([
    claim({ quote: "AI Lab גובה 2,400 ₪ לקורס", claimed: "2,400 ₪", verdict: "שגוי" }),              // המשפט לא קיים בתשובה
    claim({ engine: "gemini", questionId: "q03", quote: "בעלות 990₪, עד 5 תלמידים בכיתה" }),          // קיים, אבל בתשובה של מנוע אחר
    claim({ questionId: "q03" }),                                                                     // קיים, אבל בשאלה אחרת
    claim({ truth: "המחיר הוא 890 ₪ בלבד" }),                                                         // "אמת" שלא כתובה ב-llms.txt
    claim({ engine: "openai", questionId: "q03" }),                                                   // ChatGPT לא נמדד
    claim({ factType: "founder" }), claim({ verdict: "כנראה נכון" }),
    claim({ factType: "group_size", claimed: "עד 5 תלמידים", truth: "עד 5 תלמידים בכיתה", verdict: "שגוי" }), // "שגוי" שסותר את עצמו
    claim({ factType: "contact", quote: "בעלות 990₪, עד 5 תלמידים בכיתה", claimed: "054-6500794", truth: "054-650-0794", verdict: "שגוי" }),
  ], vctx());
  assert.equal(v.claims.length, 0); assert.equal(v.dropped.length, 9);
  assert.match(v.dropped[0].reason, /quote לא מופיע/); assert.match(v.dropped[3].reason, /truth .* לא מופיע כלשונו ב-llms\.txt/); assert.match(v.dropped[4].reason, /openai.*לא נמדד/);
});

test("דיוק: עובדה ש-llms.txt לא קובע היא 'לא ניתן לאימות', אף פעם לא 'שגוי'", () => {
  const priv = { quote: "יש גם מורה פרטי ב-250 ₪ לשיעור", claimed: "250 ₪ לשיעור פרטי", truth: "" };
  const v = validateClaims([claim({ ...priv, verdict: "שגוי" }), claim({ ...priv, questionId: "q02", factType: "sessions", claimed: "שיעור פרטי", verdict: "נכון" }), claim({ ...priv, verdict: "נכון", truth: "בינה מלאכותית ויזמות — 990 ₪", claimed: "250 ₪" })], vctx());
  assert.deepEqual(v.claims.map(c => c.verdict), ["לא ניתן לאימות", "לא ניתן לאימות", "לא ניתן לאימות"]); // השלישי: מחיר "נכון" שהמספר שלו לא כתוב ב-llms.txt
  assert.equal(v.downgraded, 3);
});

test("דיוק ב-Pro: llms.txt בלי מחירון → מחיר שהמנוע המציא הוא 'שגוי'", () => {
  const proAnswers = brandAnswers({ gemini: { answers: [{ ...ans("q10", 1, "AI Lab Pro של מאיר לביא בונה סוכני AI לעסקים, והקמת סוכן וואטסאפ עולה שם 2,900 ₪. המחיר נקבע אחרי שיחה."), question: "מה זה AI Lab Pro?" }] } }, ["gemini"]);
  const pctx = { profile: "pro", answers: proAnswers, llmsText: ACC_PRO_LLMS };
  const p = over => ({ engine: "gemini", questionId: "q10", factType: "price", quote: "הקמת סוכן וואטסאפ עולה שם 2,900 ₪", claimed: "2,900 ₪", truth: "אין מחירון באתר.", verdict: "שגוי", ...over });
  const v = validateClaims([p(), p({ truth: "", verdict: "לא ניתן לאימות", claimed: "2,900 ₪ לסוכן" }), p({ quote: "המחיר נקבע אחרי שיחה", claimed: "המחיר נקבע אחרי שיחה", truth: "המחיר נקבע אחרי שיחה קצרה או מיפוי", verdict: "נכון" }),
    p({ factType: "services", quote: "בונה סוכני AI לעסקים", claimed: "סוכני AI לעסקים", truth: "סוכני AI, אוטומציות, מערכות פנימיות", verdict: "נכון" })], pctx);
  assert.deepEqual(v.claims.map(c => c.verdict), ["שגוי", "שגוי", "נכון", "נכון"]);
  assert.equal(v.claims[1].noPriceInLlms, true);
  const out = renderAccuracy({ status: "ok", answersChecked: 1, answersTotal: 1, engines: ["gemini"], counts: { correct: 2, wrong: 2, unverifiable: 0 }, claims: v.claims }, { ...rOpts, profile: "pro", brand: "AI Lab Pro", site: "https://pro.ai-lab.co.il", questions: [{ id: "q10", text: "מה זה AI Lab Pro?" }] });
  assert.match(out, /נאמר: "הקמת סוכן וואטסאפ עולה שם 2,900 ₪"\n  - הנכון \(llms\.txt\): "אין מחירון באתר\."/);
  assert.match(out, /לא מפורסם שום מחיר/);
  // באתר הילדים יש מחירים ב-llms.txt, ולכן מחיר שלא כתוב שם הוא "לא ניתן לאימות" ולא "שגוי"
  assert.equal(validateClaims([claim({ quote: "יש גם מורה פרטי ב-250 ₪ לשיעור", claimed: "250 ₪", truth: "", verdict: "שגוי" })], vctx()).claims[0].verdict, "לא ניתן לאימות");
});

test("דיוק: llms.txt לא התקבל → 'לא נבדק' עם הסיבה, בלי לקרוא למודל", async () => {
  let called = 0; const callModel = async () => { called++; return wrapClaims([claim()]); };
  for (const llmsText of ["", "<!DOCTYPE html><html>404</html>".padEnd(400, " ")]) {
    const acc = await checkAccuracy(accArgs({ llmsText, llmsReason: "האתר החזיר HTTP 503", callModel }));
    assert.equal(acc.status, "not_checked"); assert.deepEqual(acc.claims, []);
    assert.equal(renderAccuracy(acc, rOpts), "לא נבדק: לא הצלחתי לקרוא את https://ai-lab.co.il/llms.txt (האתר החזיר HTTP 503).");
  }
  assert.equal(called, 0);
  assert.equal((await checkAccuracy(accArgs({ answers: [], callModel }))).status, "no_mentions");
  assert.match(renderAccuracy(await checkAccuracy(accArgs({ callModel: null })), rOpts), /^לא נבדק: אין מפתח/);
});

test("checkAccuracy: פלט תקין → תוצאות; פסול → ניסיון שני; פסול פעמיים → לא מודפסות טענות", async () => {
  const good = [claim(), WRONG_PRICE];
  const bad = [claim({ quote: "משפט שלא נאמר מעולם על AI Lab" }), claim({ engine: "openai" }), WRONG_PRICE];
  const ok = await checkAccuracy(accArgs({ callModel: async () => wrapClaims([...good, claim({ quote: "ציטוט מומצא אחד בלבד" , claimed: "1,000 ₪" })]) }));
  assert.equal(ok.status, "ok"); assert.deepEqual(ok.counts, { correct: 1, wrong: 1, unverifiable: 0 }); assert.equal(ok.dropped, 1); assert.equal(ok.answersChecked, 3);
  assert.deepEqual(ok.engines, ["gemini", "anthropic"]);
  const calls = [];
  const second = await checkAccuracy(accArgs({ callModel: async ({ user }) => { calls.push(user); return calls.length === 1 ? wrapClaims(bad) : wrapClaims(good); } }));
  assert.equal(calls.length, 2); assert.match(calls[1], /נפסל בבדיקה אוטומטית/); assert.match(calls[1], /quote לא מופיע/);
  assert.equal(second.status, "ok"); assert.equal(second.claims.length, 2);
  for (const reply of [wrapClaims(bad), "סליחה, אין לי JSON", '{"claims":[{"engine":"gemini"']) {
    const failed = await checkAccuracy(accArgs({ callModel: async () => reply }));
    assert.equal(failed.status, "failed"); assert.deepEqual(failed.claims, []);
    const out = renderAccuracy(failed, rOpts);
    assert.match(out, /^הבדיקה לא הושלמה החודש/); assert.doesNotMatch(out, /1,490|נאמר/);
  }
  const apiDown = await checkAccuracy(accArgs({ callModel: async () => { throw new Error("HTTP 529: overloaded"); } }));
  assert.equal(apiDown.status, "failed"); assert.match(apiDown.reason, /תקלה בצד הספק/);
  assert.deepEqual((await checkAccuracy(accArgs({ callModel: async () => '{"claims":[]}' }))).counts, { correct: 0, wrong: 0, unverifiable: 0 });
  assert.equal(parseClaims('{"recommendations":[]}'), null);
});

test("דיוק בריצה חלקית: הטענות של מנוע שלא רץ עכשיו נשמרות ב-summary.json", () => {
  const acc = (engines, claims) => ({ status: "ok", engines, claims, counts: { correct: 0, wrong: claims.length, unverifiable: 0 }, checkedAt: "t" });
  const existing = acc(["gemini", "anthropic"], [WRONG_PRICE, claim({ verdict: "שגוי", claimed: "1,100 ₪" })]);
  const fresh = acc(["gemini"], [claim({ engine: "gemini", questionId: "q03" })]);
  const m = mergeAccuracy(existing, fresh, ["gemini"]);
  assert.deepEqual(m.claims.map(c => `${c.engine}:${c.claimed}`), ["anthropic:1,100 ₪", "gemini:990 ₪"]);
  assert.deepEqual(m.counts, { correct: 1, wrong: 1, unverifiable: 0 });
  assert.equal(mergeAccuracy(existing, { status: "failed", claims: [] }, ["gemini"]), existing); // בדיקה שנכשלה לא מוחקת תוצאה קיימת
  assert.equal(mergeAccuracy(null, fresh, []), fresh);
  const eng = runs => ({ label: "x", runs, mentionedRuns: 0, byQuestion: {} });
  const ms = mergeSummary({ month: "2026-12", engines: { gemini: eng(3), anthropic: eng(3) }, accuracy: existing }, { month: "2026-12", engines: { gemini: eng(3) }, accuracy: fresh });
  assert.deepEqual(ms.accuracy.engines.sort(), ["anthropic", "gemini"]);
});

test("09.12: יום בשבוע או שעה של מחזור נפסלים; בפרופיל Pro גם מחיר ו'החל מ'", () => {
  assert.equal(findSchedule("המפגשים בימי שלישי"), "בימי שלישי"); assert.equal(findSchedule("ביום ראשון ב-17:00"), "ביום ראשון"); assert.equal(findSchedule("מתחילים ב-17:30"), "17:30");
  for (const okText of ["ביום הראשון של הקורס", "14 יום עבודה", "גילאי 9–17, 8 מפגשים", "דוח בוקר למנהל", "יחס 1:5"]) assert.equal(findSchedule(okText), null, okText);
  assert.deepEqual(validateRecs(good(), ctx()), []);
  const day = good(); day[1].proposedLine += " המפגשים בימי שלישי.";
  assert.match(validateRecs(day, ctx()).join("\n"), /יום בשבוע או שעה/);
  const price = good(); price[0].action = "להוסיף למאמר שורה: אוטומציה לעסק החל מ-2,900 ₪.";
  assert.deepEqual(validateRecs(price, ctx()), []); // בפרופיל הילדים מחיר מותר
  assert.match(validateRecs(price, ctx({ isPro: true })).join("\n"), /אין מחירים/);
  const from = good(); from[2].action = "להוסיף בעמוד הבית: החל מסכום נמוך.";
  assert.match(validateRecs(from, ctx({ isPro: true })).join("\n"), /החל מ/);
});

test("10.12: מועד שמפורסם ב-llms.txt מותר בהמלצה לילדים; מועד שלא מפורסם נפסל; ב-Pro הכול כמו קודם", () => {
  const SCHED_LLMS = KIDS_LLMS + `\n## פרטים מעשיים\n- **שעות:** אחר הצהריים והערב (16:00–19:30).\n- **המחזור הקרוב — מתחיל בשבוע של 4.1.2027, בזום, 8 מפגשים:**\n  - בינה מלאכותית ויזמות (990 ₪), ההורה בוחר יום:\n    - יום שני: גילאי 9–11 ב-16:00; גילאי 12–17 ב-17:00. 4.1.2027–22.2.2027.\n    - יום שלישי: גילאי 9–11 ב-17:00; גילאי 12–17 ב-18:00. 5.1.2027–23.2.2027.\n  - תכנות באמצעות AI (1,290 ₪, גילאי 11–14): יום רביעי 17:00. 6.1.2027–24.2.2027.\n- **מתי מתחיל המחזור הבא?** → בשבוע של 4.1.2027: יזמות בימי שני או שלישי, ותכנות ביום רביעי.\n- יצירת סרטונים ב-AI: המחזור הבא נפתח בקרוב.\n\nעודכן לאחרונה: 2026-12-10`;
  const c = over => ctx({ llmsText: SCHED_LLMS, ...over });
  const withAction = action => good().map((r, n) => n === 0 ? { ...r, action } : r);
  // (א) חזרה על מה שמפורסם, גם בכתיב אחר
  for (const okText of ["לכתוב במאמר שהמחזור מתחיל ב-4.1.2027, בימי שני ב-16:00 או בימי שלישי ב-17:00.", "להוסיף שהמחזור נפתח ב-04.01.2027 (2027-01-04), וקורס התכנות ביום רביעי ב-17:00, החל מ-6.1.", "להזכיר את מחזור ינואר 2027, שמתחיל ב-4 בינואר ונמשך עד 22.2.2027."])
    assert.deepEqual(validateRecs(withAction(okText), c()), [], okText);
  // (ב) מועד שלא מפורסם
  for (const [badText, re] of [["המחזור נפתח ב-11.1.2027.", /תאריך \("11\.1\.2027"\) שאינו מפורסם/], ["המחזור נפתח ב-14.1.2027.", /תאריך/], ["המחזור נפתח ב-4.1.2028.", /תאריך/], ["מחזור פברואר 2028 ייפתח.", /תאריך/], ["נפתח ב-3 בינואר.", /תאריך/], ["קורס הסרטונים בימי חמישי.", /יום בשבוע או שעה \("בימי חמישי"\)/], ["המפגש בימי שני ב-20:00.", /"20:00"/], ["המחזור עודכן ב-10.12.2026.", /תאריך/]])
    assert.match(validateRecs(withAction(badText), c()).join("\n"), re, badText);
  assert.equal(findUnpublishedDate("נפתח ב-4.1 ואחר כך ב-12.1", SCHED_LLMS), "12.1");
  assert.equal(findUnpublishedSchedule("ביום שני ב-16:00 וביום ראשון", SCHED_LLMS), "וביום ראשון");
  assert.equal(findSchedule("ביום הראשון, ליום עבודה שני"), null);
  // llms.txt בלי מועדים ("בקרוב"), או שלא התקבל → כל מועד נפסל, כמו לפני 10.12
  assert.match(validateRecs(withAction("המחזור מתחיל ב-4.1.2027, בימי שני."), ctx()).join("\n"), /תאריך[\s\S]*יום בשבוע או שעה/);
  assert.match(validateRecs(withAction("המחזור מתחיל ב-4.1.2027."), c({ llmsOk: false })).join("\n"), /תאריך/);
  // Pro: גם מועד שכתוב ב-llms.txt נפסל, והמחירים נפסלים כמו קודם
  assert.match(validateRecs(withAction("המחזור מתחיל ב-4.1.2027, בימי שני."), c({ isPro: true })).join("\n"), /אסור להציע תאריכים[\s\S]*אסור להציע ימים/);
  assert.match(validateRecs(withAction("אוטומציה לעסק החל מ-2,900 ₪."), c({ isPro: true })).join("\n"), /אין מחירים/);
  // השורות שסוכן הנראות מצרף לנתונים: רק שורות עם מועד, בלי "עודכן לאחרונה" ובלי רשימת המאמרים
  const lines = publishedScheduleLines(SCHED_LLMS);
  assert.equal(lines.length, 7); assert.ok(lines.some(l => l.includes("יום רביעי 17:00"))); assert.ok(lines.some(l => l.startsWith("- בינה מלאכותית ויזמות (990 ₪)"))); assert.ok(lines.every(l => !/עודכן לאחרונה|בקרוב|blog/.test(l)));
  assert.deepEqual(publishedScheduleLines(KIDS_LLMS), []);
});
