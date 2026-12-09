// Серверная функция (адрес /api/llm), работает на Render через server.js и на Vercel. Принимает запрос только от вошедшего
// пользователя (проверяет его токен в Supabase), отправляет текст языковой модели и
// возвращает ответ в виде JSON. Ключ модели хранится на сервере и посетителям не виден.
//
// Переменные окружения (Render → сервис → Environment; на Vercel — Settings → Environment Variables):
//   LLM_API_KEY        — обязательно, ключ модели (Groq: console.groq.com → API Keys)
//   SUPABASE_URL       — обязательно, адрес проекта Supabase
//   SUPABASE_ANON_KEY  — обязательно, публичный ключ Supabase
//   LLM_BASE_URL       — необязательно, по умолчанию Groq: https://api.groq.com/openai/v1
//   LLM_MODEL          — необязательно, по умолчанию openai/gpt-oss-120b (открытая модель,
//                        доступна на бесплатном тарифе Groq)
//   LLM_REASONING      — необязательно, глубина рассуждений для gpt-oss: low (по умолчанию),
//                        medium или high. Чем выше, тем медленнее и больше токенов.

const MAX_PROMPT = 30000;

async function userFromToken(token) {
  const url = process.env.SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY;
  if (!url || !anon || !token) return null;
  try {
    const r = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: anon, Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return null;
    const u = await r.json();
    return u && u.id ? u : null;
  } catch {
    return null;
  }
}

export function GET() {
  return Response.json({ error: "Нужен POST-запрос" }, { status: 405 });
}

export async function POST(req) {
  const key = process.env.LLM_API_KEY;
  const base = process.env.LLM_BASE_URL || "https://api.groq.com/openai/v1";
  const model = process.env.LLM_MODEL || "openai/gpt-oss-120b";
  const reasoning = ["low", "medium", "high"].includes(process.env.LLM_REASONING) ? process.env.LLM_REASONING : "low";
  if (!key) {
    return Response.json({ error: "server_no_key" }, { status: 500 });
  }

  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const user = await userFromToken(token);
  if (!user) {
    return Response.json({ error: "auth_required" }, { status: 401 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const prompt = body && body.prompt;
  if (!prompt || typeof prompt !== "string" || prompt.length > MAX_PROMPT) {
    return Response.json({ error: "bad_prompt" }, { status: 400 });
  }
  let temperature = Number(body.temperature);
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1.2) temperature = 0.7;

  let r;
  try {
    r = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
        ...(model.includes("gpt-oss") ? { reasoning_effort: reasoning, include_reasoning: false } : {}),
      }),
    });
  } catch {
    return Response.json({ error: "model_unreachable" }, { status: 502 });
  }

  if (!r.ok) {
    const detail = await r.text().catch(() => "");
    const code = r.status === 429 ? "rate_limited" : "model_error";
    return Response.json({ error: code, status: r.status, detail: detail.slice(0, 300) }, { status: 502 });
  }

  const data = await r.json().catch(() => null);
  const text = data?.choices?.[0]?.message?.content || "";
  try {
    const m = text.match(/\{[\s\S]*\}/);
    return Response.json({ json: JSON.parse(m ? m[0] : text), model });
  } catch {
    return Response.json({ error: "bad_json" }, { status: 502 });
  }
}
