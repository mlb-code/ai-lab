// מעקב GEO חודשי של AI Lab — האם מנועי ה-AI (ChatGPT, Gemini, Perplexity, Claude, Grok) ממליצים על AI Lab
// כשהורים שואלים בעברית, ומי המתחרים שמופיעים במקומנו.
//
// רץ ב-GitHub Actions פעם בחודש (ראו .github/workflows/geo-monitor.yml) או ידנית: node agent/geo/geo-monitor.mjs
// בלי תלויות חיצוניות (Node 20+). כל מנוע נשאל דרך ה-API הרשמי שלו עם חיפוש ברשת מופעל.
//
// קלט:   agent/geo/questions.json (12 שאלות), agent/geo/competitors.json (מתחרים ידועים)
// פלט:   agent/geo/results/<YYYY-MM>/<engine>.json  — תשובות גולמיות (טקסט, ציטוטים, שימוש, עלות)
//        agent/geo/results/<YYYY-MM>/summary.json    — ציונים לחישוב מגמה בחודש הבא + תוצאות בדיקת הדיוק (accuracy)
//        agent/geo/reports/דוח-GEO-<YYYY-MM>.md       — הדוח בעברית (נפתח כ-Issue = מייל למאיר)
//        agent/geo/latest.json                        — מצביע לדוח האחרון (ל-workflow ולסשן התפעול)
//
// משתני סביבה:
//   מפתחות:  ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, PERPLEXITY_API_KEY, XAI_API_KEY (מה שחסר — המנוע מדולג ומסומן "חסר מפתח")
//   GEO_RUNS=3          כמה ריצות לכל שאלה בכל מנוע
//   GEO_MONTH=YYYY-MM   חודש הדוח (ברירת מחדל: החודש הנוכחי בשעון ישראל)
//   GEO_BUDGET_USD=5    תקרת עלות משוערת לריצה — מעבר לה הריצה נעצרת והדוח מציין זאת
//   GEO_ONLY=gemini,anthropic   להריץ רק מנועים מסוימים (לבדיקות)
//   GEO_DISABLE_OPENAI=0   להחזיר את ChatGPT (OpenAI) לריצה. ברירת המחדל: כבוי (ראו DISABLED למטה)
//   GEO_LIMIT=2         להריץ רק N שאלות ראשונות (לבדיקות)
//   GEO_JUDGE=0         לכבות את שופט ה-LLM הזול (Haiku) שמחלץ שמות עסקים שלא ברשימה
//   GEO_COPY_DIR=/path  להעתיק את הדוח גם לתיקייה נוספת (למשל ailab-center-platform)
//   GEO_REPLAY=1        בדיקה בלי שום קריאת API בתשלום: בונה את הדוח מחדש מהתשובות השמורות ב-results/<חודש>/, מדפיס אותו ולא כותב שום קובץ
//   GEO_ACCURACY_FIXTURE=/path.json   רק יחד עם GEO_REPLAY=1: תשובת מודל לדוגמה לסעיף "דיוק" ({"responses":["…JSON…"],"llms":"טקסט llms.txt, לא חובה"}), כדי לראות את הסעיף בלי קריאת API
//   GEMINI_GEO_MODEL / OPENAI_GEO_MODEL / XAI_GEO_MODEL / ANTHROPIC_GEO_MODEL — להחליף מודל בלי לגעת בקוד

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkAccuracy, renderAccuracy, brandAnswers, mergeSummary, engineState, isQuotaError, failureReason, comparableTrend, buildFacts, eligibleFacts, evidenceText, usableLlms, generateRecs, heuristicRecs as heuristicRecsLib } from "./geo-lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");
const PROFILE = process.env.GEO_PROFILE === "pro" ? "pro" : "kids"; // kids = הורים/ילדים (ברירת מחדל) · pro = AI Lab Pro לעסקים (נוסף 04.10.2026)
const IS_PRO = PROFILE === "pro";
const SFX = IS_PRO ? "-pro" : "";
const AUD = IS_PRO ? "בעלי עסקים" : "הורים";
const SITE = IS_PRO ? "https://pro.ai-lab.co.il" : "https://ai-lab.co.il";
const OUR_DOMAINS = ["ai-lab.co.il"]; // כולל סאב-דומיינים (my., starter., pro.)

const RUNS = Math.max(1, Number(process.env.GEO_RUNS || 3));
const BUDGET = Number(process.env.GEO_BUDGET_USD || 5);
const ONLY = (process.env.GEO_ONLY || "").split(",").map(s => s.trim()).filter(Boolean);
const LIMIT = Number(process.env.GEO_LIMIT || 0);
const JUDGE_ON = process.env.GEO_JUDGE !== "0";
const REPLAY = process.env.GEO_REPLAY === "1"; // בלי קריאות API ובלי כתיבת קבצים — רק בניית הדוח מהתשובות השמורות
const writeFile = (p, data) => { if (!REPLAY) fs.writeFileSync(p, data); };

// חודש הדוח בשעון ישראל
function ilMonth() {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jerusalem" }));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
const MONTH = process.env.GEO_MONTH || ilMonth();
const TODAY_IL = new Date().toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", year: "numeric" });

const questionsAll = JSON.parse(fs.readFileSync(path.join(HERE, `questions${SFX}.json`), "utf8"));
const questions = LIMIT ? questionsAll.slice(0, LIMIT) : questionsAll;
const COMPETITORS = JSON.parse(fs.readFileSync(path.join(HERE, `competitors${SFX}.json`), "utf8")).competitors;

const RESULTS_DIR = path.join(HERE, "results" + SFX, MONTH);
const REPORTS_DIR = path.join(HERE, "reports");
if (!REPLAY) { fs.mkdirSync(RESULTS_DIR, { recursive: true }); fs.mkdirSync(REPORTS_DIR, { recursive: true }); }

const log = (...a) => console.error(`[geo ${new Date().toISOString().slice(11, 19)}]`, ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- HTTP עם timeout וניסיון חוזר ----------
async function postJson(url, headers, body, { timeoutMs = 150000, retries = 2 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: ctl.signal });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* לא JSON */ }
      if (res.ok) return json ?? {};
      const quota = isQuotaError(text); // נגמר הקרדיט — ניסיון חוזר לא יעזור
      const retryable = (res.status === 429 && !quota) || res.status >= 500;
      lastErr = new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
      lastErr.status = res.status; lastErr.quota = quota;
      if (!retryable || attempt === retries) throw lastErr;
      await sleep(5000 * (attempt + 1));
    } catch (e) {
      lastErr = e;
      if (e.quota || (e.status && !(e.status === 429 || e.status >= 500))) throw e; // שגיאת לקוח או קרדיט שנגמר — לא לנסות שוב
      if (attempt === retries) throw e;
      await sleep(5000 * (attempt + 1));
    } finally { clearTimeout(t); }
  }
  throw lastErr;
}

const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
const isOurDomain = h => OUR_DOMAINS.some(d => h === d || h.endsWith("." + d));

// Gemini מחזיר כתובות redirect (vertexaisearch) — עבור הדומיין שלנו פותרים אותן כדי לדעת איזה עמוד צוטט
const redirectCache = new Map();
async function resolveRedirect(u) {
  if (redirectCache.has(u)) return redirectCache.get(u);
  let out = u;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10000);
    const r = await fetch(u, { method: "HEAD", redirect: "manual", signal: ctl.signal });
    clearTimeout(t);
    const loc = r.headers.get("location");
    if (loc) out = loc;
  } catch { /* נשאר כמו שהוא */ }
  redirectCache.set(u, out);
  return out;
}

