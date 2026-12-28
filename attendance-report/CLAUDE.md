# 올인원 학원 시스템 — Claude 작업 가이드 (초보 수강생용)

실사용 학원 운영 시스템의 핵심 3기능(데일리 리포트·출석 현황판·월말평가서)에 **학생앱·선생님앱**까지 Vercel로 옮긴 실습 템플릿입니다.
학생DB·교재DB는 2차 세미나(앱스크립트) 학생 배포 템플릿 구조를 따릅니다. 수강생이 Claude에게 말로 시켜서 고칩니다.
(정적 HTML은 리포지토리 루트에 있고 Vercel Root Directory = attendance-report 입니다. `public/` 아님.)

## 이 앱이 하는 일 (핵심 3기능)
- **데일리 리포트** `daily.html` — 오늘 등원을 판단해 다음 진도를 적용한 리포트를 생성 → 진도·태도·과제·단어테스트 작성(자동 저장) → 📨 학부모 카톡 발송
- **출석 현황판** `board.html` — 등원·곧 하원·하원·미등원 실시간, 미등원 알림톡(수동). **하원 버튼 없음** — 등원+수업시간이 지나면 자동으로 하원
- **월말평가서** `report.html`+`api/report.js` — 통계 집계 + Claude로 평가서 생성 → 학부모는 토큰 링크(`parent.html`)로 열람
- **선생님앱** `teacher.html` — 내 담당 학생만 현황판 + 과제 내주기(오늘 진도로 자동 채우기) + 체크 현황
- **학생앱** `student.html`+`api/student.js` — 학생이 폰으로 로그인(학생ID+출결PIN) → 오늘 과제 체크 · 내 진도 · 최근 수업기록 · 월말평가서
- **학생 카드** `student_card.html`+`api/attendance.js`(`student-history`) — 한 학생의 지난 진도·테스트·과제를 1주/1달/3달로 (과목별 흐름 + 날짜별 표)
- (받침) 키오스크 PIN 등원(등원 전용 · 하원은 안 찍음 · **PIN 은 겹쳐도 됨** — 같은 PIN 이 여럿이면 이름 고르기) / 교재 목차 → 진도 자동 전환 / 새벽 cron 행 생성

