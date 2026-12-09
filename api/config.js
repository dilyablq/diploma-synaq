// Отдаёт странице адрес проекта Supabase и его публичный (anon) ключ из переменных
// окружения хостинга. Anon-ключ по замыслу Supabase публичный: данные защищают правила
// доступа (Row Level Security) в базе, см. supabase/schema.sql.
//
// Переменные окружения (Render → сервис → Environment; на Vercel — Settings → Environment Variables):
//   SUPABASE_URL       — адрес проекта, например https://abcd1234.supabase.co
//   SUPABASE_ANON_KEY  — публичный ключ (Project Settings → API → anon public)

export function GET() {
  const supabaseUrl = process.env.SUPABASE_URL || "";
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || "";
  if (!supabaseUrl || !supabaseAnonKey) {
    return Response.json(
      { error: "На сервере не заданы SUPABASE_URL и SUPABASE_ANON_KEY" },
      { status: 500 }
    );
  }
  return Response.json(
    { supabaseUrl, supabaseAnonKey },
    { headers: { "Cache-Control": "public, max-age=300" } }
  );
}