// ---------- מנועים ----------
// כל מנוע: ask(question) → { text, citations:[{url,title,domain}], results:[{url,title,domain}], searched, usage, costUsd, raw }
// citations = מה שהמנוע ציטט בפועל בתשובה; results = מה שהחיפוש הביא לו (גם אם לא ציטט)
const ENGINES = {
  openai: {
    label: "ChatGPT (OpenAI)",
    envKey: "OPENAI_API_KEY",
    model: process.env.OPENAI_GEO_MODEL || "gpt-4.1-mini",
    price: { in: 0.40, out: 1.60, perSearch: 0.01 }, // $/M טוקנים; $10 ל-1,000 חיפושים
    async ask(q) {
      // Responses API עם כלי web_search (developers.openai.com/api/docs/guides/tools-web-search)
      const j = await postJson("https://api.openai.com/v1/responses", { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, {
        model: this.model,
        input: q,
        tools: [{ type: "web_search", search_context_size: "low", user_location: { type: "approximate", country: "IL", city: "Tel Aviv", timezone: "Asia/Jerusalem" } }],
        include: ["web_search_call.action.sources"],
      });
      const out = j.output || [];
      const msgs = out.filter(o => o.type === "message");
      const parts = msgs.flatMap(m => (m.content || []).filter(c => c.type === "output_text"));
      const text = parts.map(p => p.text).join("\n");
      const citations = parts.flatMap(p => (p.annotations || []).filter(a => a.type === "url_citation").map(a => ({ url: a.url, title: a.title })));
      const calls = out.filter(o => o.type === "web_search_call");
      const results = calls.flatMap(c => (c.action?.sources || []).map(s => ({ url: s.url, title: s.title || "" })));
      const usage = { input: j.usage?.input_tokens || 0, output: j.usage?.output_tokens || 0, searches: calls.length };
      return { text, citations, results, searched: calls.length > 0, usage, raw: { id: j.id, status: j.status } };
    },
  },
  gemini: {
    label: "Gemini (Google)",
    envKey: "GEMINI_API_KEY",
    // 02.10.2026: gemini-2.5-flash כבר לא זמין למשתמשים חדשים (404 "no longer available to new users") — גוגל מפנה ל-gemini-3.8-flash.
    // גם הכי קרוב למה שהורה מקבל באפליקציית Gemini. חיפוש גוגל: 5,000 בקשות חינם בחודש לדגמי 3.x.
    model: process.env.GEMINI_GEO_MODEL || "gemini-3.8-flash",
    price: { in: 0.75, out: 3.75, perSearch: 0 },
    async ask(q) {
      // Grounding with Google Search (ai.google.dev/gemini-api/docs/google-search) דרך generateContent
      const j = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`, { "x-goog-api-key": process.env.GEMINI_API_KEY }, {
        contents: [{ parts: [{ text: q }] }],
        tools: [{ google_search: {} }],
        generationConfig: { thinkingConfig: { thinkingLevel: "low" }, maxOutputTokens: 2500 },
      });
      const c = j.candidates?.[0] || {};
      const text = (c.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join("\n");
      const gm = c.groundingMetadata || {};
      // ב-Gemini ה-uri הוא redirect של גוגל וה-title הוא הדומיין האמיתי
      const chunks = (gm.groundingChunks || []).map(ch => ch.web).filter(Boolean);
      const results = [];
      for (const w of chunks) {
        let url = w.uri || "";
        const domain = (w.title || "").replace(/^www\./, "").toLowerCase();
        if (isOurDomain(domain) && /vertexaisearch|google/.test(url)) url = await resolveRedirect(url);
        results.push({ url, title: w.title || "", domain: domain.includes(".") ? domain : hostOf(url) });
      }
      // מה שנתמך בציטוט בפועל (groundingSupports מצביעים על אינדקסי chunks)
      const usedIdx = new Set((gm.groundingSupports || []).flatMap(s => s.groundingChunkIndices || []));
      const citations = results.filter((_, i) => usedIdx.has(i));
      const u = j.usageMetadata || {};
      const usage = { input: u.promptTokenCount || 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), searches: (gm.webSearchQueries || []).length ? 1 : 0 };
      return { text, citations: citations.length ? citations : results, results, searched: (gm.webSearchQueries || []).length > 0, usage, raw: { queries: gm.webSearchQueries || [], finishReason: c.finishReason } };
    },
  },
  perplexity: {
    label: "Perplexity",
    envKey: "PERPLEXITY_API_KEY",
    // Sonar Chat Completions הופסק ב-27.09.2026 — המקבילה הרשמית היא Agent API עם preset "fast" (כולל web_search אוטומטית)
    model: "agent/preset:fast",
    price: { in: 0.20, out: 1.20, perSearch: 0.0025 },
    async ask(q) {
      const j = await postJson("https://api.perplexity.ai/v1/agent", { Authorization: `Bearer ${process.env.PERPLEXITY_API_KEY}` }, {
        preset: "fast",
        input: q,
        tools: [{ type: "web_search", user_location: { country: "IL" } }],
      });
      const out = j.output || [];
      const parts = out.filter(o => o.type === "message").flatMap(m => (m.content || []).filter(c => c.type === "output_text"));
      const text = parts.map(p => p.text).join("\n");
      const citations = parts.flatMap(p => (p.annotations || []).filter(a => a.type === "url_citation").map(a => ({ url: a.url, title: a.title })));
      const results = out.filter(o => o.type === "search_results").flatMap(s => (s.results || []).map(r => ({ url: r.url, title: r.title || "" })));
      const usage = { input: j.usage?.input_tokens || 0, output: j.usage?.output_tokens || 0, searches: results.length ? 1 : 0, reportedCost: j.usage?.cost?.total_cost };
      return { text, citations: citations.length ? citations : results, results, searched: results.length > 0, usage, raw: { id: j.id, model: j.model, status: j.status } };
    },
  },
  anthropic: {
    label: "Claude (Anthropic)",
    envKey: "ANTHROPIC_API_KEY",
    model: process.env.ANTHROPIC_GEO_MODEL || "claude-sonnet-5",
    price: { in: 2.0, out: 10.0, perSearch: 0.01 },
    async ask(q) {
      // כלי web_search_20260209 (platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool).
      // allowed_callers: direct — בלי סינון דינמי, כדי לקבל ציטוטים מפורשים בבלוקי הטקסט (עם הסינון הציטוטים חוזרים ריקים).
      // user_location: קוד מדינה IL לא נתמך (400) — משתמשים בעיר ובאזור זמן.
      // max_uses 2: כל חיפוש מוסיף ~10K טוקנים לקלט (כ-$0.03) — עם 2 חיפושים הריצה החודשית נשארת סביב $3.
      const tool = { type: "web_search_20260209", name: "web_search", max_uses: 2, allowed_callers: ["direct"], user_location: { type: "approximate", city: "Tel Aviv", timezone: "Asia/Jerusalem" } };
      const messages = [{ role: "user", content: q }];
      let content = [], usage = { input: 0, output: 0, searches: 0 }, stop = null;
      for (let turn = 0; turn < 4; turn++) {
        const j = await postJson("https://api.anthropic.com/v1/messages", { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" }, {
          model: this.model, max_tokens: 2500, thinking: { type: "disabled" }, messages, tools: [tool],
        });
        if (j.error) throw new Error(JSON.stringify(j.error));
        content = content.concat(j.content || []);
        usage.input += j.usage?.input_tokens || 0; usage.output += j.usage?.output_tokens || 0; usage.searches += j.usage?.server_tool_use?.web_search_requests || 0;
        stop = j.stop_reason;
        if (stop !== "pause_turn") break;
        messages.push({ role: "assistant", content: j.content }); // המשך תור שהושהה — מחזירים את התוכן כפי שהוא
      }
      const textBlocks = content.filter(b => b.type === "text");
      const text = textBlocks.map(b => b.text).join("");
      const citations = textBlocks.flatMap(b => (b.citations || []).filter(c => c.type === "web_search_result_location").map(c => ({ url: c.url, title: c.title })));
      const results = content.filter(b => b.type === "web_search_tool_result" && Array.isArray(b.content)).flatMap(b => b.content.filter(r => r.type === "web_search_result").map(r => ({ url: r.url, title: r.title || "" })));
      return { text, citations, results, searched: usage.searches > 0, usage, raw: { stop_reason: stop } };
    },
  },
  xai: {
    label: "Grok (xAI)",
    envKey: "XAI_API_KEY",
    model: process.env.XAI_GEO_MODEL || "grok-4.7",
    price: { in: 2.0, out: 6.0, perSearch: 0.005 },
    async ask(q) {
      // Responses API של xAI עם כלי web_search (docs.x.ai/developers/tools/web-search)
      const j = await postJson("https://api.x.ai/v1/responses", { Authorization: `Bearer ${process.env.XAI_API_KEY}` }, {
        model: this.model,
        input: [{ role: "user", content: q }],
        tools: [{ type: "web_search" }],
      });
      const out = j.output || [];
      const parts = out.filter(o => o.type === "message").flatMap(m => (m.content || []).filter(c => c.type === "output_text"));
      const text = parts.map(p => p.text).join("\n");
      let citations = parts.flatMap(p => (p.annotations || []).filter(a => a.type === "url_citation").map(a => ({ url: a.url, title: a.title })));
      if (!citations.length && Array.isArray(j.citations)) citations = j.citations.map(u => ({ url: typeof u === "string" ? u : u.url, title: "" }));
      const calls = out.filter(o => /web_search/.test(o.type || ""));
      const usage = { input: j.usage?.input_tokens || 0, output: j.usage?.output_tokens || 0, searches: Math.max(calls.length, citations.length ? 1 : 0) };
      return { text, citations, results: citations, searched: usage.searches > 0, usage, raw: { id: j.id, status: j.status } };
    },
  },
};
const ENGINE_ORDER = ["openai", "gemini", "perplexity", "anthropic", "xai"];
// מנועים כבויים (09.12.2026, החלטת מאיר): ChatGPT כבוי בשני הפרופילים כי בחשבון OpenAI אין קרדיט, וכל דוח הציג "36 שגיאות".
// מנוע כבוי לא נקרא בכלל (אין קריאת API ואין שגיאות), לא נכנס לממוצעים, למגמה ולהמלצות, ולא מופיע כ"חסר מפתח" — רק שורת "כבוי" בדוח.
// להחזיר אותו: GEO_DISABLE_OPENAI=0 בסביבת הריצה (ב-workflow: שורה ב-env של geo-monitor.yml), או למחוק את השורה שלו כאן. הקוד והמפתח נשארים.
const DISABLED = {
  openai: process.env.GEO_DISABLE_OPENAI === "0" ? null : "כבוי (החלטת מאיר 09.12.2026, אין קרדיט בחשבון OpenAI)",
};
const isDisabled = e => Boolean(DISABLED[e]);
const disabledEngines = ENGINE_ORDER.filter(isDisabled);

function estimateCost(engine, usage) {
  if (typeof usage.reportedCost === "number") return usage.reportedCost;
  const p = ENGINES[engine].price;
  return (usage.input * p.in + usage.output * p.out) / 1e6 + (usage.searches || 0) * p.perSearch;
}

// ---------- ניתוח דטרמיניסטי ----------
const OUR_NAME_PATTERNS = [
  /(?<!Google |MIT |Meta |Microsoft |Stanford |Apple |Amazon |IBM |NVIDIA |Facebook |Open)\bAI[\s\-–]?Lab\b(?!s)/i,
  /איי[\s\-]?(?:איי[\s\-]?)?לאב/,
  /ai-lab\.co\.il/i,
];
function toMatcher(alias) {
  const m = alias.match(/^\/(.+)\/([a-z]*)$/);
  if (m) return new RegExp(m[1], m[2].includes("i") ? m[2] : m[2] + "i");
  return new RegExp(alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}
const COMP_MATCHERS = COMPETITORS.map(c => ({ ...c, matchers: c.aliases.map(toMatcher) }));
const GENERIC_HOSTS = ["google.com", "google.co.il", "facebook.com", "instagram.com", "youtube.com", "youtu.be", "tiktok.com", "linkedin.com", "wikipedia.org", "reddit.com", "quora.com", "x.com", "twitter.com", "vertexaisearch.cloud.google.com", "bing.com", "apple.com", "microsoft.com", "openai.com", "anthropic.com"];
const NEWS_HOSTS = ["ynet.co.il", "mako.co.il", "walla.co.il", "haaretz.co.il", "globes.co.il", "calcalist.co.il", "geektime.co.il", "themarker.com", "israelhayom.co.il", "maariv.co.il", "n12.co.il", "kan.org.il", "bizportal.co.il", "ice.co.il"];
const DIRECTORY_HOSTS = ["study.co.il", "hugim.co.il", "kidscity.co.il", "yad2.co.il", "zap.co.il", "easy.co.il", "d.co.il", "b144.co.il", "mitmatch.co.il", "allhugim.co.il", "hugim.org.il"];

function firstIndex(text, re) { const m = re.exec(text); return m ? m.index : -1; }

function competitorByDomain(host) {
  return COMP_MATCHERS.find(c => c.domains.some(d => host === d || host.endsWith("." + d)));
}
function competitorByName(name) {
  return COMP_MATCHERS.find(c => c.matchers.some(re => re.test(name)) || c.name === name);
}

function classifySource(url, domainHint) {
  const host = domainHint || hostOf(url);
  if (!host) return { host, kind: "אחר" };
  if (isOurDomain(host)) {
    let p = ""; try { p = new URL(url).pathname; } catch { /* redirect לא פתור */ }
    if (/vertexaisearch/.test(url)) return { host, kind: "האתר שלנו (עמוד לא ידוע)" };
    if (/^\/blog\//.test(p)) return { host, kind: "הבלוג שלנו", page: p };
    if (/llms\.txt/.test(p)) return { host, kind: "llms.txt שלנו", page: p };
    if (/faq/.test(p)) return { host, kind: "FAQ שלנו", page: p };
    if (host.startsWith("starter.")) return { host, kind: "האתר שלנו (Starter למבוגרים)", page: p };
    if (host.startsWith("my.")) return { host, kind: "האתר שלנו (פלטפורמה)", page: p };
    return { host, kind: p === "/" || p === "" ? "האתר שלנו (דף הבית)" : "האתר שלנו (עמוד אחר)", page: p };
  }
  if (competitorByDomain(host)) return { host, kind: "אתר מתחרה", competitor: competitorByDomain(host).id };
  if (host.endsWith("wikipedia.org")) return { host, kind: "ויקיפדיה" };
  if (NEWS_HOSTS.some(h => host === h || host.endsWith("." + h))) return { host, kind: "אתר חדשות" };
  if (DIRECTORY_HOSTS.some(h => host === h || host.endsWith("." + h))) return { host, kind: "אינדקס/מדריך חוגים" };
  if (GENERIC_HOSTS.some(h => host === h || host.endsWith("." + h))) return { host, kind: "רשת חברתית / כללי" };
  if (/\.(ac|gov|org)\.il$/.test(host)) return { host, kind: "מוסד ישראלי (אקדמיה/ממשל/עמותה)" };
  if (/\.il$/.test(host)) return { host, kind: "אתר ישראלי אחר" };
  return { host, kind: "אתר זר אחר" };
}

function analyze(answer) {
  const text = answer.text || "";
  const allUrls = [...(answer.citations || []), ...(answer.results || [])];
  const citedHosts = new Set((answer.citations || []).map(c => c.domain || hostOf(c.url)).filter(Boolean));

  const ourIdx = Math.min(...OUR_NAME_PATTERNS.map(re => firstIndex(text, re)).filter(i => i >= 0).concat([Infinity]));
  const mentioned = ourIdx !== Infinity;
  const cited = [...citedHosts].some(isOurDomain);
  const seenInResults = (answer.results || []).some(r => isOurDomain(r.domain || hostOf(r.url)));

  const comps = [];
  for (const c of COMP_MATCHERS) {
    const idx = Math.min(...c.matchers.map(re => firstIndex(text, re)).filter(i => i >= 0).concat([Infinity]));
    const inCites = [...citedHosts].some(h => c.domains.some(d => h === d || h.endsWith("." + d)));
    if (idx !== Infinity || inCites) comps.push({ id: c.id, name: c.name, index: idx === Infinity ? null : idx, inText: idx !== Infinity, cited: inCites });
  }
  // דומיינים ישראליים שצוטטו ולא ברשימה — גילוי מתחרים חדשים
  const discoveredDomains = [...new Set(allUrls.map(u => u.domain || hostOf(u.url)).filter(Boolean))]
    .filter(h => !isOurDomain(h) && !competitorByDomain(h) && classifySource("https://" + h, h).kind === "אתר ישראלי אחר");

  const sources = (answer.citations || []).map(c => ({ url: c.url, ...classifySource(c.url, c.domain) }));

  // מיקום: סדר ההופעה הראשונה של AI Lab מול כל הארגונים שזוהו בטקסט
  const orgIdx = comps.filter(c => c.inText).map(c => c.index);
  const position = mentioned ? 1 + orgIdx.filter(i => i < ourIdx).length : null;
  return { mentioned, cited, seenInResults, position, orgsInText: orgIdx.length + (mentioned ? 1 : 0), competitors: comps, discoveredDomains, sources };
}

// ---------- שופט LLM זול (Haiku 5.5) — רק כשצריך: תשובה ארוכה שבה הזיהוי הדטרמיניסטי מצא פחות משני ארגונים ----------
async function judgeOrgs(text) {
  if (!JUDGE_ON || !process.env.ANTHROPIC_API_KEY) return null;
  try {
    const j = await postJson("https://api.anthropic.com/v1/messages", { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" }, {
      // 03.12.2026: עבר מ-Haiku 4.5 ל-Haiku 5.5. ב-5.5 החשיבה פועלת כברירת מחדל ונספרת ב-max_tokens, לכן effort נמוך ותקרה גבוהה יותר (אחרת ה-JSON נקטע).
      model: "claude-haiku-5-5", max_tokens: 1500, output_config: { effort: "low" },
      system: "You extract names of organizations, schools, companies or named courses that are recommended or mentioned as providers in a Hebrew/English answer about " + (IS_PRO ? "AI agents, business automation and custom software services for businesses" : "AI courses") + ". Return ONLY JSON: {\"orgs\":[{\"name\":\"...\",\"domain\":\"... or empty\"}]} in order of appearance. Exclude generic tools and products (ChatGPT, Gemini, Scratch, Canva, Zoom), and exclude the names 'AI Lab'/'ai-lab.co.il'. Max 12 items.",
      messages: [{ role: "user", content: text.slice(0, 6000) }],
    }, { retries: 1 });
    const t = (j.content || []).filter(b => b.type === "text").map(b => b.text).join("").replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
    const cost = ((j.usage?.input_tokens || 0) * 0.10 + (j.usage?.output_tokens || 0) * 0.50) / 1e6; // מחירון Haiku 5.5
    return { orgs: (parsed.orgs || []).filter(o => o && o.name).slice(0, 12), cost };
  } catch (e) { log("judge failed:", e.message.slice(0, 120)); return null; }
}

// ---------- הרצה ----------
const state = { totalCost: 0, stopped: false, engines: {} };
const activeEngines = ENGINE_ORDER.filter(e => !isDisabled(e) && (!ONLY.length || ONLY.includes(e)));
const hasInput = e => REPLAY ? fs.existsSync(path.join(RESULTS_DIR, `${e}.json`)) : Boolean(process.env[ENGINES[e].envKey]);
const missingKeys = ENGINE_ORDER.filter(e => !isDisabled(e) && !hasInput(e));
const runnable = activeEngines.filter(hasInput);
const skippedByFilter = ENGINE_ORDER.filter(e => !isDisabled(e) && !activeEngines.includes(e) && hasInput(e));
log(`חודש ${MONTH} · ${questions.length} שאלות × ${RUNS} ריצות · מנועים: ${runnable.join(", ") || "(אין)"} · חסרים: ${missingKeys.join(", ") || "-"}${disabledEngines.length ? ` · כבויים: ${disabledEngines.join(", ")}` : ""}`);

async function runEngine(engine) {
  const E = ENGINES[engine];
  const file = path.join(RESULTS_DIR, `${engine}.json`);
  if (REPLAY) { const saved = JSON.parse(fs.readFileSync(file, "utf8")); state.engines[engine] = saved; state.totalCost += saved.cost || 0; return saved; }
  const data = { engine, label: E.label, model: E.model, month: MONTH, runs: RUNS, generatedAt: new Date().toISOString(), answers: [], cost: 0, errors: 0 };
  for (const q of questions) {
    for (let run = 1; run <= RUNS; run++) {
      if (state.stopped) break;
      const rec = { questionId: q.id, question: q.text, run, at: new Date().toISOString() };
      try {
        const a = await E.ask(q.text);
        const cost = estimateCost(engine, a.usage);
        data.cost += cost; state.totalCost += cost;
        Object.assign(rec, { text: a.text, citations: a.citations, results: a.results, searched: a.searched, usage: a.usage, costUsd: +cost.toFixed(5), raw: a.raw });
        rec.analysis = analyze(a);
        if (a.text.length > 300 && rec.analysis.orgsInText < 2) {
          const judged = await judgeOrgs(a.text);
          if (judged) {
            data.cost += judged.cost; state.totalCost += judged.cost;
            rec.judgeOrgs = judged.orgs;
            // ארגונים שהשופט מצא ואינם ברשימה הידועה → "נוספים"; אם כן ברשימה — מצרפים למתחרים
            for (const o of judged.orgs) {
              const known = competitorByName(o.name) || (o.domain && competitorByDomain(o.domain.replace(/^www\./, "")));
              if (known && !rec.analysis.competitors.some(c => c.id === known.id)) {
                const idx = text_index(a.text, o.name);
                rec.analysis.competitors.push({ id: known.id, name: known.name, index: idx, inText: idx != null, cited: false, viaJudge: true });
              }
            }
            const extra = judged.orgs.filter(o => !competitorByName(o.name) && !(o.domain && competitorByDomain(o.domain.replace(/^www\./, ""))));
            rec.analysis.discoveredOrgs = extra.map(o => o.name);
            // מיקום מחושב מחדש עם הארגונים הנוספים שנמצאו בטקסט
            if (rec.analysis.mentioned) {
              const ourIdx = Math.min(...OUR_NAME_PATTERNS.map(re => firstIndex(a.text, re)).filter(i => i >= 0));
              const idxs = [...rec.analysis.competitors.filter(c => c.inText).map(c => c.index), ...extra.map(o => text_index(a.text, o.name)).filter(i => i != null)];
              rec.analysis.position = 1 + idxs.filter(i => i < ourIdx).length;
              rec.analysis.orgsInText = idxs.length + 1;
            }
          }
        }
        log(`${engine} ${q.id} #${run}: ${rec.analysis.mentioned ? "✅ AI Lab" : "—"} ${rec.analysis.position ? "#" + rec.analysis.position : ""} · ${rec.analysis.competitors.map(c => c.id).join(",") || "ללא מתחרים ידועים"} · $${cost.toFixed(3)}`);
      } catch (e) {
        data.errors++;
        rec.error = String(e.message || e).slice(0, 400);
        log(`${engine} ${q.id} #${run}: שגיאה — ${rec.error.slice(0, 160)}`);
        if (e.status === 401 || e.status === 403) { rec.error += " (מפתח לא תקין/חסר הרשאה — המנוע נעצר)"; data.answers.push(rec); data.fatal = rec.error; return finish(); }
        if (e.quota || isQuotaError(rec.error)) { rec.error += " (אין יתרת קרדיט — המנוע נעצר)"; data.answers.push(rec); data.fatal = rec.error; return finish(); }
      }
      data.answers.push(rec);
      if (state.totalCost > BUDGET && !state.stopped) { state.stopped = true; log(`⚠️ עצירה: העלות המשוערת ($${state.totalCost.toFixed(2)}) עברה את התקציב ($${BUDGET})`); }
      await sleep(600);
    }
    if (state.stopped) break;
  }
  return finish();
  function finish() { data.cost = +data.cost.toFixed(4); writeFile(file, JSON.stringify(data, null, 2)); state.engines[engine] = data; return data; }
}
function text_index(text, name) { if (!name) return null; const i = text.toLowerCase().indexOf(String(name).toLowerCase()); return i >= 0 ? i : null; }