- **OMR 시험** `exams.html`(선생님)+`omr.html`(인쇄용 답안지)+`student.html` 의 OMR 화면 — 시험지는 종이로 풀고 답만 폰에 표시해 내면 바로 채점됩니다.
  선생님 API 는 `api/exam.js`, 학생 쪽은 `api/student.js` 의 `exams`·`exam-submit`·`exam-result`. **채점 규칙은 `lib/exam.js` 한 곳.**
  표는 `exams`·`exam_submissions` (`sql/migrate_exams.sql`). 정답표는 **답을 내기 전에는 학생에게 내려주지 않고**, 낸 뒤에도 「정답 공개」를 켠 시험만 보여 줍니다.
  한 시험은 한 번만 냅니다 (다시 보게 하려면 선생님이 결과 화면에서 그 학생의 답을 지움). 종이 OMR 로 본 학생은 결과 화면의 「답 넣기」로 넣습니다.
  **시험지 사진으로 만들기**: `exams.html` 에서 사진을 올리면 `api/exam-scan.js`→`lib/scan.js` 가 장마다 Claude(`SCAN_MODEL`)에게 보여 문항 수와 정답 초안을 채웁니다.
  정답표 사진이면 그대로 읽고, 문제지면 AI가 풉니다. **AI가 푼 정답은 틀릴 수 있어서** 초안만 채우고 저장·열기는 선생님이 합니다. 사진은 저장하지 않습니다. 장당 API 요금이 듭니다.
  **서술형**: `exams.written` 에 `[{label, answer, lines}]` (2026-12-26, `sql/migrate_exams.sql` 맨 아래 한 줄). 종이 답안지(`omr.html`)의 서술형 칸과 정답지(`omr.html?key=1`)에 씁니다. 모범답안은 학생 API·`sheet` 응답에 **내려주지 않습니다**. 사진은 `exams.html` 의 `shots` 에 쌓여 한 장씩 여러 번 올려도 합쳐집니다.
  **서술형 배점·점수**: 서술형마다 `points`(배점). 객관식 배점을 따로 안 넣으면 만점 100 = 서술형 배점 합 + 객관식(나머지를 고르게). 학생별 점수는 `exam_submissions.written` (`[{label, score, text, note, graded}]`), 넣는 곳은 결과 화면의 점수 칸 → `submit-for`·`set-written`. 계산은 `lib/exam.js` 의 `grade(exam, answers, written)`.
  **종이 답안지 사진 채점**: 결과 화면의 「📷 사진」. 객관식은 `omr-read.js` 가 **브라우저 안에서** 읽습니다(AI·요금 없음): 네 모서리 검은 네모로 사진을 펴고 칸의 어두운 정도를 잽니다. 칸 위치는 `omr.html` 을 숨겨 띄워 재 오므로 답안지 모양을 바꿔도 따로 고칠 곳이 없습니다. 맨 위 검은 띠(`.code`)는 시험 표식 — 다른 시험·옛 답안지를 걸러 냅니다. **`.mark`·`.code`·`.row i`·`.col .th` 클래스 이름을 바꾸면 사진 채점이 깨집니다.**
  서술형은 같은 사진을 `api/exam-scan.js` 의 `written` → `lib/scan.js` `gradeWritten()` 이 Claude 에게 보여 쓴 글과 점수를 **제안**받습니다(학생당 1회 요금). 제안은 칸에만 채우고, **선생님이 확인해 저장해야** 점수가 됩니다 — 자동 저장으로 바꾸지 말 것. 채점 지침은 `gradeGuideline()`.
  **학생이 직접 찍어 내기**: 학생앱 OMR 화면의 「📷 종이 답안지 찍어서 채우기」 — `omr-read.js` 가 폰 안에서 칠한 번호를 읽어 칸에 채우고, 학생이 확인한 뒤 「답안 내기」. 배점 있는 서술형이 있으면 사진을 같이 보내 `api/student.js` 가 `gradeWritten()` 으로 **가채점**(`ai: true`)합니다. 선생님이 결과 화면에서 「서술형 저장」을 누르면 확정(`graded: true`)됩니다. AI 가 실패해도 객관식은 채점해 저장합니다.
  **분석**: 사진으로 시험을 만들 때 문항마다 유형·난이도·출제 포인트가 `exams.analysis` (`[{kind, level, point}]`)에 들어갑니다. 유형 목록은 `lib/exam.js` 의 `KINDS`. 학생앱 결과 화면이 유형별 정답률 · 틀린 문항 · 시험지 분석 · 반 평균을 보여 줍니다(`examOverview`·`resultAnalysis`). **반 통계는 응시 `MIN_CLASS`(3)명 이상일 때만** 내려줍니다 — 친구 한 명의 답이 드러나지 않게. 줄이지 말 것.
  고친 뒤 점검: `node scripts/verify/exam-unit.mjs` · `node scripts/verify/scan-unit.mjs` (둘 다 진짜 Claude 를 부르지 않습니다).
- **레벨테스트** `leveltest.html`+`api/leveltest.js` — 따로 떠 있는 레벨테스트 앱의 **선생님 화면만** 여기로 옮긴 것.
  신청 확인 · 학생 추가 · 응시 코드 발급 · **응시 링크·결과지를 학부모에게 문자로 바로**(솔라피 일반 문자, `lib/solapi.js` 의 `sendSms`).
  환경변수 `LT_BASE_URL`(레벨테스트 앱 주소)·`LT_ADMIN_KEY`(그 앱의 선생님 열쇠)가 없으면 화면이 "연결되지 않았습니다" 라고만 합니다.
  문자 글은 `api/leveltest.js` 의 `testText()`·`resultText()` 두 곳. **글은 서버가 만듭니다** — 브라우저가 준 글·번호를 그대로 보내게 바꾸지 말 것.
  학부모·학생에게는 **「응시는 한 번만」** 이라고 안내합니다. 다만 사고가 났을 때 다시 연락받지 않도록 같은 링크로 한 번은 더 볼 수 있게 열어 두었습니다 (끝 화면의 작은 「처음부터 다시 보기」 · 횟수는 레벨테스트 앱 `lib/core.js` 의 `MAX_TRIES`). 결과지는 나중에 본 시험 기준.
  점검: `node scripts/verify/leveltest-unit.mjs`
