> **管理端认证已更新：现在只支持 ohtoai SSO，管理密码入口已移除。** 本文中涉及 ADMIN_PASSWORD / 管理密码的旧段落仅作历史说明。

# 收藏集网站

一个简洁美观的收藏展示网站，运行在 **Cloudflare Pages** 上：前端是纯 HTML + 原生 JS，后端是 Pages Functions，数据存在 Cloudflare D1。表单直接提交、即时生效，不再经过 GitHub Issue 转一圈。

## ✨ 功能特性

- 📱 **响应式设计** - 桌面侧边标签栏，移动端抽屉式导航
- 🔍 **实时搜索** - 按标题、描述、链接、标签查找
- 🏷️ **标签筛选** - 侧栏多选 + 计数徽章 + 筛选 chips
- 🔀 **双视图** - 卡片网格 / 紧凑列表，偏好本地记忆
- 📋 **详情抽屉** - 侧滑面板展示 Markdown 详情、复制链接、直达访问
- 🌓 **主题切换** - 亮色/暗色模式，跟随记忆
- 📝 **Markdown 支持** - 详细内容用 Markdown 编写（先转义再渲染，杜绝 XSS）
- ✍️ **表单直提交** - 填完即入库，无需跳转 GitHub
- 🙈 **隐藏开关** - 表单里勾选「隐藏这条收藏」或在详情抽屉一键隐藏/取消隐藏；隐藏条目默认不返回也不显示，页面 URL 加上 `?hidden=1` 才会出现并带「已隐藏」标记
- ✂️ **编辑 / 删除** - 详情抽屉里直接改；删除有两步确认
- 🔃 **拖拽排序** - 列表上方「调整顺序」进入排序模式，拖动卡片 / 列表行右上角的把手即可调整展示位置，松手自动保存（需管理登录）；也可聚焦卡片按方向键移动，筛选状态下同样可以拖动
- 🖼️ **网站图标** - 根目录 `favicon.svg`，同时用作顶栏品牌标识
- 🤖 **链接自动填充** - 新增时粘贴链接自动抓取标题/描述/图标（仅字段全空时触发，绝不覆盖手填内容）；改链接后用「抓取信息」按钮手动刷新覆盖；图标支持 data URI emoji favicon、apple-touch-icon 择优，并逐个验证有效后才采用
- 👁️ **图标实时预览** - 图标抓取或手动填写后在图标框左侧立刻预览实际效果：图片加载中显示占位、加载失败给出红色提示（避免保存后才发现裂图），emoji / 文字图标直接显示，留空时显示默认 🎯
- 🧭 **表单布局重构** - 新增 / 编辑表单把链接放在最上方（输入顺序从贴链接开始）；标题 / 描述带字数统计；模态框头部与底部操作栏固定、内容区独立滚动；预览面板展示完整卡片 + Markdown 详情，并可直接保存
- ✨ **AI 推荐标签** - 新增时抓取站点信息后，标签为空会自动用 Cloudflare Workers AI（按 Neurons 计费）推荐 3–5 个中文标签；也可点表单里的「✨ AI 推荐标签」手动补充。优先复用已有标签词表，只给建议、不覆盖手填内容
- 🧹 **批量重打标签** - 顶栏「批量标签」：勾选部分或全部收藏（支持筛选 / 全选 / 仅无标签），并发调用 AI 重新推荐标签；预览阶段可逐条修改、取消勾选，可选「保留原标签（合并）」或直接替换，确认后批量写回。每条约 1.6–2 Neurons
- 🔑 **密码保护写入** - 管理密码存 Cloudflare Secret，表单里没有密码框；点「新增 / 编辑」或顶栏 🔒 时按需弹出解锁框，验证一次存本机 localStorage
- 🚀 **零依赖前端** - 无框架、无构建步骤

## 🏗️ 架构

