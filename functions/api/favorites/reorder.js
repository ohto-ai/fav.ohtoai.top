/**
 * /api/favorites/reorder —— 保存手动排序（拖拽排序）
 *
 * POST 管理鉴权。body: { order: [id, id, ...] }
 * 按数组下标写入 sort_order（从 0 开始），一次批量更新。
 * 只更新传入的 id；被隐藏 / 未加载的收藏保持原来的 sort_order。
 */

import { fail, ok, readJsonBody, requireWriteAuth } from '../../_lib.js';

const MAX_ORDER_ITEMS = 1000;

export async function onRequestPost(context) {
  const { request, env } = context;

  const authFailure = await requireWriteAuth(request, env);
  if (authFailure) return authFailure;

  const body = await readJsonBody(request);
  if (!body || !Array.isArray(body.order)) {
    return fail(400, '排序数据格式不正确（应为 { order: [id, ...] }）');
  }
  if (body.order.length === 0) return fail(400, '排序列表不能为空');
  if (body.order.length > MAX_ORDER_ITEMS) {
    return fail(400, `一次最多调整 ${MAX_ORDER_ITEMS} 条收藏的顺序`);
  }

  const order = body.order.map((value) => Number(value));
  if (order.some((id) => !Number.isInteger(id) || id <= 0)) {
    return fail(400, '排序列表里有无效的收藏 ID');
  }
  if (new Set(order).size !== order.length) {
    return fail(400, '排序列表里有重复的收藏 ID');
  }

  try {
    // batch 在同一个事务里执行，避免保存到一半留下不完整的顺序
    await env.DB.batch(
      order.map((id, index) =>
        env.DB.prepare('UPDATE fav_favorites SET sort_order = ? WHERE id = ?').bind(index, id)
      )
    );
    return ok({ updated: order.length });
  } catch (err) {
    if (String(err && err.message).includes('no such column: sort_order')) {
      return fail(500, '数据库尚未迁移：请执行 npm run db:migrate:remote（migrations/0002_sort_order.sql）');
    }
    console.error('favorites reorder failed:', err);
    return fail(500, '排序保存失败，请稍后再试');
  }
}
