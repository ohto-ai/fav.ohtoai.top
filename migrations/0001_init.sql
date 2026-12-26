-- fav.ohtoai.top · 收藏表（共用 D1：ohtoai-apps-db）
-- 迁移记录表：fav_migrations（见 wrangler.toml）

CREATE TABLE IF NOT EXISTS fav_favorites (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    url         TEXT NOT NULL DEFAULT '',
    icon        TEXT NOT NULL DEFAULT '🎯',
    description TEXT NOT NULL DEFAULT '',
    tags        TEXT NOT NULL DEFAULT '[]',
    content     TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    hidden      INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fav_favorites_url
    ON fav_favorites (url) WHERE url != '';

CREATE INDEX IF NOT EXISTS idx_fav_favorites_created_at
    ON fav_favorites (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fav_favorites_hidden
    ON fav_favorites (hidden);
