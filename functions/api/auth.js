/**
 * /api/auth —— 管理密码校验（轻量端点）
 *
 * GET 带 x-fav-key 请求头：密码正确返回 200，错误/缺失返回 403，
 * 服务端未设置 FAV_PASSWORD 返回 503（fail closed）。
 * 前端「解锁管理」对话框用它验证密码，验证通过才把密码写进 localStorage。
 */

import { fail, json, ok } from '../_lib.js';
import { hasAdminAccess, readSsoAdminCookie } from '../_sso_session.js';

async function avatarUrlForEmail(email, size = 96) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `https://avatar.ohtoai.top/avatar/${hash}?s=${size}&d=identicon`;
}

export async function onRequestGet(context) {
  const sso = await readSsoAdminCookie(context.request, context.env);
  if (!sso) return fail(401, '请使用 ohtoai SSO 登录');
  if (!(await hasAdminAccess(context.env, sso))) {
    return json(403, {
      success: false,
      error: `当前账户${sso.email ? `（${sso.email}）` : ''}已登录，但没有收藏集管理权限，请联系管理员分配权限组`,
      email: sso.email,
      avatarUrl: await avatarUrlForEmail(sso.email),
    });
  }
  return ok({
    unlocked: true,
    sso: true,
    email: sso.email,
    avatarUrl: await avatarUrlForEmail(sso.email),
  });
}
