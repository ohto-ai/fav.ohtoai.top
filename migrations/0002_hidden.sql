-- 收藏表 · 增加 hidden 字段（隐藏开关）
--
-- 隐藏的收藏默认不出现在 GET /api/favorites 里；
-- 访问 /api/favorites?hidden=1（页面 URL 加 ?hidden=1）时才会一并返回。
--
-- 执行方式：
--   npm run db:migrate:local    （本地 D1）
--   npm run db:migrate:remote   （线上 D1）
-- 或者把本文件内容粘贴到 D1 控制台执行（只需执行一次）。

ALTER TABLE favorites ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_favorites_hidden
    ON favorites (hidden);
