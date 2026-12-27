-- 문자 보내기 — 학원앱(attendance-report)에 더하는 표 3개
-- 학원앱에 넣을 때는 이 파일을 sql/migrate_sms.sql 로 옮겨 Supabase SQL Editor 에서 한 번 실행한다.
-- 학생 명단은 학원앱의 students 표를 그대로 읽는다 (새로 만들지 않는다).
-- 접근: 학원앱의 다른 표와 같이 서버(api/sms.js)만 service_role 열쇠로 읽고 쓴다.
--       RLS 를 켜고 정책을 두지 않아 브라우저에서 직접 읽을 수 없게 한다.
-- 시간은 timestamptz(UTC). "오늘"이 필요하면 (now() at time zone 'Asia/Seoul')::date 를 쓴다.

-- 저장한 글 (학원 공용)
create table if not exists sms_templates (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  body       text not null,
  starred    boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sms_templates_order on sms_templates (starred desc, updated_at desc);

-- 보내기 한 번 (받는 사람 여러 명)
create table if not exists sms_messages (
  id           uuid primary key default gen_random_uuid(),
  sent_by      text not null default '',          -- 보낸 선생님 이름 (학원앱에 직원 표가 없어 글자로 둔다)
  sender_phone text not null,                     -- 보낼 때의 발신번호 (SOLAPI_SENDER)
  body         text not null,                     -- 학생 정보를 넣기 전의 글
  is_ad        boolean not null default false,
  image_id     text,                              -- 솔라피에 올린 사진 번호 (MMS)
  kakao_template_id text,                         -- 알림톡으로 보냈으면 그 틀의 ID (문자면 비움)
  kakao_disable_sms boolean not null default false, -- true 면 카톡이 안 가도 문자로 대신 보내지 않음
  send_mode    text not null check (send_mode in ('direct','reserve')),
  scheduled_at timestamptz,
  status       text not null default 'pending'
    check (status in ('pending','scheduled','done','cancelled','failed')),
  group_id     text,                              -- 솔라피가 준 묶음 번호 (예약 취소·결과 확인에 쓴다)
  request_key  text not null unique,              -- 보내기 버튼을 두 번 눌러도 한 번만 나가게
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint sms_reserve_needs_time check (send_mode = 'direct' or scheduled_at is not null)
);
create index if not exists sms_messages_created on sms_messages (created_at desc);
create index if not exists sms_messages_status on sms_messages (status, scheduled_at);
create index if not exists sms_messages_group on sms_messages (group_id);

-- 받는 사람 한 명당 한 줄 (보낸 내역 화면의 한 줄)
create table if not exists sms_message_recipients (
  id            uuid primary key default gen_random_uuid(),
  message_id    uuid not null references sms_messages(id) on delete cascade,
  target_type   text not null check (target_type in ('guardian','student','manual')),
  student_id    uuid references students(id) on delete set null,  -- 학생을 지워도 내역은 남는다
  display_label text not null,                    -- 보낼 때의 이름표 ("김샘플 · 보호자")
  phone         text not null,                    -- 숫자만
  rendered_body text not null,                    -- 학생 정보를 넣은 실제 글
  msg_type      text not null check (msg_type in ('SMS','LMS','MMS','ATA')),   -- ATA = 카톡 알림톡
  kakao_vars    jsonb,                             -- 알림톡 틀의 #{칸} 에 넣은 값
  byte_len      integer not null check (byte_len >= 0),
  status        text not null default 'pending'
    check (status in ('pending','scheduled','sent','failed','cancelled')),
  fail_reason   text,
  provider_id   text unique,                      -- 솔라피의 문자 번호. 결과를 두 번 받아도 같은 줄만 고친다
  sent_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists sms_rcpt_message on sms_message_recipients (message_id);
create index if not exists sms_rcpt_student on sms_message_recipients (student_id);
create index if not exists sms_rcpt_status on sms_message_recipients (status);
create index if not exists sms_rcpt_created on sms_message_recipients (created_at desc);

alter table sms_templates enable row level security;
alter table sms_messages enable row level security;
alter table sms_message_recipients enable row level security;

-- 학생 본인 번호 — 문자 보내기에서 학부모 번호와 따로 고를 수 있게 (학부모 번호는 phone 그대로)
alter table students add column if not exists student_phone text;
alter table sms_message_recipients drop constraint if exists sms_message_recipients_target_type_check;
alter table sms_message_recipients add constraint sms_message_recipients_target_type_check check (target_type in ('guardian','student','manual'));