await Promise.all(runnable.map(runEngine));

// ---------- סיכום וציונים ----------
function summarize() {
  const perEngine = {};
  for (const e of runnable) {
    const d = state.engines[e]; const ok = d.answers.filter(a => a.analysis);
    const mentionedRuns = ok.filter(a => a.analysis.mentioned);
    const qWith = new Set(mentionedRuns.map(a => a.questionId));
    const positions = mentionedRuns.map(a => a.analysis.position).filter(Boolean);
    const firstError = d.fatal || d.answers.find(a => a.error)?.error || "";
    const st = engineState({ runs: ok.length, errors: d.errors, fatal: d.fatal });
    perEngine[e] = {
      label: d.label, model: d.model, runs: ok.length, errors: d.errors, fatal: d.fatal || null,
      state: st, failReason: st === "failed" ? failureReason(firstError) : null, // failed = כל הקריאות נכשלו → "לא נמדד", לא נכנס לממוצעים ולמגמה
      mentionedRuns: mentionedRuns.length, mentionRate: ok.length ? mentionedRuns.length / ok.length : 0,
      questionsWith: qWith.size, questionsTotal: questions.length,
      citedRuns: ok.filter(a => a.analysis.cited).length, seenInResultsRuns: ok.filter(a => a.analysis.seenInResults).length,
      searchedRuns: ok.filter(a => a.searched).length,
      avgPosition: positions.length ? +(positions.reduce((s, x) => s + x, 0) / positions.length).toFixed(1) : null,
      firstPlaceRuns: positions.filter(p => p === 1).length,
      cost: d.cost,
      byQuestion: Object.fromEntries(questions.map(q => {
        const rs = ok.filter(a => a.questionId === q.id);
        const m = rs.filter(a => a.analysis.mentioned);
        return [q.id, { runs: rs.length, mentioned: m.length, bestPosition: Math.min(...m.map(a => a.analysis.position || 99).concat([99])) }];
      })),
    };
  }
  const all = runnable.flatMap(e => state.engines[e].answers.filter(a => a.analysis));
  const overall = {
    runs: all.length, mentionedRuns: all.filter(a => a.analysis.mentioned).length,
    mentionRate: all.length ? all.filter(a => a.analysis.mentioned).length / all.length : 0,
    questionsWith: new Set(all.filter(a => a.analysis.mentioned).map(a => a.questionId)).size, questionsTotal: questions.length,
    citedRuns: all.filter(a => a.analysis.cited).length,
  };
  // מתחרים
  const comp = {};
  for (const e of runnable) for (const a of state.engines[e].answers) if (a.analysis) for (const c of a.analysis.competitors) {
    comp[c.id] ??= { id: c.id, name: c.name, answers: 0, questions: new Set(), engines: new Set(), aheadOfUs: 0 };
    comp[c.id].answers++; comp[c.id].questions.add(a.questionId); comp[c.id].engines.add(e);
    // "לפנינו": המתחרה הוזכר בטקסט לפני AI Lab (או ש-AI Lab לא הוזכר כלל)
    const ourIdx = a.analysis.mentioned ? Math.min(...OUR_NAME_PATTERNS.map(re => firstIndex(a.text, re)).filter(i => i >= 0)) : Infinity;
    if (c.inText && c.index != null && c.index < ourIdx) comp[c.id].aheadOfUs++;
  }
  const competitors = Object.values(comp).map(c => ({ ...c, questions: [...c.questions].sort(), engines: [...c.engines] })).sort((a, b) => b.answers - a.answers);
  // גילויים
  const discovered = {};
  for (const e of runnable) for (const a of state.engines[e].answers) if (a.analysis) {
    for (const h of a.analysis.discoveredDomains || []) { discovered[h] ??= { name: h, kind: "domain", answers: 0, questions: new Set() }; discovered[h].answers++; discovered[h].questions.add(a.questionId); }
    for (const n of a.analysis.discoveredOrgs || []) { const k = "org:" + n; discovered[k] ??= { name: n, kind: "org", answers: 0, questions: new Set() }; discovered[k].answers++; discovered[k].questions.add(a.questionId); }
  }
  const discoveredList = Object.values(discovered).map(d => ({ ...d, questions: [...d.questions].sort() })).sort((a, b) => b.answers - a.answers);
  // מקורות
  const srcKinds = {}; const ourPages = {};
  for (const e of runnable) for (const a of state.engines[e].answers) if (a.analysis) for (const s of a.analysis.sources) {
    srcKinds[s.kind] ??= { kind: s.kind, count: 0, hosts: {} }; srcKinds[s.kind].count++; srcKinds[s.kind].hosts[s.host] = (srcKinds[s.kind].hosts[s.host] || 0) + 1;
    if (s.kind.includes("שלנו")) { const k = s.page || s.url; ourPages[k] = (ourPages[k] || 0) + 1; }
  }
  const sources = Object.values(srcKinds).map(s => ({ ...s, hosts: Object.entries(s.hosts).sort((a, b) => b[1] - a[1]).slice(0, 6) })).sort((a, b) => b.count - a.count);
  return { month: MONTH, generatedAt: new Date().toISOString(), runsPerQuestion: RUNS, engines: perEngine, measuredEngines: runnable.filter(e => perEngine[e].state === "ok"), missingKeys, overall, competitors, discovered: discoveredList, sources, ourPages, totalCost: +state.totalCost.toFixed(3), stoppedForBudget: state.stopped, budget: BUDGET };
}
const summary = summarize();
// ריצה חלקית (GEO_ONLY) לא דורסת את summary.json של החודש: היא מתמזגת לתוכו, כדי שהמנועים האחרים לא יאבדו (ראו mergeSummary).
const SUMMARY_PATH = path.join(RESULTS_DIR, "summary.json");
let existingSummary = null;
if (ONLY.length && !REPLAY && fs.existsSync(SUMMARY_PATH)) { try { existingSummary = JSON.parse(fs.readFileSync(SUMMARY_PATH, "utf8")); } catch { /* קובץ פגום — נכתוב מחדש */ } }
const saveSummary = () => {
  const out = existingSummary ? mergeSummary(existingSummary, summary) : summary;
  if (out !== summary) log(`ריצה חלקית (${ONLY.join(",")}) — summary.json מוזג עם הקיים; נשמרו: ${out.partialMerge.keptEngines.join(", ")}`);
  writeFile(SUMMARY_PATH, JSON.stringify(out, null, 2));
};
saveSummary();
const measured = summary.measuredEngines;                                   // מנועים עם לפחות תשובה תקינה אחת
const failedEngines = runnable.filter(e => summary.engines[e].state === "failed"); // כל הקריאות נכשלו (למשל נגמר הקרדיט)
const emptyEngines = runnable.filter(e => summary.engines[e].state === "empty");   // לא הספיקו לרוץ (עצירת תקציב)
const shortName = e => ENGINES[e].label.split(" ")[0];

