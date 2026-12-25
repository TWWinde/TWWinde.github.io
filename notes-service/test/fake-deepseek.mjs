// In-process stand-in for DeepSeek's chat completions endpoint (no network, no key). Test/dev only.
// Intercepts fetch() calls to FAKE_DEEPSEEK_URL; everything else goes to the previous fetch.
export const FAKE_DEEPSEEK_URL = "https://fake-deepseek.test";

/* Chat completion response in DeepSeek's (OpenAI-style) format. */
export function completion(content, { finish = "stop" } = {}) {
  return new Response(
    JSON.stringify({
      id: "fake-" + Math.random().toString(36).slice(2),
      object: "chat.completion",
      model: "deepseek-flash",
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: finish }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

/* The JSON object of the user message (the part after the first line). */
export function userPayload(body) {
  const user = (body.messages || []).find((m) => m.role === "user");
  const text = user ? user.content : "";
  return JSON.parse(text.slice(text.indexOf("\n") + 1));
}

/* Canned, but input-dependent answers for the dev server: 哪里 -> acceptable, everything else wrong;
   explain -> a fixed, plausible explanation. */
export function cannedReply(body) {
  if (isChat(body)) return chatReply(body);
  const u = userPayload(body);
  if (Object.hasOwn(u, "learner_answer")) {
    const a = String(u.learner_answer);
    if (a.includes("哪里")) {
      const better = u.reference.chinese.replace(/哪儿/g, "哪里");
      return {
        verdict: "acceptable",
        feedback: "Richtig – nur anders formuliert. 哪里 (nǎli) ist die im Süden und in der Schrift übliche Form von 哪儿 (nǎr). (Testantwort der Fake-KI)",
        better: better.includes("哪里") ? better : a,
        betterPy: u.reference.pinyin.replace(/nǎr/g, "nǎli"),
      };
    }
    return {
      verdict: "wrong",
      feedback: "Das passt noch nicht ganz: Vergleichen Sie Ihre Antwort Zeichen für Zeichen mit der Lösung. (Testantwort der Fake-KI)",
      better: u.reference.chinese,
      betterPy: u.reference.pinyin,
    };
  }
  return {
    summary: `„${u.german}“ ist ein kurzer, fester Satz, den Sie in dieser Situation so verwenden können. (Testantwort der Fake-KI)`,
    points: [
      "Die Wortstellung ist wie im Deutschen meist Subjekt – Verb – Objekt; Zeitangaben stehen vor dem Verb.",
      "Chinesische Verben werden nicht konjugiert: 是 (shì) bleibt 是, egal wer spricht.",
      "Fragen bildet man oft einfach mit 吗 (ma) am Satzende, ohne die Wortstellung zu ändern.",
    ],
    examples: [
      { zh: "你好吗？", py: "Nǐ hǎo ma?", de: "Wie geht es dir?" },
      { zh: "我很好。", py: "Wǒ hěn hǎo.", de: "Mir geht es gut." },
    ],
  };
}

/* ---- role-play conversation (/hanyu/ai/chat) ---- */
const MATERIAL_MARK = "Scenario material (JSON):\n";
export function isChat(body) {
  const sys = (body.messages || [])[0];
  return !!sys && sys.role === "system" && String(sys.content).includes(MATERIAL_MARK);
}
/* The scenario material in the system message, and the learner turns ({ task, learner_message }). */
export function chatPayload(body) {
  const sys = body.messages[0].content;
  const material = JSON.parse(sys.slice(sys.indexOf(MATERIAL_MARK) + MATERIAL_MARK.length));
  const learner = body.messages
    .slice(2)
    .filter((m) => m.role === "user")
    .map((m) => JSON.parse(m.content.slice(m.content.indexOf("\n") + 1)));
  return { material, learner };
}
const strip = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
const GERMAN = /\b(ich|bitte|danke|möchte|moechte|hallo|und|ist|nicht|eine?|der|die|das|was|wie|wo|ja|nein|sie|wir|haben|gerne?)\b|[äöß]/i;
const REPLIES = [
  { zh: "好的。还要别的吗？", py: "Hǎo de. Hái yào bié de ma?", de: "Gut. Noch etwas?" },
  { zh: "没问题，请稍等。", py: "Méi wèntí, qǐng shāo děng.", de: "Kein Problem, einen Moment bitte." },
  { zh: "可以。还有吗？", py: "Kěyǐ. Hái yǒu ma?", de: "Gern. Sonst noch etwas?" },
];
const FAKE = " (Testantwort der Fake-KI)";

/* Scripted, input-dependent conversation for the dev server:
   start -> scene + task + opening line; German (Latin letters, not pinyin-like) -> ok false, "auf Chinesisch";
   是很 / 是好 -> ok false with a correction; a single character -> not understood; 谢谢 / xiexie or the
   third learner turn -> done; anything else -> ok, a varying reply and two hints from the scenario's phrases. */
export function chatReply(body) {
  const { material, learner } = chatPayload(body);
  const phrases = material.phrases || [];
  const hintsAt = (k) => (phrases.length ? [phrases[(2 * k) % phrases.length], phrases[(2 * k + 1) % phrases.length]] : [])
    .filter((p, i, a) => a.indexOf(p) === i)
    .map((p) => ({ zh: p.zh, py: p.py, de: p.de }));
  if (!learner.length) {
    return {
      scene: `Sie sind in der Situation „${material.situation}“; ich spiele Ihr Gegenüber.${FAKE}`,
      task: "Begrüßen Sie mich, sagen Sie einen Satz aus dieser Situation und bedanken Sie sich zum Schluss.",
      reply: { zh: "你好！有什么事吗？", py: "Nǐ hǎo! Yǒu shénme shì ma?", de: "Hallo! Was gibt es?" },
      feedback: null,
      hints: hintsAt(0),
      done: false,
    };
  }
  const n = learner.length;
  const msg = String(learner[n - 1].learner_message);
  const cjk = /[\u3400-\u9fff]/.test(msg);
  const out = (reply, feedback, done = false) => ({ scene: "", task: "", reply, feedback, hints: done ? [] : hintsAt(n), done });
  if (!cjk && GERMAN.test(msg)) {
    return out({ zh: "请说中文。", py: "Qǐng shuō Zhōngwén.", de: "Bitte sprechen Sie Chinesisch." },
      { ok: false, note: "Bitte antworten Sie auf Chinesisch – in Schriftzeichen oder in Pinyin." + FAKE, better: "", betterPy: "" });
  }
  if (cjk && /是(很|好)/.test(msg)) {
    return out({ zh: "哦，你很好。", py: "Ò, nǐ hěn hǎo.", de: "Ah, es geht Ihnen gut." },
      { ok: false, note: "Vor einem Adjektiv steht kein 是 (shì): 我很好 (wǒ hěn hǎo), nicht 我是很好." + FAKE, better: msg.replace(/是(?=很|好)/g, ""), betterPy: "" });
  }
  if (cjk && msg.replace(/[^\u3400-\u9fff]/g, "").length < 2) {
    return out({ zh: "对不起，我没听懂。", py: "Duìbuqǐ, wǒ méi tīngdǒng.", de: "Entschuldigung, das habe ich nicht verstanden." },
      { ok: false, note: "Ein einzelnes Zeichen ist hier schwer zu verstehen – bitte antworten Sie mit einem ganzen Satz." + FAKE, better: "", betterPy: "" });
  }
  // the learner's sentence in characters: as typed, or the phrase whose pinyin they typed
  let better = cjk ? msg : "";
  let betterPy = "";
  if (!cjk) {
    const hit = phrases.find((p) => strip(p.py) === strip(msg)) || (strip(msg) === "xiexie" ? { zh: "谢谢！", py: "Xièxie!" } : null);
    if (hit) [better, betterPy] = [hit.zh, hit.py];
  }
  const tonesMissing = !cjk && !/[\u0300-\u036f1-5]/.test(msg.normalize("NFD"));
  const fb = { ok: true, note: tonesMissing ? "Gut verständlich – Töne dürfen Sie hier weglassen." + FAKE : "", better, betterPy };
  if (msg.includes("谢谢") || strip(msg).includes("xiexie") || n >= 3) {
    return out({ zh: "不客气，再见！", py: "Bú kèqi, zàijiàn!", de: "Gern geschehen, auf Wiedersehen!" }, fb, true);
  }
  return out(REPLIES[(n - 1) % REPLIES.length], fb);
}

/* handler(body, init) -> Response | object (sent as completion JSON) | "hang" (never answers, honours
   the abort signal). Default: cannedReply. Returns { calls, handler(set) }. */
export function installFakeDeepSeek(handler = cannedReply) {
  const prev = globalThis.fetch;
  const state = { calls: [], handler };
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    if (!url.startsWith(FAKE_DEEPSEEK_URL + "/")) return prev(input, init);
    const body = JSON.parse(init.body);
    state.calls.push({ url, headers: new Headers(init.headers), body, raw: init.body });
    if (url !== FAKE_DEEPSEEK_URL + "/chat/completions") return new Response("{}", { status: 404 });
    const out = await state.handler(body, init);
    if (out === "hang") {
      return new Promise((_, reject) => {
        const sig = init.signal;
        const fail = () => reject(sig.reason || new DOMException("aborted", "AbortError"));
        if (sig) sig.aborted ? fail() : sig.addEventListener("abort", fail);
      });
    }
    if (out instanceof Response) return out;
    return completion(typeof out === "string" ? out : JSON.stringify(out));
  };
  return state;
}
