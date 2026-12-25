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