// ---------- מגמה מול החודש הקודם ----------
function previousSummary() {
  const dirs = fs.readdirSync(path.join(HERE, "results" + SFX)).filter(d => /^\d{4}-\d{2}$/.test(d) && d < MONTH).sort();
  for (const d of dirs.reverse()) {
    const p = path.join(HERE, "results" + SFX, d, "summary.json");
    if (fs.existsSync(p)) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { /* ממשיכים */ } }
  }
  return null;
}
const prev = previousSummary();
const pct = x => `${Math.round((x || 0) * 100)}%`;
const cmp = prev ? comparableTrend(summary.engines, prev.engines) : null; // רק מנועים שנמדדו בשני החודשים
function trendText(cur, old) {
  if (old == null) return "קו בסיס";
  const d = Math.round((cur - old) * 100);
  return d > 0 ? `⬆️ +${d} נק'` : d < 0 ? `⬇️ ${d} נק'` : "➡️ ללא שינוי";
}

// ---------- המלצות (Claude Sonnet 5, עם נפילה לניסוח דטרמיניסטי) ----------
// 03.12.2026: המודל מקבל את טבלת "לפי שאלה" עצמה (רק מנועים שנמדדו) ואת llms.txt המלא כפי שהוא באתר עכשיו, ומחזיר JSON.
// את המספרים שבנימוק כותב הקוד מהטבלה (renderRecs), והפלט נבדק (validateRecs): שאלה מהרשימה, בלי תאריכים (מ-10.12.2026 בפרופיל הילדים: בלי תאריך, יום או שעה שאינם מפורסמים ב-llms.txt), בלי ספירות חופשיות,
// בלי שורה שכבר קיימת ב-llms.txt, ובלי להסתמך על מנוע שלא נמדד. 09.12.2026: גם בלי ימים/שעות של מחזור, ובפרופיל Pro בלי מחירים ו"החל מ". נפסל פעמיים → ניסוח אוטומטי מהעובדות.
const facts = buildFacts(questions, summary.engines, ENGINE_ORDER);
// מחזיר { text, reason }: הטקסט ריק כשהקובץ לא התקבל, ו-reason מסביר למה (מוצג בסעיף "דיוק")
async function fetchLlms() {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(SITE + "/llms.txt", { signal: ctl.signal, headers: { "Cache-Control": "no-cache" } });
    if (!r.ok) return { text: "", reason: `האתר החזיר HTTP ${r.status}` };
    const text = await r.text();
    return usableLlms(text) ? { text, reason: "" } : { text: "", reason: "התקבל קובץ ריק או עמוד שגיאה במקום llms.txt" };
  } catch (e) { return { text: "", reason: /abort|timeout/i.test(`${e.name} ${e.message}`) ? "האתר לא ענה בזמן" : `שגיאת רשת: ${String(e.message || e).slice(0, 80)}` }; } finally { clearTimeout(t); }
}
const { text: llmsText, reason: llmsReason } = measured.length ? await fetchLlms() : { text: "", reason: "אף מנוע לא נמדד" };
const llmsOk = Boolean(llmsText);
if (measured.length && !llmsOk) log("⚠️ לא הצלחתי לקרוא את llms.txt מהאתר — לא יהיו המלצות לגביו");
const recCtx = { facts, llmsText, llmsOk, isPro: IS_PRO, failedEngineNames: [...failedEngines, ...emptyEngines].map(shortName) };