```
浏览器
  │  GET  /api/favorites                （公开，拉取列表）
  │  POST /api/favorites  x-fav-key: …  （密码，新增收藏）
  ▼
Cloudflare Pages
  ├── 静态资源：index.html / styles.css / app.js
  └── functions/api/favorites.js      ← Pages Functions（校验 + 参数化写入）
        ▼
      Cloudflare D1（binding: DB，favorites 表）
```

新增收藏的完整链路：表单填写 → POST 校验（URL 合法性、长度、标签格式）→ D1 参数化 INSERT → 新条目直接插到列表最前面，全程不刷新页面。

## 📡 API

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/api/favorites` | 无 | 列表，按手动排序 `sort_order` 升序（未调整过时等价于 `created_at` 倒序）。可选 `?limit=`（1–1000，默认 500）；默认排除隐藏条目，`?hidden=1` 时一并返回 |
| POST | `/api/favorites` | ohtoai SSO 管理 Cookie | 新增收藏，新条目排在最前面。JSON body：`{title, url, icon?, description?, tags?, content?, hidden?}` |
| POST | `/api/favorites/reorder` | ohtoai SSO 管理 Cookie | 保存手动排序。JSON body：`{order: [id, ...]}`，按数组下标写入 `sort_order`，一次最多 1000 条 |
| PUT | `/api/favorites/:id` | ohtoai SSO 管理 Cookie | 全量更新，body 同 POST（`hidden` 省略视为 `false`），返回更新后的完整记录 |
| DELETE | `/api/favorites/:id` | 密码 | 删除单条 |
| GET | `/api/preview?url=` | 密码 | 抓取目标站点的标题/描述/图标，供表单自动填充。只读 `<head>` 附近字节、自动识别 gbk 等编码、拒绝内网地址、8 秒超时 |
| POST | `/api/suggest-tags` | ohtoai SSO 管理 Cookie | AI 推荐标签。JSON body：`{title, url, description?, content?}`（新增/编辑表单）或 `{id}`（批量重打，由服务端按 id 读库），结合已有标签词表让 Workers AI 返回 3–5 个标签 `{tags: [...]}`；只返回建议、不写库 |
| GET | `/api/auth` | 密码 | 校验管理密码（前端「解锁管理」用），正确返回 200 |

响应统一为 `{success, data}` 或 `{success: false, error}`。错误码：

| 状态码 | 场景 |
|---|---|
| 400 | 校验失败（error 里有具体原因） |
| 403 | 密码错误或缺失 |
| 404 | 收藏不存在（可能已被删除） |
| 409 | 该链接已收藏过（url 唯一索引） |
| 500 | 数据库写入失败 |
| 502/504 | 抓取目标站点失败/超时；AI 推荐失败或没有返回可用标签（`/api/suggest-tags`） |
| 503 | 服务端未设置 `FAV_PASSWORD`（fail closed，不会静默放开写入） |
| 503 | 服务端未配置 Workers AI 绑定（`/api/suggest-tags`） |

服务端校验规则：`title` 必填 ≤120 字；`url` 必填、合法 http(s) URL ≤2048 字；`icon` 可选（emoji，或 ≤2048 字符的图片 URL / ≤4096 字符的 `data:image` URI，超长不会被截断而是跳过）；`description` ≤300 字；`tags` 可选，数组或逗号分隔，≤20 个；`content` 可选 Markdown ≤20000 字；`hidden` 可选布尔值（默认 `false`）。

所有 SQL 均为参数化查询（`prepare().bind()`），用户输入永不拼进 SQL 文本。

## 📦 数据结构

```json
{
  "id": 1,
  "title": "食用手册",
  "url": "https://cook.yunyoujun.cn/",
  "icon": "🍳",
  "description": "美食烹饪指南",
  "tags": ["美食", "料理", "生活"],
  "content": "# Markdown 详细内容…",
  "hidden": false,
  "createdAt": "2026-11-06 12:00:00"
}
```

`tags` 在数据库里是 JSON 字符串（单表设计，读列表只查一次，无 N+1）；接口层解析回数组。

## 🚀 本地开发

需要 Node.js 18+。

```bash
npm install                     # 安装 wrangler
cp .dev.vars.example .dev.vars  # 本地 SSO / Secret 配置
npm run db:migrate:local        # 依次应用 migrations/ 下的全部迁移（本地 D1）
npm run seed:local              # 可选：导入历史数据
npm run dev                     # http://127.0.0.1:8792
```

管理操作（新增 / 编辑 / 拖拽排序等）通过 ohtoai SSO 登录解锁。

## ☁️ 部署到 Cloudflare

完整步骤（创建 D1、绑定、设密码、自定义域名）见 **[SETUP.md](SETUP.md)**。核心配置：

- `wrangler.toml`：Pages 项目名须与 `name` 一致，D1 / Workers AI 绑定自动生效
- `[ai] binding = "AI"`：Workers AI 绑定，供 `/api/suggest-tags` 使用，按 Neurons 计费（Free 每天 10,000 Neurons 免费，一次标签推荐实测约 1.5–2 Neurons）。项目名不一致时到 Pages 项目 Settings → Bindings 手动添加 Workers AI，变量名 `AI`；没绑定只会让 AI 推荐返回 503，其余功能不受影响。本地 `npm run dev` 调用 AI 也走真实账户、消耗 Neurons（需先 `npx wrangler login`）
- `FAV_PASSWORD`：Cloudflare Secret，写入接口的密码
- `migrations/0001_init.sql`：建表 SQL
- `migrations/0002_sort_order.sql`：手动排序字段（拖拽排序）；升级已有库时部署新版本前先执行 `npm run db:migrate:remote`


## ohtoai SSO 管理登录

管理解锁只支持 ohtoai SSO（`FAV_PASSWORD` 入口已移除）：

- 生产客户端：`fav`
- 生产回调：`https://fav.ohtoai.top/api/sso/callback`
- `wrangler.toml` 已配置 `SSO_AUTH` Service Binding 和三个 `SSO_*` 变量。
- Pages 项目部署前设置：

