-- Схема базы данных для прототипа.
-- Выполнить один раз: Supabase → SQL Editor → New query → вставить весь файл → Run.
-- Каждый пользователь видит и меняет только свои проекты и записи (Row Level Security).

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default '',
  lang text not null default 'ru',
  synthetic boolean not null default false,
  case_label text not null default '',
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists projects_user_idx on public.projects (user_id, updated_at desc);
create index if not exists events_project_idx on public.events (project_id, created_at);

-- Доступ к таблицам для вошедших пользователей. В новых проектах Supabase таблицы,
-- созданные через SQL, не открываются автоматически, без этого будет ошибка
-- «permission denied for table projects». Что именно можно читать и менять, решают
-- правила Row Level Security ниже.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.projects, public.events to authenticated;
grant usage, select on all sequences in schema public to authenticated;

alter table public.projects enable row level security;
alter table public.events enable row level security;

drop policy if exists "own projects select" on public.projects;
drop policy if exists "own projects insert" on public.projects;
drop policy if exists "own projects update" on public.projects;
drop policy if exists "own projects delete" on public.projects;
create policy "own projects select" on public.projects for select using (auth.uid() = user_id);
create policy "own projects insert" on public.projects for insert with check (auth.uid() = user_id);
create policy "own projects update" on public.projects for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own projects delete" on public.projects for delete using (auth.uid() = user_id);

drop policy if exists "own events select" on public.events;
drop policy if exists "own events insert" on public.events;
drop policy if exists "own events delete" on public.events;
create policy "own events select" on public.events for select using (auth.uid() = user_id);
create policy "own events insert" on public.events for insert with check (
  auth.uid() = user_id
  and exists (select 1 from public.projects p where p.id = project_id and p.user_id = auth.uid())
);
create policy "own events delete" on public.events for delete using (auth.uid() = user_id);