async function llmRecommendations() {
  if (REPLAY || !process.env.ANTHROPIC_API_KEY || !measured.length) return null;
  const allowed = eligibleFacts(facts);
  const table = facts.filter(f => f.runs).map(f => `${f.id} | "${f.text}" | ${evidenceText(f)} | סה"כ ${f.mentioned}/${f.runs}`).join("\n");
  const digest = {
    competitors: summary.competitors.slice(0, 10).map(c => ({ name: c.name, answers: c.answers, questions: c.questions })),
    discovered: summary.discovered.slice(0, 10), sources: summary.sources.map(s => ({ kind: s.kind, count: s.count, hosts: s.hosts })), ourPages: summary.ourPages,
    sampleAnswers: measured.flatMap(e => state.engines[e].answers.filter(a => a.text).slice(0, 2).map(a => ({ engine: shortName(e), q: a.question, text: a.text.slice(0, 1200) }))),
  };
  const notMeasured = recCtx.failedEngineNames;
  const system = `אתה אנליסט GEO (Generative Engine Optimization) של AI Lab (ai-lab.co.il) — ${IS_PRO ? "AI Lab Pro (pro.ai-lab.co.il): סטודיו ישראלי שבונה סוכני AI, אוטומציות, מערכות פנימיות ואפליקציות לעסקים; אדם אחד בכיר שבונה עם Claude" : "בית ספר ישראלי ל-AI לילדים ונוער 9–17 ולמבוגרים, אונליין בזום"}. מאיר, בעל העסק, אינו איש טכנולוגיה.
קיבלת: (1) טבלת תוצאות לפי שאלה ולפי מנוע — זה מקור האמת היחיד למספרים; (2) רשימת השאלות שמותר להמליץ עליהן; (3) מתחרים, מקורות ודוגמאות תשובה; (4) ${llmsOk ? `llms.txt המלא של ${SITE}, כפי שהוא באתר ברגע זה` : "הודעה ש-llms.txt לא התקבל"}.
החזר JSON בלבד, בלי טקסט לפניו או אחריו, במבנה:
{"recommendations":[{"type":"blog|llms|phrase","questionId":"qNN","title":"כותרת קצרה","action":"מה לעשות בדיוק ואיפה, 1–3 משפטים","proposedLine":"שורה/ביטוי/כותרת מוצעים כלשונם, או מחרוזת ריקה"}]}
בדיוק 3 המלצות${llmsOk ? ", אחת מכל סוג: blog = מאמר לבלוג (כותרת מוצעת + מה חייב להופיע בו); llms = שורה להוסיף ל-llms.txt (proposedLine חובה, כלשונה); phrase = ביטוי ש" + AUD + " משתמשים בו וחסר באתר, ואיפה להוסיף אותו" : " מהסוגים blog (מאמר לבלוג) ו-phrase (ביטוי חסר באתר ואיפה להוסיף אותו) בלבד; אסור type=llms כי llms.txt לא התקבל"}.
כללים מחייבים (הפלט נבדק אוטומטית, והמלצה שמפרה כלל נפסלת):
1. questionId רק מרשימת השאלות המותרות. הרשימה מסודרת מהחלשה לחזקה — העדף את הראשונות.
2. אל תכתוב ב-title וב-action שום מספר הופעות, ריצות, יחס או אחוז (כמו "0/3", "5 מתוך 36", "13 תשובות"). את שורת הנתונים מצרף הקוד לבד מהטבלה. אל תכתוב "אף מנוע לא הזכיר אותנו" אלא אם בטבלה כל המנועים באותה שאלה על 0.
3. אל תציע שום דבר שכבר קיים. לפני הצעת שורה ל-llms.txt ודא שאין ב-llms.txt המצורף שורה שאומרת אותו דבר, גם בניסוח אחר. מאמר שכבר מופיע ברשימת המאמרים שב-llms.txt אינו "מאמר חדש" — אם הוא רלוונטי, הצע לחזק אותו וציין את שמו.
4. ${IS_PRO ? `בלי תאריכים מכל סוג ובלי מועדי פתיחת מחזור (לא יום, לא חודש, לא "נפתח ב-…"), וגם בלי ימים בשבוע ובלי שעות של מחזור או מפגש — לא ב-title, לא ב-action ולא ב-proposedLine.` : `מועדי מחזור: התאריכים, הימים בשבוע והשעות היחידים שמותר לכתוב ב-title, ב-action או ב-proposedLine הם כאלה שכבר כתובים ב-llms.txt המצורף, כפי שהם כתובים שם ורק לקורס שלידו הם כתובים. אל תמציא ואל תציע מועד חדש, ואל תעביר מועד של קורס אחד לקורס אחר. מה שמפורסם ב-llms.txt נקבע על ידי מאיר והוא נכון: אל תסמן אותו כשגיאה ואל תציע לשנות, להסיר או "לעדכן" אותו. קורס שלידו כתוב "בקרוב", או שאין לידו מועד, נשאר בלי מועד: אל תציע לו תאריך, יום או שעה ואל תעיר על כך. אם ה-llms.txt לא התקבל, אל תכתוב שום מועד.`}
5. ${notMeasured.length ? `המנועים הבאים לא נמדדו החודש (שגיאת API): ${notMeasured.join(", ")}. אל תזכיר אותם ואל תסיק מהם דבר.` : "הסתמך רק על המנועים שמופיעים בטבלה."}
6. כל ניסוח מוצע לאתר או ל-llms.txt ידבר רק על AI Lab — בלי טענות על מתחרים (מה הם עושים או לא עושים); מותר רק לציין שהם מופיעים בתשובות. אל תמציא עובדות על AI Lab (מחירים, היקפים) שאינן ב-llms.txt.${IS_PRO ? "" : " אל תציע לשנות את גילאי היעד (9–17) או לפרסם דבר על תנאי שימוש של כלים."}${IS_PRO ? `
7. באתר AI Lab Pro אין מחירים בשום מקום, וזו החלטה של מאיר: אל תכתוב מחיר, טווח מחירים או "החל מ-…" — לא ב-title, לא ב-action ולא ב-proposedLine — ואל תציע להוסיף מחירים או מחירון. אל תזכיר שמות של לקוחות (עסקים או אנשים) של AI Lab Pro.` : ""}`;
  const user = `## טבלת התוצאות (שאלה | נוסח | הופעות של AI Lab לפי מנוע | סה"כ)\n${table}\n\n## שאלות שמותר להמליץ עליהן (מהחלשה לחזקה)\n${allowed.map(f => f.id).join(", ")}\n\n## מתחרים, מקורות ודוגמאות (JSON)\n${JSON.stringify(digest, null, 1).slice(0, 30000)}\n\n## ${llmsOk ? `llms.txt הנוכחי (${SITE}/llms.txt)\n${llmsText.slice(0, 60000)}` : "llms.txt לא התקבל — אין להמליץ על שינוי בו"}`;
  const callModel = async ({ system, user }) => {
    const j = await postJson("https://api.anthropic.com/v1/messages", { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" }, {
      model: "claude-sonnet-5", max_tokens: 2000, thinking: { type: "disabled" }, system,
      messages: [{ role: "user", content: user }],
    }, { retries: 1 });
    state.totalCost += ((j.usage?.input_tokens || 0) * 2 + (j.usage?.output_tokens || 0) * 10) / 1e6;
    return (j.content || []).filter(b => b.type === "text").map(b => b.text).join("\n").trim();
  };
  try { return await generateRecs({ system, user, callModel, ctx: recCtx, competitors: summary.competitors, log }); }
  catch (e) { log("recommendations failed:", e.message.slice(0, 160)); return null; }
}
const recsLLM = await llmRecommendations();
const recsText = !measured.length ? "אין המלצות החודש: אף מנוע לא נמדד, ואין נתונים להסתמך עליהם."
  : recsLLM || heuristicRecsLib({ facts, competitors: summary.competitors, llmsText, llmsOk, isPro: IS_PRO, audience: AUD }).map((r, i) => `${i + 1}. ${r}`).join("\n");

