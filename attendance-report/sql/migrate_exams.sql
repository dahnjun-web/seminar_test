-- ============================================================
-- 마이그레이션: OMR 시험 (exams · exam_submissions)
--
-- ⚠️ 이미 학생 데이터가 들어 있는 DB 라면 setup.sql 을 다시 돌리지 말고
--    **이 파일만** Supabase → SQL Editor 에 붙여넣고 Run 하세요.
--    (처음 설치하시는 분은 setup.sql 에 이미 포함돼 있어 이 파일이 필요 없습니다.)
--
-- 모든 문장이 IF NOT EXISTS 라 여러 번 돌려도 안전합니다. 기존 표는 건드리지 않습니다.
-- ============================================================

-- ── 시험 (선생님이 만든다 · exams.html) ───────────────────
create table if not exists exams (
  id             uuid primary key default gen_random_uuid(),
  title          text not null,                       -- 시험 이름 (예: 고1 9월 모의고사)
  num_questions  int  not null check (num_questions between 1 and 100),
  num_choices    int  not null default 5 check (num_choices between 2 and 5),
  answers        jsonb not null default '[]'::jsonb,  -- 정답표 [3,1,4,…] (1부터 · 0 = 아직 안 넣음)
  points         jsonb not null default '[]'::jsonb,  -- 문항별 배점. 비우면 100점 만점으로 고르게
  status         text not null default '준비' check (status in ('준비','진행','마감')),
  show_answers   boolean not null default false,      -- 낸 학생에게 정답 번호까지 보여줄지
  target_teacher text,                                -- 이 선생님 학생에게만 (비우면 전체)
  created_at     timestamptz not null default now()
);

-- ── 낸 답 (학생이 폰으로 내거나, 종이 답안을 선생님이 넣는다) ──
create table if not exists exam_submissions (
  id           uuid primary key default gen_random_uuid(),
  exam_id      uuid not null references exams(id) on delete cascade,
  student_id   uuid not null references students(id) on delete cascade,
  answers      jsonb not null default '[]'::jsonb,    -- 고른 번호 [3,0,4,…] (0 = 안 고름)
  correct      int  not null default 0,               -- 맞은 문항 수
  score        numeric(6,1) not null default 0,       -- 점수
  source       text not null default '학생',           -- 학생 / 선생님 / 사진
  submitted_at timestamptz not null default now(),
  unique (exam_id, student_id)                        -- 한 시험에 한 번
);

create index if not exists exam_submissions_exam_idx    on exam_submissions (exam_id);
create index if not exists exam_submissions_student_idx on exam_submissions (student_id);

-- 모든 접근은 서버(api/*.js)가 service_role 키로 처리 → RLS on, 공개정책 없음(안전).
alter table exams            enable row level security;
alter table exam_submissions enable row level security;

-- ★ service_role 권한 (빠지면 42501 permission denied 로 전부 막힙니다)
grant usage on schema public to service_role;
grant all privileges on all tables    in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;

-- ── 2026-12-26 추가: 서술형 문항 (이름표 · 모범답안 · 답안지 줄 수) ──
--    [{"label":"서답형 1","answer":"모범답안","lines":0}, …]  ·  자동 채점하지 않고, 종이 답안지의 서술형 칸과 정답지에 씁니다.
alter table exams add column if not exists written jsonb not null default '[]'::jsonb;

-- ── 2026-12-26 추가: 서술형 점수 (학생별) ──
--    [{"label":"서답형 1","score":4.5,"text":"학생이 쓴 글","note":"감점 이유","graded":true}, …]
--    exams.written 의 각 문항에는 "points"(배점)가 붙습니다 — jsonb 라 칸을 더 만들지 않습니다.
alter table exam_submissions add column if not exists written jsonb not null default '[]'::jsonb;

-- ── 2026-12-26 추가: 문항 분석 (유형 · 난이도 · 출제 포인트) — 학생앱의 시험지 분석·결과 분석에 씁니다 ──
--    [{"kind":"빈칸","level":"중","point":"글의 흐름에 맞는 연결어"}, …]  (객관식 문항 수만큼 · 없으면 빈 배열)
alter table exams add column if not exists analysis jsonb not null default '[]'::jsonb;
