-- fav.ohtoai.top · 增加手动排序字段（拖拽排序）
--
-- sort_order 越小越靠前。初始值按原来的展示顺序（created_at 倒序）编号，
-- 之后拖拽保存时按完整顺序重写；新增收藏插入到最前面（MIN(sort_order) - 1）。
--
-- 执行方式：
--   npm run db:migrate:local    （本地 D1）
--   npm run db:migrate:remote   （线上 D1）

ALTER TABLE fav_favorites ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;

UPDATE fav_favorites
SET sort_order = (
    SELECT ranked.rn
    FROM (
        SELECT id, ROW_NUMBER() OVER (ORDER BY created_at DESC, id DESC) AS rn
        FROM fav_favorites
    ) AS ranked
    WHERE ranked.id = fav_favorites.id
);

CREATE INDEX IF NOT EXISTS idx_fav_favorites_sort_order
    ON fav_favorites (sort_order, id);