// ---------- דיוק: מה ה-AI אומר עלינו (Claude Haiku 5.5, קריאה אחת, סנטים בודדים) ----------
// 03.12.2026: לכל תשובה שהזכירה אותנו, המודל מחלץ טענות עובדתיות מסוגים קבועים ומשווה ל-llms.txt החי (אותו קובץ שכבר נקרא למעלה).
// כל פריט נבדק בקוד (validateClaims ב-geo-lib): ציטוט שלא קיים בתשובה השמורה או ב-llms.txt נמחק, ועובדה ש-llms.txt לא קובע אינה "שגוי".
// הסעיף הזה לא מוזן להמלצות: הוא רץ אחריהן ומשתמש רק בתשובות השמורות וב-llms.txt.
const ACCURACY_MODEL = "claude-haiku-5-5";
const BRAND = IS_PRO ? "AI Lab Pro" : "AI Lab";
const accFixture = REPLAY && process.env.GEO_ACCURACY_FIXTURE ? JSON.parse(fs.readFileSync(process.env.GEO_ACCURACY_FIXTURE, "utf8")) : null;
async function accuracyCheck() {
  const answers = brandAnswers(state.engines, measured);
  let callModel = null;
  if (accFixture) { let i = 0; callModel = async () => { const r = accFixture.responses?.[i++]; return typeof r === "string" ? r : JSON.stringify(r ?? {}); }; }
  else if (!REPLAY && process.env.ANTHROPIC_API_KEY) callModel = async ({ system, user }) => {
    // בלי פרמטר thinking: ב-Haiku 5.5 החשיבה אדפטיבית כברירת מחדל ומשפרת את ההשוואה. max_tokens כולל גם את החשיבה.
    const j = await postJson("https://api.anthropic.com/v1/messages", { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" }, {
      model: ACCURACY_MODEL, max_tokens: 16000, system,
      messages: [{ role: "user", content: user }],
    }, { retries: 1, timeoutMs: 300000 });
    const inTok = j.usage?.input_tokens || 0, long = inTok > 100000; // מעל 100K טוקנים בקלט המחירון של Haiku 5.5 עולה
    state.totalCost += (inTok * (long ? 0.50 : 0.10) + (j.usage?.output_tokens || 0) * (long ? 2.50 : 0.50)) / 1e6;
    if (j.stop_reason === "refusal") throw new Error("המודל סירב לענות (refusal)");
    return (j.content || []).filter(b => b.type === "text").map(b => b.text).join("\n").trim();
  };
  const acc = await checkAccuracy({
    profile: PROFILE, site: SITE, brand: BRAND, audience: AUD, answers, callModel, today: TODAY_IL, log,
    llmsText: accFixture?.llms ?? llmsText, llmsReason,
  });
  if (REPLAY && !accFixture && acc.status === "not_checked" && llmsOk) acc.reason = "מצב בדיקה (GEO_REPLAY) בלי GEO_ACCURACY_FIXTURE, ולכן לא נקרא שום מודל";
  return { ...acc, model: ACCURACY_MODEL, checkedAt: new Date().toISOString() };
}
// תקלה בלתי צפויה בסעיף הזה לא מפילה את הדוח החודשי כולו
const accuracy = await accuracyCheck().catch(e => { log("accuracy failed:", String(e.message || e).slice(0, 160)); return { status: "failed", reason: "תקלה פנימית בבדיקה", claims: [], counts: { correct: 0, wrong: 0, unverifiable: 0 }, engines: [], model: ACCURACY_MODEL, checkedAt: new Date().toISOString() }; });
summary.accuracy = accuracy;
log(`דיוק: ${accuracy.status}${accuracy.status === "ok" ? ` · ${accuracy.counts.correct} נכון, ${accuracy.counts.wrong} שגוי, ${accuracy.counts.unverifiable} לא ניתן לאימות` : accuracy.reason ? ` · ${accuracy.reason}` : ""}`);
const accuracyText = renderAccuracy(accuracy, { profile: PROFILE, brand: BRAND, site: SITE, questions, engineShort: shortName, prev });
summary.totalCost = +state.totalCost.toFixed(3);
saveSummary();