```bash
npx wrangler pages secret put SSO_CLIENT_SECRET --project-name fav
npx wrangler pages secret put SSO_INTERNAL_SECRET --project-name fav
npx wrangler pages secret put SSO_STATE_SECRET --project-name fav
```

SSO 成功后签发 HttpOnly `fav_admin` Cookie，到期时间与 SSO 会话一致；管理页面加载时会自动识别。当前工作区的 `.dev.vars` 已配置生产 issuer 和 `127.0.0.1:8792` 回调；新克隆按 `.dev.vars.example` 填写：

```bash
npm run dev
# 打开 http://127.0.0.1:8792
```

退出 SSO 可调用 `POST /api/sso/logout` 或清除浏览器 Cookie；全局 SSO 退出在认证中心 `/account`。

## 📁 项目结构

```
.
├── index.html               # 主页面（表单 + 列表容器）
├── favicon.svg              # 网站图标 / 品牌标识
├── styles.css               # 样式（直角设计系统 + CSS 变量主题）
├── app.js                   # 前端逻辑（拉取/渲染/提交/XSS 转义）
├── functions/
│   ├── api/favorites.js     # Pages Functions：GET 列表 + POST 新增
│   ├── api/favorites/[id].js    # 单条编辑 / 删除
│   ├── api/favorites/reorder.js # 拖拽排序保存
│   └── api/suggest-tags.js  # AI 推荐标签（Workers AI）
├── migrations/
│   ├── 0001_init.sql        # 建表 SQL
│   └── 0002_sort_order.sql  # sort_order 字段（拖拽排序）
├── seeds/
│   └── seed.sql             # 历史 data.js 数据（由生成器产出，勿手改）
├── scripts/
│   └── generate-seed.mjs    # data.js → seed.sql 迁移工具
├── wrangler.toml            # Pages + D1 绑定配置
└── SETUP.md                 # 从零部署到 Cloudflare 的步骤
```

## 📄 许可证

MIT License
