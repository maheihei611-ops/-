-- PostgreSQL 生产数据库候选结构草案（尚未接入 V2 演示后端）
-- 设计用途：下一阶段数据库持久化开发。不能直接认为已经完成生产迁移。
-- identity_reference 仅应保存合规授权生成的引用标识，不默认保存原始学号姓名。

CREATE TABLE events (
 id BIGSERIAL PRIMARY KEY,
 title VARCHAR(160) NOT NULL,
 starts_at TIMESTAMPTZ NOT NULL,
 status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE participants (
 id BIGSERIAL PRIMARY KEY,
 event_id BIGINT NOT NULL REFERENCES events(id),
 identity_reference VARCHAR(180) NOT NULL,
 display_alias VARCHAR(70) NOT NULL,
 verified_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE (event_id, identity_reference),
 UNIQUE (event_id, id)
);
CREATE TABLE checkins (
 event_id BIGINT NOT NULL REFERENCES events(id),
 participant_id BIGINT NOT NULL REFERENCES participants(id),
 checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(event_id,participant_id),
 FOREIGN KEY (event_id,participant_id) REFERENCES participants(event_id,id)
);
CREATE TABLE danmaku_messages (
 id BIGSERIAL PRIMARY KEY,
 event_id BIGINT NOT NULL REFERENCES events(id),
 participant_id BIGINT NOT NULL REFERENCES participants(id),
 content VARCHAR(200) NOT NULL,
 status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 reviewed_at TIMESTAMPTZ
);
CREATE INDEX danmaku_event_status ON danmaku_messages(event_id,status,created_at);
CREATE TABLE programs (
 id BIGSERIAL PRIMARY KEY,
 event_id BIGINT NOT NULL REFERENCES events(id),
 name VARCHAR(130) NOT NULL,
 position INT NOT NULL DEFAULT 0,
 UNIQUE(event_id,id)
);
CREATE TABLE votes (
 id BIGSERIAL PRIMARY KEY,
 event_id BIGINT NOT NULL REFERENCES events(id),
 program_id BIGINT NOT NULL,
 participant_id BIGINT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(event_id,program_id) REFERENCES programs(event_id,id),
 FOREIGN KEY(event_id,participant_id) REFERENCES participants(event_id,id),
 UNIQUE (event_id,program_id,participant_id)
);
CREATE TABLE prizes (
 id BIGSERIAL PRIMARY KEY,
 event_id BIGINT NOT NULL REFERENCES events(id),
 name VARCHAR(100) NOT NULL,
 inventory INT NOT NULL CHECK (inventory>=0),
 UNIQUE(event_id,id)
);
CREATE TABLE draw_rounds (
 id BIGSERIAL PRIMARY KEY,
 event_id BIGINT NOT NULL REFERENCES events(id),
 prize_id BIGINT NOT NULL,
 idempotency_key VARCHAR(128) NOT NULL,
 requested_count INT NOT NULL CHECK(requested_count>0),
 status VARCHAR(20) NOT NULL CHECK(status IN ('pending','finished','cancelled')),
 candidate_count INT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(event_id,prize_id) REFERENCES prizes(event_id,id),
 UNIQUE(event_id,idempotency_key),
 UNIQUE(event_id,id)
);
CREATE TABLE draw_candidates (
 round_id BIGINT NOT NULL REFERENCES draw_rounds(id),
 participant_id BIGINT NOT NULL REFERENCES participants(id),
 PRIMARY KEY(round_id,participant_id)
);
CREATE TABLE draw_winners (
 id BIGSERIAL PRIMARY KEY,
 event_id BIGINT NOT NULL REFERENCES events(id),
 round_id BIGINT NOT NULL,
 participant_id BIGINT NOT NULL,
 prize_id BIGINT NOT NULL,
 status VARCHAR(25) NOT NULL DEFAULT 'unclaimed' CHECK(status IN ('unclaimed','claimed','voided')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(event_id,round_id) REFERENCES draw_rounds(event_id,id),
 FOREIGN KEY(event_id,prize_id) REFERENCES prizes(event_id,id),
 FOREIGN KEY(event_id,participant_id) REFERENCES participants(event_id,id),
 UNIQUE(event_id,participant_id)
);
CREATE TABLE quiz_questions (
 id BIGSERIAL PRIMARY KEY,
 event_id BIGINT NOT NULL REFERENCES events(id),
 question VARCHAR(500) NOT NULL,
 choices JSONB NOT NULL,
 correct_choice INT NOT NULL CHECK (correct_choice BETWEEN 0 AND 9),
 points INT NOT NULL DEFAULT 10 CHECK(points>=0)
);
CREATE TABLE quiz_sessions (
 id BIGSERIAL PRIMARY KEY,
 question_id BIGINT NOT NULL REFERENCES quiz_questions(id),
 opened_at TIMESTAMPTZ NOT NULL,
 closes_at TIMESTAMPTZ NOT NULL,
 CHECK(closes_at>opened_at)
);
CREATE TABLE quiz_answers (
 id BIGSERIAL PRIMARY KEY,
 session_id BIGINT NOT NULL REFERENCES quiz_sessions(id),
 participant_id BIGINT NOT NULL REFERENCES participants(id),
 choice INT NOT NULL,
 score INT NOT NULL DEFAULT 0,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(session_id,participant_id)
);
CREATE TABLE admin_users (
 id BIGSERIAL PRIMARY KEY,
 username VARCHAR(80) NOT NULL UNIQUE,
 password_hash VARCHAR(200) NOT NULL,
 role VARCHAR(30) NOT NULL CHECK(role IN ('controller','moderator','technician')),
 enabled BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE audit_logs (
 id BIGSERIAL PRIMARY KEY,
 event_id BIGINT REFERENCES events(id),
 admin_id BIGINT REFERENCES admin_users(id),
 action VARCHAR(100) NOT NULL,
 details JSONB NOT NULL DEFAULT '{}'::jsonb,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_event_time ON audit_logs(event_id,created_at DESC);

-- 正式开奖必须在 SERIALIZABLE 事务或显式合适的锁策略下进行：
-- 1) 锁定该场活动及奖项库存；2) 检查并锁定请求唯一键；
-- 3) 记录固定候选名单；4) 利用安全随机抽取；
-- 5) 插入中奖名单，利用 UNIQUE(event_id,participant_id) 作为最终防线；
-- 6) 在同一事务中更新轮次状态、库存/计数和审计日志并提交。
-- 注意：voided 中奖记录也占据全场唯一中奖槽位；补抽策略需要主办方确认后再设计。