// ---------- הדוח ----------
const KEY_HOWTO = {
  openai: `**ChatGPT (OpenAI) — חסר \`OPENAI_API_KEY\`.** עלות משוערת: ~$0.6 לחודש (gpt-4.1-mini + $10 ל-1,000 חיפושים).
1. היכנס ל-https://platform.openai.com/ עם חשבון OpenAI (אפשר אותו חשבון של ChatGPT).
2. Settings → Billing → Add payment method, וטען קרדיט מראש (המינימום $5 — מספיק לחודשים רבים).
3. בתפריט השמאלי: API keys → "Create new secret key" → שם: \`ailab-geo\` → Create. העתק את המפתח (מוצג פעם אחת).
4. הדבק בשורה חדשה בקובץ \`Pyton1/pyton corus 1/meta-ads/.env\`: \`OPENAI_API_KEY=המפתח\`
5. בטרמינל (מתוך תיקיית ai-lab): \`gh secret set OPENAI_API_KEY -R mlb-code/ai-lab\` → ידביק את המפתח כשיתבקש → Enter.`,
  perplexity: `**Perplexity — חסר \`PERPLEXITY_API_KEY\`.** עלות משוערת: ~$0.2 לחודש (preset "fast" + $2.5 ל-1,000 חיפושים). שים לב: Sonar Chat Completions הופסק ב-27.09.2026 — הסקריפט כבר משתמש ב-Agent API החדש.
1. היכנס ל-https://console.perplexity.ai/ (חשבון Perplexity רגיל).
2. Billing → הוסף כרטיס אשראי וטען קרדיט (מינימום קטן, כמה דולרים).
3. API Keys (https://console.perplexity.ai/project/keys) → "+ Create Key" → העתק.
4. הדבק ב-\`meta-ads/.env\`: \`PERPLEXITY_API_KEY=המפתח\`
5. \`gh secret set PERPLEXITY_API_KEY -R mlb-code/ai-lab\``,
  xai: `**Grok (xAI) — חסר \`XAI_API_KEY\`.** עלות משוערת: ~$0.6 לחודש (grok-4.7 + $5 ל-1,000 חיפושים). חשבון חדש מקבל בדרך כלל $25 קרדיט ניסיון.
1. היכנס ל-https://console.x.ai/ (אפשר עם חשבון X או Google).
2. Billing → Payment Methods → הוסף כרטיס (או השתמש בקרדיט הניסיון).
3. API Keys → "Create API Key" → שם: \`ailab-geo\` → העתק (מוצג פעם אחת).
4. הדבק ב-\`meta-ads/.env\`: \`XAI_API_KEY=המפתח\`
5. \`gh secret set XAI_API_KEY -R mlb-code/ai-lab\``,
  gemini: `**Gemini — חסר \`GEMINI_API_KEY\`.** https://aistudio.google.com/apikey → Create API key → להדביק ב-\`meta-ads/.env\` ולהריץ \`gh secret set GEMINI_API_KEY -R mlb-code/ai-lab\`.`,
  anthropic: `**Claude — חסר \`ANTHROPIC_API_KEY\`.** https://platform.claude.com/ → API keys → Create key → להדביק ב-\`meta-ads/.env\` ולהריץ \`gh secret set ANTHROPIC_API_KEY -R mlb-code/ai-lab\`.`,
};

function qLabel(id) { const q = questions.find(x => x.id === id); return q ? `${Number(id.slice(1))}. ${q.short}` : id; }
function cell(e, qid) {
  const b = summary.engines[e]?.byQuestion[qid]; if (!b || !b.runs) return "—";
  return b.mentioned ? `✅ ${b.mentioned}/${b.runs}${b.bestPosition < 99 ? ` (מקום ${b.bestPosition})` : ""}` : `✖ 0/${b.runs}`;
}
const o = summary.overall;
const engineRows = ENGINE_ORDER.map(e => {
  const E = ENGINES[e];
  if (isDisabled(e)) return `| ${E.label} | — | — | — | — | — | — | ${DISABLED[e]} |`;
  if (!runnable.includes(e)) return `| ${E.label} | ${E.model} | — | — | — | — | — | חסר מפתח (הוראות למטה) |`;
  const s = summary.engines[e]; const p = prev?.engines?.[e];
  if (s.state === "failed") return `| ${E.label} | ${s.model} | **לא נמדד (שגיאת API)** | — | — | — | — | ⚠️ ${s.failReason} · $${s.cost.toFixed(3)} |`;
  if (s.state === "empty") return `| ${E.label} | ${s.model} | **לא נמדד** | — | — | — | — | הריצה נעצרה לפני שהגיעה אליו |`;
  const status = s.fatal ? `⚠️ ${s.fatal.slice(0, 60)}` : s.errors ? `${s.errors} שגיאות` : "תקין";
  return `| ${E.label} | ${s.model} | **${s.mentionedRuns}/${s.runs}** (${pct(s.mentionRate)}) | ${s.questionsWith}/${s.questionsTotal} | ${s.avgPosition ?? "—"} | ${s.citedRuns} | ${trendText(s.mentionRate, p?.runs > 0 ? p.mentionRate : null)} | ${status} · $${s.cost.toFixed(3)} |`;
}).join("\n");

const compRows = summary.competitors.slice(0, 15).map(c => `| ${c.name} | ${c.answers} | ${c.aheadOfUs} | ${c.questions.map(q => Number(q.slice(1))).join(", ")} | ${c.engines.map(e => ENGINES[e].label.split(" ")[0]).join(", ")} |`).join("\n") || "| (לא זוהו מתחרים מהרשימה) | | | | |";
// דוגמה אחת לכל מנוע (שאלה 1, ריצה ראשונה) — כדי שמאיר יראה איך התשובה נראית
const examples = measured.map(e => {
  const a = state.engines[e].answers.find(x => x.text);
  if (!a) return `**${ENGINES[e].label}:** (אין תשובה)`;
  const snippet = a.text.replace(/\s+/g, " ").trim().slice(0, 600);
  return `**${ENGINES[e].label}** — "${a.question}" (${a.analysis.mentioned ? `AI Lab הוזכר, מקום ${a.analysis.position}` : "AI Lab לא הוזכר"}):\n> ${snippet}${a.text.length > 600 ? " …" : ""}`;
}).join("\n\n");
const discRows = summary.discovered.slice(0, 12).map(d => `| ${d.kind === "domain" ? `\`${d.name}\`` : d.name} | ${d.answers} | ${d.questions.map(q => Number(q.slice(1))).join(", ")} |`).join("\n");
const srcRows = summary.sources.map(s => `| ${s.kind} | ${s.count} | ${s.hosts.map(([h, n]) => `${h} (${n})`).join(", ")} |`).join("\n") || "| (לא היו ציטוטים) | | |";
const ourPagesRows = Object.entries(summary.ourPages).sort((a, b) => b[1] - a[1]).map(([p, n]) => `- \`${p}\` — ${n}`).join("\n");

const prevMeasuredCount = prev ? Object.values(prev.engines || {}).filter(x => x.runs > 0).length : 0;
const trendLine = !prev ? "קו בסיס (ריצה ראשונה)"
  : !cmp ? `קו בסיס (ב-${prev.month} לא נמדד אף אחד מהמנועים שנמדדו החודש, אז אין למה להשוות)`
  : cmp.allCurrent && prevMeasuredCount === cmp.engines.length ? `${trendText(cmp.cur, cmp.prev)} (מול ${prev.month}: ${pct(cmp.prev)})`
  : `${trendText(cmp.cur, cmp.prev)} (רק במנועים שנמדדו בשני החודשים, ${cmp.engines.map(shortName).join(" ו-")}: ${pct(cmp.cur)} מול ${pct(cmp.prev)} ב-${prev.month})`;
