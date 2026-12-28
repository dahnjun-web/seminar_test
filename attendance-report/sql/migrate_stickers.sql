-- ============================================================
-- [마이그레이션] 초등반 숙제 자동 정리 + 칭찬스티커 통장 (2026-12-29)
--
--   Supabase → SQL Editor 에 **이 파일만** 붙여넣고 Run 하세요. (setup.sql 재실행 금지)
--   여러 번 돌려도 안전하고, 기존 학생·과제·리포트는 바뀌지 않습니다.
-- ============================================================

-- 초등 숙제 반 (Dream / Bridge). 비어 있으면 스티커 통장을 쓰지 않는 학생
alter table students add column if not exists homework_class text;
-- 앱을 쓰기 전에 종이 통장에 이미 모은 장수
alter table students add column if not exists sticker_start int not null default 0;

-- 클래스카드 쪽지에서 온 과제 표시 (어느 쪽지인지). 선생님이 낸 과제는 빈값
alter table tasks add column if not exists source_key text;
create index if not exists tasks_source_key_idx on tasks (source_key);

-- 이미 읽은 쪽지 — 선생님이 지운 과제가 다음 번에 다시 생기지 않게
create table if not exists homework_imports (
  key        text primary key,
  class_name text not null,
  date       date not null,
  created_at timestamptz not null default now()
);

-- 승인된 스티커만 들어갑니다. 하루에 종류마다 한 장
create table if not exists stickers (
  id         uuid primary key default gen_random_uuid(),
  student_id uuid not null references students(id) on delete cascade,
  date       date not null,                 -- 숙제를 내준 날 (단어시험은 시험 본 날)
  kind       text not null check (kind in ('homework','classcard','vocab')),
  created_at timestamptz not null default now(),
  unique (student_id, date, kind)
);

-- 모든 접근은 서버(api/*.js)만 → RLS on, 공개정책 없음
alter table homework_imports enable row level security;
alter table stickers         enable row level security;
grant all privileges on homework_imports, stickers to service_role;
