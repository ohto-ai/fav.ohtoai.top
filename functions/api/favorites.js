/**
 * /api/favorites —— 列表读 + 新增写
 *
 * GET  公开：返回收藏列表，按手动排序（sort_order）升序，未调整过时等价于创建时间倒序。
 *      单条查询，无 N+1。默认不含 hidden = 1 的收藏；?hidden=1 时一并返回。
 * POST 密码保护（ohtoai SSO 管理 Cookie）：新增收藏，新条目排在列表最前面。
 *
 * 单条收藏的编辑 / 删除见 [id].js，站点信息抓取见 ../preview.js（/api/preview）。
 * 共享的鉴权 / 校验 / 行转换逻辑在 functions/_lib.js。
 */

import {
  fail,
  ok,
  isUniqueUrlError,
  nowUtcString,
  readJsonBody,
  requireWriteAuth,
  toPublic,
  validateFields,
} from '../_lib.js';

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const rawLimit = parseInt(url.searchParams.get('limit'), 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 1000) : 500;
  const rawHidden = String(url.searchParams.get('hidden') || '').toLowerCase();

  // 还没跑迁移的库也要能读：hidden / sort_order 列缺失时逐级退回旧查询。
  let includeHidden = rawHidden === '1' || rawHidden === 'true';
  let sortOrderReady = true;

  for (let attempt = 0; attempt < 3; attempt++) {
    const where = includeHidden ? '' : 'WHERE hidden = 0';
    const orderBy = sortOrderReady
      ? 'ORDER BY sort_order ASC, created_at DESC, id DESC'
      : 'ORDER BY created_at DESC, id DESC';

    try {
      const { results } = await context.env.DB
        .prepare(`SELECT * FROM fav_favorites ${where} ${orderBy} LIMIT ?`)
        .bind(limit)
        .all();
      return ok(results.map(toPublic));
    } catch (err) {
      const message = String(err && err.message);
      let retried = false;

      // hidden 列不存在（旧库）：不能按 hidden 过滤（旧数据全部视为未隐藏）
      if (!includeHidden && message.includes('no such column: hidden')) {
        includeHidden = true;
        retried = true;
      }
      // sort_order 列不存在（未执行 0002_sort_order.sql）：退回按创建时间排序
      if (sortOrderReady && message.includes('no such column: sort_order')) {
        sortOrderReady = false;
        retried = true;
      }
      if (!retried) throw err;
    }
  }
  throw new Error('收藏列表查询失败');
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const authFailure = await requireWriteAuth(request, env);
  if (authFailure) return authFailure;

  const body = await readJsonBody(request);
  if (!body) return fail(400, '请求体不是合法的 JSON');

  const check = validateFields(body);
  if (check.error) return fail(400, check.error);
  const { fields } = check;

  try {
    // 新收藏插到最前面：比当前最小的 sort_order 再小 1。
    // 用 INSERT ... SELECT 一条语句完成，避免先查后插的竞态。
    let meta;
    try {
      ({ meta } = await env.DB
        .prepare(
          `INSERT INTO fav_favorites (title, url, icon, description, tags, content, hidden, sort_order)
           SELECT ?, ?, ?, ?, ?, ?, ?, COALESCE(MIN(sort_order), 0) - 1 FROM fav_favorites`
        )
        .bind(
          fields.title,
          fields.url,
          fields.icon,
          fields.description,
          fields.tags,
          fields.content,
          fields.hidden
        )
        .run());
    } catch (err) {
      // 还没执行 migrations/0002_sort_order.sql：退回不含 sort_order 的插入，
      // 此时列表仍按创建时间倒序，新条目照样在最前面。
      if (!String(err && err.message).includes('no such column: sort_order')) throw err;
      ({ meta } = await env.DB
        .prepare(
          'INSERT INTO fav_favorites (title, url, icon, description, tags, content, hidden) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(
          fields.title,
          fields.url,
          fields.icon,
          fields.description,
          fields.tags,
          fields.content,
          fields.hidden
        )
        .run());
    }

    return ok(
      {
        id: meta.last_row_id,
        title: fields.title,
        url: fields.url,
        icon: fields.icon,
        description: fields.description,
        tags: fields.rawTags,
        content: fields.content,
        hidden: Boolean(fields.hidden),
        createdAt: nowUtcString(),
        updatedAt: nowUtcString(),
      },
      201
    );
  } catch (err) {
    if (String(err && err.message).includes('no such column: hidden')) {
      return fail(500, '数据库尚未迁移：请执行 npm run db:migrate:remote');
    }
    if (isUniqueUrlError(err)) {
      return fail(409, '该链接已经收藏过了');
    }
    console.error('favorites insert failed:', err);
    return fail(500, '数据库写入失败，请稍后再试');
  }
}