const notMeasuredLine = [
  failedEngines.length ? `**לא נמדדו בגלל שגיאת API: ${failedEngines.map(e => `${ENGINES[e].label} — ${summary.engines[e].failReason}`).join("; ")}.** הם לא נכללים בממוצעים, במגמה ובהמלצות — פירוט בסוף הדוח.` : "",
  emptyEngines.length ? `לא נמדדו כי הריצה נעצרה: ${emptyEngines.map(e => ENGINES[e].label).join(", ")}.` : "",
].filter(Boolean).join(" ");
const BILLING = { openai: "https://platform.openai.com/settings/organization/billing", anthropic: "https://platform.claude.com/", gemini: "https://aistudio.google.com/", perplexity: "https://console.perplexity.ai/", xai: "https://console.x.ai/" };
const failedHowto = failedEngines.map(e => {
  const s = summary.engines[e]; const quota = /קרדיט/.test(s.failReason);
  return `**${ENGINES[e].label} — ${s.failReason}.** ${quota ? `המפתח קיים, אבל בחשבון אין יתרה. נכנסים ל-${BILLING[e]} → מוסיפים קרדיט (כמה דולרים מספיקים לחודשים). אין צורך להחליף מפתח.` : `לבדוק את המפתח \`${ENGINES[e].envKey}\` ואת החשבון אצל הספק (${BILLING[e]}).`} אחרי התיקון המנוע יחזור לבד בריצה של החודש הבא. מי שלא רוצה לחכות: GitHub → Actions → geo-monitor → Run workflow עם force=true (מריץ את כל המנועים מחדש, עלות של כמה דולרים).`;
}).join("\n\n");
const statusLine = o.runs === 0
  ? "⚠️ לא התקבלו תשובות — בדוק מפתחות ושגיאות."
  : `AI Lab הוזכר ב-**${o.mentionedRuns} מתוך ${o.runs}** תשובות (**${pct(o.mentionRate)}**) · ב-**${o.questionsWith} מתוך ${o.questionsTotal}** שאלות · האתר שלנו צוטט כמקור ב-${o.citedRuns} תשובות · מגמה: **${trendLine}**`;

const report = `# דוח GEO חודשי — ${MONTH}${prev ? "" : " (קו בסיס)"}

_האם ${ENGINE_ORDER.filter(e => !isDisabled(e)).map(shortName).join(", ").replace(/, ([^,]+)$/, " ו-$1")} ממליצים על ${IS_PRO ? "AI Lab Pro" : "AI Lab"} כש${AUD} שואלים בעברית? נוצר אוטומטית ב-${TODAY_IL}. ${questions.length} שאלות × ${RUNS} ריצות בכל מנוע, עם חיפוש ברשת מופעל._

## שורת מצב
${statusLine}
${summary.stoppedForBudget ? `\n⚠️ **הריצה נעצרה באמצע** כי העלות המשוערת עברה את התקציב ($${BUDGET}). חלק מהשאלות לא נבדקו בכל המנועים.\n` : ""}
מנועים שנבדקו: ${measured.map(e => ENGINES[e].label).join(", ") || "אין"}. ${notMeasuredLine ? notMeasuredLine + " " : ""}${missingKeys.length ? `**לא נבדקו (חסר מפתח API): ${missingKeys.map(e => ENGINES[e].label).join(", ")}** — הוראות השגה בסוף הדוח.` : notMeasuredLine ? "" : disabledEngines.length ? "כל המנועים הפעילים נבדקו." : "כל 5 המנועים נבדקו."}${disabledEngines.map(e => ` ${shortName(e)}: ${DISABLED[e]}.`).join("")}${skippedByFilter.length ? ` (דולגו ידנית בריצה הזו: ${skippedByFilter.map(e => ENGINES[e].label).join(", ")})` : ""}

## ציון לפי מנוע
| מנוע | מודל | תשובות עם AI Lab | שאלות עם AI Lab | מיקום ממוצע* | האתר שלנו צוטט | מגמה | מצב · עלות |
|---|---|---|---|---|---|---|---|
${engineRows}

_*מיקום = באיזה מקום AI Lab הוזכר מבין העסקים שבתשובה (1 = ראשון). "האתר שלנו צוטט" = ai-lab.co.il הופיע כמקור מצוטט, גם אם השם לא נכתב._

## לפי שאלה
${measured.length ? `| שאלה | ${measured.map(shortName).join(" | ")} |
|---|${measured.map(() => "---").join("|")}|
${questions.map(q => `| ${qLabel(q.id)} | ${measured.map(e => cell(e, q.id)).join(" | ")} |`).join("\n")}` : "אף מנוע לא נמדד החודש."}

## המתחרים המובילים (מי מופיע במקומנו)
| מתחרה | בכמה תשובות | מתוכן לפנינו* | באילו שאלות (מספר) | באילו מנועים |
|---|---|---|---|---|
${compRows}

_*"לפנינו" = המתחרה נכתב בתשובה לפני AI Lab, או ש-AI Lab לא הוזכר בה בכלל._
${discRows ? `
### עסקים ודומיינים נוספים שזוהו (לא ברשימת המתחרים הידועים — לשקול להוסיף ל-competitors.json)
| שם / דומיין | בכמה תשובות | באילו שאלות |
|---|---|---|
${discRows}` : ""}

## המקורות שצוטטו
| סוג מקור | כמה ציטוטים | דומיינים בולטים |
|---|---|---|
${srcRows}
${ourPagesRows ? `\n**עמודים שלנו שצוטטו:**\n${ourPagesRows}` : "\n**שום עמוד שלנו לא צוטט החודש.**"}

## 3 המלצות קונקרטיות${recsLLM ? "" : " (ניסוח אוטומטי — Claude לא היה זמין)"}
${recsText}

## דיוק: מה ה-AI אומר עלינו
${accuracyText}

## איך נראית תשובה (דוגמה אחת לכל מנוע שנמדד)
${examples || "(אין תשובות להציג)"}
${failedHowto ? `\n## מנועים שלא נמדדו בגלל שגיאת API — מה עושים (למאיר)\n${failedHowto}\n` : ""}
${missingKeys.length ? `## מפתחות חסרים — איך משיגים (למאיר, צעד-צעד)
כל מפתח שתוסיף יצטרף אוטומטית לריצה של החודש הבא. אחרי \`gh secret set\` אפשר גם להריץ מיד: GitHub → ריפו ai-lab → Actions → geo-monitor → Run workflow.

${missingKeys.map(e => KEY_HOWTO[e]).join("\n\n")}
` : ""}
## עלות הריצה
עלות משוערת כוללת: **$${summary.totalCost.toFixed(2)}** (תקרה: $${BUDGET}). ${runnable.map(e => `${ENGINES[e].label.split(" ")[0]}: $${summary.engines[e].cost.toFixed(2)}`).join(" · ")}${recsLLM ? " · המלצות + שופט: כלול" : ""}${accuracy.status === "ok" && !REPLAY ? " · בדיקת דיוק: כלול" : ""}.

---
_איך זה עובד: הסקריפט \`agent/geo/geo-monitor.mjs\` שואל כל מנוע דרך ה-API הרשמי שלו עם חיפוש ברשת, 3 פעמים לכל שאלה (התשובות משתנות), ובודק בטקסט ובציטוטים אם "AI Lab" / ai-lab.co.il מופיעים, באיזה מיקום, ומי המתחרים (רשימה ב-\`agent/geo/competitors.json\` + גילוי דומיינים ישראליים). סעיף "דיוק" משווה את מה שנאמר עלינו ל-llms.txt שבאתר ביום הריצה, וכל ציטוט בו נבדק בקוד מול התשובה השמורה. תשובות גולמיות: \`agent/geo/results/${MONTH}/\`. רץ אוטומטית ב-1 לכל חודש ב-09:00 (GitHub Actions: geo-monitor); החודש הבא יחושב מול הדוח הזה._
`;

const reportPath = path.join(REPORTS_DIR, `דוח-GEO${IS_PRO ? "-Pro" : ""}-${MONTH}.md`);
writeFile(reportPath, report);
writeFile(path.join(HERE, `latest${SFX}.json`), JSON.stringify({ month: MONTH, measuredEngines: measured, failedEngines, report: path.relative(REPO, reportPath), summary: path.relative(REPO, path.join(RESULTS_DIR, "summary.json")), generatedAt: summary.generatedAt, mentionRate: o.mentionRate, totalCost: summary.totalCost, missingKeys }, null, 2));
if (process.env.GEO_COPY_DIR && !REPLAY) { try { fs.copyFileSync(reportPath, path.join(process.env.GEO_COPY_DIR, `דוח-GEO${IS_PRO ? "-Pro" : ""}-${MONTH}.md`)); log("הועתק ל-", process.env.GEO_COPY_DIR); } catch (e) { log("העתקה נכשלה:", e.message); } }
log(`סיום · ציון ${pct(o.mentionRate)} · עלות $${summary.totalCost.toFixed(2)} · דוח: ${reportPath}`);
console.log(report);