- **초등반 숙제 · 칭찬스티커** `stickers.html`+`api/stickers.js` — Dream·Bridge 반. 규칙은 **`lib/homework.js` 한 곳.** (2026-12-29)
  클래스카드 쪽지를 `classcard-auto` 저장소의 `homework_sync.py` 가 읽어 `api/homework-sync.js` 로 보내면, 번호별로 나눠 학생앱 「집에서 할 것」에 넣습니다.
  스티커는 하루에 숙제 · 클래스카드 · 단어시험(2개 이하 틀림, `daily_records.voca_score` 를 「18/20」처럼 적어야 셈) 각 1장. **선생님이 승인해야** 붙습니다 — 자동 승인으로 바꾸지 말 것.
  반은 `students.homework_class`, 종이 통장 장수는 `students.sticker_start`, 표는 `stickers`·`homework_imports` (`sql/migrate_stickers.sql`).
  환경변수: `SMS_KEY`(승인 화면 열쇠, 문자 보내기와 같음) · `GH_DISPATCH_TOKEN`(선택, 「지금 불러오기」 버튼). 쪽지 받는 창구는 비밀값 없이 GitHub 증명서로 확인합니다(`lib/key.js`).
  선생님앱(`teacher.html`)의 학생 목록은 반별 · 수업 시각순입니다. 묶는 규칙은 `lib/homework.js` 의 `classGroups()`.
  점검: `TESTDB=tapp node scripts/verify/sticker-check.mjs`

## 건드리면 안 되는 것 (★)
- **service_role 키를 브라우저(public/)로 내보내지 말 것.** DB 접근은 `api/*.js`(서버)에서만.
- **`share_token`**(학부모 열람용 랜덤 토큰)을 약하게 바꾸지 말 것 — 학생ID 노출 방지 장치.
- 환경변수 이름(`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ANTHROPIC_API_KEY`)은 그대로.
- **`api/student.js` 의 `student_id=eq.<본인>` 조건을 지우지 말 것.** 이게 학생이 '자기 것만' 보게
  막아주는 장치입니다. 지우면 다른 학생 기록·과제가 보입니다.
- **알림톡 변수명**(`#{학생이름}` `#{리딩교재}` `#{리딩진도}` …)은 1·2차 세미나에서 등록한
  카카오 템플릿과 맞춰져 있습니다. 바꾸면 이미 쓰고 계신 템플릿이 안 나가요 — 추가는 괜찮습니다.

## 우리 학원화 (가장 먼저 바꾸는 곳)
- **학원 이름 · 대표 색 → `config.js` 두 줄** (전 화면에 한 번에 적용)
- 코드에 학원 이름을 넣고 싶지 않을 때는 Vercel 환경변수 **`ACADEMY_NAME`/`BRAND_COLOR`**.
  넣으면 `config.js` 값보다 그게 이깁니다 (`api/config.js` 가 내려주고 `config.js` 가 덮어씀).
  → 자료 제작용으로 내 학원 것으로 돌려볼 때 쓰는 길입니다. 수강생은 `config.js` 를 고치면 됩니다.

## 자주 하는 수정 (여기)
- 평가서 어투·모델 → `lib/claude.js` (`reportGuideline()` = 실사용 지침, `MODEL`)
- 월말 통계 집계 → `api/report.js` 의 `computePlanner()` / `displayStats()`
- 데일리 리포트 행/저장/발송 → `api/attendance.js` 의 `daily-rows`·`save-record`·`send-daily`
- 학생 카드 화면 → `student_card.html` / 데이터 → `api/attendance.js` 의 `student-history`
- 재시 안내 카톡 → `api/attendance.js` 의 `send-retest` · **판정·큐 규칙은 `lib/retest.js` 한 곳**
  (「불통과」 버튼 **또는 점수 기준 미달** → `save-record` 가 자동으로 큐에 올림)
- **재시 통과 기준(%)·만점 → `lib/retest.js` 맨 위 두 줄** (`PASS_DEFAULT`=80, `FULL_DEFAULT`=0)
  환경변수 `RETEST_PASS_PERCENT`/`VOCA_FULL_SCORE` 가 있으면 그게 이깁니다.
  `FULL_DEFAULT`=0 은 **「18」처럼 만점 없이 적은 점수는 판정하지 않는다**는 뜻 —
  18점인지 18/20인지 모르는 채로 학부모에게 재시 카톡을 보내는 게 더 나쁩니다.
- 학생앱 화면·문구 → `student.html` / 학생앱이 주는 데이터 → `api/student.js`
- 선생님앱 화면 → `teacher.html` / 과제 내주기·현황 → `api/attendance.js` 의 `save-tasks`·`tasks`
- **명단 순서 → `lib/roster.js` 한 곳.** 학생 목록은 이름순이 아니라 **등록한 순서(학생ID 순 = 구글 시트 순서)** 로 나옵니다
  (학생 관리 · 데일리 리포트 · 선생님앱 · 월말평가서). 새 학생은 다음 번호의 학생ID(ben61 …)를 주면 명단 맨 뒤에 붙습니다.
  **구글 시트 명단이 기준**입니다 — 시트에 없는 샘플(demo…)·테스트 학생은 그 아래로 내려갑니다(`ROSTER_ID` 형식이 아닌 학생ID).
  단, **데일리 리포트 화면은 반별(같은 시각+같은 학년)로 묶어 일찍 시작하는 반부터** 보여줍니다 — `daily.html` 의 `render()`·`classTime()`. 반 안에서는 명단 순서 그대로.
  **이미 준 학생ID 는 바꾸지 마세요** — 학생앱 로그인이 깨집니다 (시트 번호가 당겨져도 ID 는 그대로).
- 담당 선생님 범위 → 학생DB의 `teacher` 칸. API는 `&teacher=이선생` 을 붙이면 그 선생님 것만
  (`students`·`board`·`daily-rows`·`tasks`·`send-daily` 가 지원)
- 진도 자동 전환 규칙 → `lib/progress.js` 의 `advanceProgress()`
- 지각 유예·판정, 곧 하원 기준 → `api/attendance.js` 의 `GRACE`, `LEAVE_SOON`, `lateness()`
- 화면 디자인·문구 → 루트의 `*.html`
- cron 시각 → `vercel.json` (UTC 기준, KST=UTC+9)
- 과목·데이터 구조 → `books`/`progress`/`schedule` 은 jsonb라 컬럼 추가 없이 키만 늘리면 됨

## 알림톡(솔라피) — 메이크 없이 Vercel에서 직접
`lib/solapi.js` 가 HMAC 서명 + send-many 호출을 담당. 미설정이면 조용히 skip(다른 기능 영향 없음).

발송 지점: 등원(`checkin` — 키오스크는 **등원 전용**, 다시 눌러도 하원 안 됨) · **하원 알림톡은 안 나감**(하원은 찍지 않음 — 수업시간이 지나면 현황판이 자동으로 하원으로 봄 · `TPL_CHECKOUT` 은 비워둬도 됨) · 미등원(`notify-absent`, 수동) · 데일리 리포트(`send-daily`) · **재시 안내(`send-retest`, 수동)** · 월말평가서(report.js `send`).
템플릿 ID는 환경변수 `TPL_CHECKIN`/`TPL_CHECKOUT`/`TPL_LATE`/`TPL_DAILY`/`TPL_REPORT`/`TPL_RETEST`(재시 안내).

## 과제(tasks) 와 과제등급(homework) 은 다른 것 ★
헷갈리기 쉬워서 못 박아둡니다.
- `tasks` 테이블 = **학생이 체크하는 할 일 목록**. 선생님앱에서 내주고 학생앱에서 체크.
- `daily_records.homework` = **선생님이 매기는 수행 등급**(100%완료/상/중/하). 학부모 카톡·월말평가서에 들어감.
"오늘 과제 안 한 학생" 같은 요청이 오면 어느 쪽인지 먼저 확인하세요.

## 규칙
- 실제 학생 이름·전화번호·API 키를 커밋하지 말 것 (샘플은 가짜).
- **SQL 에서 "오늘" 은 `(now() at time zone 'Asia/Seoul')::date`** — `current_date` 를 쓰지 말 것.
  Supabase 서버는 UTC 라 밤 12시~아침 9시(KST)에 돌리면 샘플이 하루 전 날짜로 들어갑니다
  (앱은 전부 `lib/time.js` 의 KST 로 "오늘" 을 판단).
- 한국어 주석 유지. 수정 후 실제 화면을 열어 동작 확인.
- 기능을 고쳤으면 `node scripts/smoke-test.mjs` 를 돌려 전부 ✅ 인지 확인(실제 DB 없이 돌아감).
- **배포 전·세미나 전에는 `bash scripts/verify/verify.sh`** — 진짜 PostgreSQL + 진짜 브라우저로
  SQL·스키마·전 API·전 화면을 한 번에 검사합니다. 마지막 줄이 `✅ 전면 검수 통과` 여야 합니다.
  기능을 추가했으면 `scripts/verify/e2e-api.mjs`·`browser-check.mjs` 에 점검도 같이 추가하세요.
- **커밋 전 `node scripts/check-personal.mjs`** — 실제 키·노션 DB ID·휴대폰 번호·학원 실명이
  코드에 남았는지 봅니다. 위험이 있으면 exit 1. 샘플이라면 그 줄에 '샘플/가짜/예시' 를 적으면 통과.
