// ============================================================
// 收藏集前端逻辑
// 数据来自 /api/favorites（Cloudflare Pages Functions + D1），不再打包在仓库里。
// 收藏数据来自公开写入接口，渲染前所有插值都必须经过 escapeHtml，防 XSS。
// ============================================================

const API_URL = '/api/favorites';
const PASSWORD_KEY = 'favPassword'; // legacy key, cleared on load
const SSO_SENTINEL = '__ohtoai_sso__';
const VIEW_KEY = 'favView';
const HIDDEN_PARAM = 'hidden';
let ssoActive = false;
let ssoEmail = '';
let ssoAvatarUrl = '';
let ssoForbiddenMessage = '';

// 只有 URL 带 ?hidden=1（或 ?hidden=true）时才显示被隐藏的收藏
function showHiddenFromUrl() {
    const value = new URLSearchParams(location.search).get(HIDDEN_PARAM);
    return value === '1' || value === 'true';
}

const ICON_VISIT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11"/><path d="M5 15V4h11"/></svg>';
const ICON_GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h.01M8 12h.01M8 18h.01M16 6h.01M16 12h.01M16 18h.01"/></svg>';
// 排序模式才显示的拖拽把手；非排序模式由 CSS 隐藏
const DRAG_HANDLE = `<span class="drag-handle" data-drag-handle aria-hidden="true">${ICON_GRIP}</span>`;

const state = {
    items: [],
    filtered: [],
    selectedTags: new Set(),
    search: '',
    view: localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid',
    showHidden: showHiddenFromUrl(),
    drawerId: null,
    editingId: null, // 非空时模态框处于编辑模式
    sorting: false, // 拖拽排序模式
};

// 管理身份只来自 ohtoai SSO 的 HttpOnly Cookie。
function getPassword() {
    return ssoActive ? SSO_SENTINEL : '';
}

function savePassword() {
    ssoActive = true;
    localStorage.removeItem(PASSWORD_KEY);
    sessionStorage.removeItem(PASSWORD_KEY);
    updateUnlockIcon();
}

function clearPassword() {
    ssoActive = false;
    localStorage.removeItem(PASSWORD_KEY);
    sessionStorage.removeItem(PASSWORD_KEY);
    updateUnlockIcon();
    updateSsoAccount();
}

function updateSsoAccount() {
    const box = $('ssoAccount');
    const img = $('ssoAccountAvatar');
    const emailEl = $('ssoAccountEmail');
    if (!box || !img) return;
    if ((ssoActive || ssoEmail) && ssoAvatarUrl) {
        if (img.getAttribute('src') !== ssoAvatarUrl) img.src = ssoAvatarUrl;
        img.onerror = () => { box.hidden = true; };
        if (emailEl) emailEl.textContent = ssoEmail || '';
        box.title = ssoActive
            ? (ssoEmail ? `已通过 ohtoai SSO 登录：${ssoEmail}` : '已通过 ohtoai SSO 登录')
            : `已登录${ssoEmail ? `：${ssoEmail}` : ''}，但没有管理权限`;
        box.hidden = false;
    } else {
        img.removeAttribute('src');
        if (emailEl) emailEl.textContent = '';
        box.hidden = true;
        box.title = '';
    }
}

// 登录过 ohtoai SSO 时，服务端会给浏览器一个 HttpOnly 管理 Cookie。
// 用一个哨兵值让现有「已解锁」流程继续工作；真实鉴权始终由服务端 Cookie 完成。
async function checkSsoSession() {
    try {
        const response = await fetch('/api/auth', { cache: 'no-store' });
        const body = await response.json().catch(() => null);
        if (response.ok && body && body.success && body.data && body.data.sso) {
            ssoActive = true;
            ssoEmail = body.data.email || '';
            ssoAvatarUrl = body.data.avatarUrl || '';
            ssoForbiddenMessage = '';
            localStorage.removeItem(PASSWORD_KEY);
            sessionStorage.removeItem(PASSWORD_KEY);
            updateUnlockIcon();
            updateSsoAccount();
            return 'ok';
        }
        if (response.status === 403) {
            ssoActive = false;
            ssoEmail = (body && body.email) || '';
            ssoAvatarUrl = (body && body.avatarUrl) || '';
            ssoForbiddenMessage = (body && body.error) || '当前账户已登录，但没有收藏集管理权限，请联系管理员分配权限组。';
            localStorage.removeItem(PASSWORD_KEY);
            sessionStorage.removeItem(PASSWORD_KEY);
            updateUnlockIcon();
            updateSsoAccount();
            return 'forbidden';
        }
    } catch {
        // 网络失败时保持离线密码流程
    }
    ssoActive = false;
    ssoEmail = '';
    ssoAvatarUrl = '';
    ssoForbiddenMessage = '';
    localStorage.removeItem(PASSWORD_KEY);
    sessionStorage.removeItem(PASSWORD_KEY);
    updateUnlockIcon();
    updateSsoAccount();
    return 'none';
}

// ---------- 管理解锁 ----------
// 编辑 / 删除 / 自动抓取都需要密码。密码没存过（或已失效）时按需弹出解锁框，
// 用 /api/auth 验证通过后写入 localStorage，之后所有管理操作免输。

let unlockResolver = null;

function updateUnlockIcon() {
    const btn = $('unlockBtn');
    if (btn) btn.classList.toggle('is-unlocked', Boolean(getPassword()));
}

function setUnlockStatus(kind, message) {
    const status = $('unlockStatus');
    status.className = `form-status${kind ? ` ${kind}` : ''}${message ? ' show' : ''}`;
    status.textContent = message || '';
}

function openUnlockDialog(purpose) {
    $('unlockTitle').textContent = purpose || '解锁管理';
    setUnlockStatus('');
    if (ssoForbiddenMessage) {
        setUnlockStatus('error', ssoForbiddenMessage);
    }
    const backdrop = $('unlockBackdrop');
    const link = backdrop.querySelector('a[href*="/api/sso/login"]');
    // 登录完成后回到当前页（保留 ?hidden=1 之类的查询参数）
    if (link) {
        const returnTo = location.pathname + location.search;
        link.href = `/api/sso/login?return_to=${encodeURIComponent(returnTo)}`;
    }
    backdrop.hidden = false;
    requestAnimationFrame(() => document.body.classList.add('unlock-open'));
    setTimeout(() => {
        if (link) link.focus();
    }, 200);
}

function finishUnlock(value) {
    const resolver = unlockResolver;
    unlockResolver = null;
    document.body.classList.remove('unlock-open');
    setTimeout(() => { $('unlockBackdrop').hidden = true; }, 220);
    if (resolver) resolver(value);
}

/** 打开解锁框要密码；返回 Promise<密码|null>（取消时为 null） */
function requestPassword(purpose) {
    return new Promise((resolve) => {
        if (unlockResolver) {
            // 已有等待中的解锁框（理论上不会发生，兜底）
            unlockResolver(null);
        }
        unlockResolver = resolve;
        openUnlockDialog(purpose);
    });
}

/** 已通过 SSO 解锁时返回哨兵值，否则打开 SSO 登录对话框。 */
function ensurePassword(purpose) {
    if (ssoActive) return Promise.resolve(SSO_SENTINEL);
    return requestPassword(purpose);
}


function cancelUnlock() {
    afterUnlockAction = null;
    finishUnlock(null);
}

// ---------- 基础工具 ----------

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[c]);
}

/** 只放行 http(s) 链接（服务端已校验，前端再挡一道 javascript: 之类） */
function isSafeUrl(url) {
    return /^https?:\/\//i.test(String(url || ''));
}

function iconHtml(icon, title) {
    const safe = escapeHtml(icon);
    // http(s) 图片和 data:image URI 都按图片渲染（后者是 emoji favicon 的大户）
    if (/^(https?:\/\/|data:image\/)/i.test(icon)) {
        return `<img src="${safe}" alt="${escapeHtml(title)}" loading="lazy" referrerpolicy="no-referrer">`;
    }
    return safe;
}

function domainOf(url) {
    if (!isSafeUrl(url)) return '';
    try {
        return new URL(url).hostname;
    } catch {
        return '';
    }
}

/** D1 的 datetime('now') 是 UTC「YYYY-MM-DD HH:MM:SS」，转本地时间显示 */
function formatCreatedAt(value) {
    if (!value) return '';
    const date = new Date(String(value).replace(' ', 'T') + 'Z');
    if (Number.isNaN(date.getTime())) return escapeHtml(value);
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
        `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function debounce(fn, ms) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), ms);
    };
}

// ---------- Markdown 渲染（先整体转义再转换，杜绝注入） ----------

function parseMarkdown(text) {
    if (!text) return '';

    // 第一步：整体 HTML 转义。之后所有标签都是我们自己生成的，内容永远是文本。
    let src = escapeHtml(text.trim());

    // 代码块先摘出来存占位符，避免块内的 *、# 等被后续规则误伤
    const codeBlocks = [];
    src = src.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, __, code) => {
        codeBlocks.push(`<pre><code>${code}</code></pre>`);
        return `\uE000CODE${codeBlocks.length - 1}\uE001`;
    });

    src = src.replace(/`([^`]+)`/g, '<code>$1</code>');
    src = src.replace(/^### (.*$)/gm, '<h3>$1</h3>');
    src = src.replace(/^## (.*$)/gm, '<h2>$1</h2>');
    src = src.replace(/^# (.*$)/gm, '<h1>$1</h1>');
    src = src.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    src = src.replace(/\*(.+?)\*/g, '<em>$1</em>');
    src = src.replace(/~~(.+?)~~/g, '<del>$1</del>');

    // 图片与链接：只接受 http(s) 地址
    const cleanUrl = (url) => url.replace(/&quot;|&#39;/g, '');
    src = src.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g,
        (_, alt, url) => `<img src="${cleanUrl(url)}" alt="${alt}" loading="lazy" referrerpolicy="no-referrer">`);
    src = src.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
        (_, label, url) => `<a href="${cleanUrl(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`);

    src = src.replace(/^\- (.+)$/gm, '<li>$1</li>');
    src = src.replace(/(<li>[\s\S]*<\/li>)/, '<ul>$1</ul>');
    src = src.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');
    src = src.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');

    src = src.replace(/\n\n/g, '</p><p>');
    src = '<p>' + src + '</p>';

    src = src.replace(/<p><\/p>/g, '');
    src = src.replace(/<p>(<h[1-6]>)/g, '$1');
    src = src.replace(/(<\/h[1-6]>)<\/p>/g, '$1');
    src = src.replace(/<p>(<ul>|<blockquote>)/g, '$1');
    src = src.replace(/(<\/ul>|<\/blockquote>)<\/p>/g, '$1');
    src = src.replace(/\uE000CODE(\d+)\uE001/g, (_, i) => codeBlocks[Number(i)]);

    return src;
}

// ---------- API ----------

async function fetchFavorites() {
    const requestUrl = state.showHidden ? `${API_URL}?${HIDDEN_PARAM}=1` : API_URL;
    const response = await fetch(requestUrl, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`接口返回 ${response.status}`);
    const payload = await response.json();
    if (!payload || payload.success !== true || !Array.isArray(payload.data)) {
        throw new Error('接口返回格式异常');
    }
    return payload.data;
}

async function createFavorite(payload, password, id = null) {
    const response = await fetch(id ? `${API_URL}/${id}` : API_URL, {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', 'x-fav-key': password },
        body: JSON.stringify(payload)
    });
    const body = await response.json().catch(() => null);
    return { status: response.status, body };
}

// ---------- 数据加载 ----------

const $ = (id) => document.getElementById(id);

async function loadFavorites() {
    hideStates();
    showSkeleton(true);

    try {
        state.items = await fetchFavorites();
        state.drawerId = null;
        showSkeleton(false);
        renderSidebar();
        applyFilters();
    } catch (err) {
        showSkeleton(false);
        hideStates();
        $('errorState').hidden = false;
        $('errorHint').textContent =
            `${err && err.message ? err.message : '网络异常'}。请确认 Cloudflare Pages Functions 与 D1 绑定已配置（见 SETUP.md）`;
        $('resultInfo').textContent = '加载失败';
    }
}

function hideStates() {
    ['errorState', 'emptyState', 'noResults'].forEach((id) => { $(id).hidden = true; });
}

function showSkeleton(show) {
    let skeleton = $('skeletonGrid');
    if (show) {
        if (!skeleton) {
            skeleton = document.createElement('div');
            skeleton.className = 'skeleton-grid';
            skeleton.id = 'skeletonGrid';
            skeleton.innerHTML = Array.from({ length: 8 }, () => `
                <div class="sk-card">
                    <div class="sk-row">
                        <div class="sk-icon"></div>
                        <div class="sk-line"></div>
                    </div>
                    <div class="sk-block w70"></div>
                    <div class="sk-block w45"></div>
                </div>`).join('');
            $('cardGrid').before(skeleton);
        }
        skeleton.hidden = false;
    } else if (skeleton) {
        skeleton.hidden = true;
    }
}

// ---------- 过滤 ----------

function applyFilters() {
    const search = state.search.trim().toLowerCase();

    state.filtered = state.items.filter((item) => {
        if (item.hidden && !state.showHidden) return false;
        const haystacks = [
            item.title || '',
            item.description || '',
            item.url || '',
            ...(item.tags || [])
        ];
        const matchesSearch = haystacks.some((s) => String(s).toLowerCase().includes(search));
        const matchesTags = state.selectedTags.size === 0 ||
            Array.from(state.selectedTags).every((tag) => (item.tags || []).includes(tag));
        return matchesSearch && matchesTags;
    });

    renderToolbar();
    renderItems();
}

// ---------- 渲染 ----------

function renderSidebar() {
    const counts = new Map();
    state.items.forEach((item) => {
        (item.tags || []).forEach((tag) => counts.set(tag, (counts.get(tag) || 0) + 1));
    });

    const nav = $('tagNav');
    // 按使用次数从多到少排（常用的标签排前面），次数相同再按拼音
    const tags = Array.from(counts.keys()).sort((a, b) =>
        (counts.get(b) - counts.get(a)) || a.localeCompare(b, 'zh')
    );

    const hasFilter = state.selectedTags.size > 0 || state.search.trim() !== '';
    $('tagClearBtn').hidden = !hasFilter;

    nav.innerHTML = `
        <button class="tag-item${state.selectedTags.size === 0 ? ' selected' : ''}" data-tag="">
            <span class="tag-name">全部</span>
            <span class="tag-count">${state.items.length}</span>
        </button>
        ${tags.map((tag) => `
            <button class="tag-item${state.selectedTags.has(tag) ? ' selected' : ''}" data-tag="${escapeHtml(tag)}">
                <span class="tag-name">${escapeHtml(tag)}</span>
                <span class="tag-count">${counts.get(tag)}</span>
            </button>`).join('')}
    `;
}

function renderToolbar() {
    const total = state.items.length;
    const matched = state.filtered.length;
    const hasFilter = state.selectedTags.size > 0 || state.search.trim() !== '';
    $('resultInfo').textContent = hasFilter ? `匹配 ${matched} / ${total} 条` : `共 ${total} 条收藏`;

    // 激活中的筛选条件 chips
    const chips = [];
    if (state.showHidden) {
        chips.push(`<span class="filter-chip filter-chip-hidden">含隐藏内容
            <button data-clear-hidden aria-label="不再显示隐藏内容">✕</button></span>`);
    }
    if (state.search.trim()) {
        chips.push(`<span class="filter-chip">搜索：${escapeHtml(state.search.trim())}
            <button data-clear-search aria-label="清除搜索">✕</button></span>`);
    }
    state.selectedTags.forEach((tag) => {
        chips.push(`<span class="filter-chip">${escapeHtml(tag)}
            <button data-remove-tag="${escapeHtml(tag)}" aria-label="移除标签">✕</button></span>`);
    });
    $('activeFilters').innerHTML = chips.join('');

    $('viewGridBtn').classList.toggle('active', state.view === 'grid');
    $('viewListBtn').classList.toggle('active', state.view === 'list');
    $('cardGrid').hidden = state.view !== 'grid';
    $('rowList').hidden = state.view !== 'list';
}

function tagChipsHtml(item, limit) {
    const tags = (item.tags || []).slice(0, limit).map((tag) =>
        `<span class="mini-tag">${escapeHtml(tag)}</span>`).join('');
    return tags;
}

function cardHtml(item) {
    const domain = domainOf(item.url);
    const hiddenClass = item.hidden ? ' is-hidden' : '';
    const hiddenBadge = item.hidden ? '<span class="hidden-badge">已隐藏</span>' : '';
    const actions = `
        <div class="card-actions">
            ${item.url && isSafeUrl(item.url)
                ? `<a class="icon-btn" data-action="visit" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="访问链接" title="访问链接">${ICON_VISIT}</a>`
                : ''}
            <button class="icon-btn" data-action="copy" aria-label="复制链接" title="复制链接">${ICON_COPY}</button>
        </div>`;

    return `
        <article class="card${hiddenClass}" data-id="${item.id}" tabindex="0">
            ${DRAG_HANDLE}
            <div class="card-head">
                <span class="card-icon">${iconHtml(item.icon, item.title)}</span>
                <h3 class="card-title">${escapeHtml(item.title)}</h3>
            </div>
            ${item.description ? `<p class="card-desc">${escapeHtml(item.description)}</p>` : ''}
            <div class="card-foot">
                <div class="card-tags">
                    ${hiddenBadge}
                    ${tagChipsHtml(item, 3)}
                    ${domain ? `<span class="card-domain">${escapeHtml(domain)}</span>` : ''}
                </div>
                ${actions}
            </div>
        </article>`;
}

function rowHtml(item) {
    const domain = domainOf(item.url);
    const hiddenClass = item.hidden ? ' is-hidden' : '';
    const hiddenBadge = item.hidden ? '<span class="hidden-badge">已隐藏</span>' : '';
    return `
        <div class="row${hiddenClass}" data-id="${item.id}" tabindex="0">
            ${DRAG_HANDLE}
            <span class="row-icon">${iconHtml(item.icon, item.title)}</span>
            <div class="row-main">
                <span class="row-title">${escapeHtml(item.title)}</span>
                ${item.description ? `<span class="row-desc">${escapeHtml(item.description)}</span>` : ''}
            </div>
            <div class="row-tags">${hiddenBadge}${tagChipsHtml(item, 2)}</div>
            ${domain ? `<span class="row-domain">${escapeHtml(domain)}</span>` : ''}
            <div class="row-actions">
                ${item.url && isSafeUrl(item.url)
                    ? `<a class="icon-btn" data-action="visit" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="访问链接" title="访问链接">${ICON_VISIT}</a>`
                    : ''}
                <button class="icon-btn" data-action="copy" aria-label="复制链接" title="复制链接">${ICON_COPY}</button>
            </div>
        </div>`;
}

function renderItems() {
    hideStates();
    const grid = $('cardGrid');
    const list = $('rowList');

    if (state.items.length === 0) {
        grid.innerHTML = '';
        list.innerHTML = '';
        $('emptyState').hidden = false;
        return;
    }

    if (state.filtered.length === 0) {
        grid.innerHTML = '';
        list.innerHTML = '';
        $('noResults').hidden = false;
        return;
    }

    const html = state.filtered
        .map(state.view === 'grid' ? cardHtml : rowHtml)
        .join('');
    grid.innerHTML = state.view === 'grid' ? html : '';
    list.innerHTML = state.view === 'list' ? html : '';
}

// ---------- 拖拽排序 ----------
// 点列表上方的「调整顺序」进入排序模式，拖动卡片 / 列表行右上角的把手调整位置，
// 松手后按 DOM 顺序合并回 state.items，并把整份顺序 POST 到 /api/favorites/reorder。
// 筛选状态下也能拖动：只重排可见条目，未显示的条目位置保持不变。

const sortDrag = {
    active: false,
    pointerId: null,
    item: null,
    container: null,
    startOrder: '',
    lastX: 0,
    lastY: 0,
    scrollSpeed: 0,
    scrollRaf: 0,
};

let orderSaveChain = Promise.resolve(); // 串行保存，避免多次拖拽的请求乱序落库
let orderSaveSeq = 0;

function setSortHint(kind, message) {
    const hint = $('sortHint');
    if (!hint) return;
    hint.className = `sort-hint${kind ? ` ${kind}` : ''}`;
    $('sortHintText').textContent = message || '';
}

function setSortUi(active) {
    state.sorting = active;
    document.body.classList.toggle('is-sorting', active);
    const btn = $('sortBtn');
    if (btn) {
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.setAttribute('aria-label', active ? '完成排序' : '调整顺序');
        btn.title = active ? '退出排序（顺序已自动保存）' : '拖动调整收藏顺序（需管理登录）';
        const label = btn.querySelector('span');
        if (label) label.textContent = active ? '完成' : '调整顺序';
    }
    const hint = $('sortHint');
    if (hint) {
        hint.hidden = !active;
        if (active) setSortHint('', '拖动卡片右上角的把手调整顺序；也可聚焦卡片按方向键移动，改动自动保存');
    }
}

async function toggleSortMode() {
    if (state.sorting) {
        setSortUi(false);
        toast('已退出排序');
        return;
    }
    if (!state.items.length) {
        toast('还没有收藏可以排序');
        return;
    }
    const password = await ensurePassword('调整收藏顺序');
    if (!password) return;
    setSortUi(true);
}

function itemOrderOf(container) {
    return [...container.children]
        .filter((el) => el.dataset && el.dataset.id)
        .map((el) => Number(el.dataset.id));
}

function onDragPointerDown(e) {
    if (!state.sorting || sortDrag.active || e.button !== 0) return;
    const handle = e.target.closest('[data-drag-handle]');
    if (!handle) return;
    const item = handle.closest('[data-id]');
    if (!item || !item.parentElement) return;

    e.preventDefault();
    sortDrag.active = true;
    sortDrag.pointerId = e.pointerId;
    sortDrag.item = item;
    sortDrag.container = item.parentElement;
    sortDrag.startOrder = itemOrderOf(item.parentElement).join(',');
    sortDrag.lastX = e.clientX;
    sortDrag.lastY = e.clientY;

    item.classList.add('is-dragging');
    document.body.classList.add('is-dragging-entry');
    try { item.setPointerCapture(e.pointerId); } catch { /* 不支持指针捕获时靠文档监听 */ }
    document.addEventListener('pointermove', onDragPointerMove);
    document.addEventListener('pointerup', onDragPointerUp);
    document.addEventListener('pointercancel', onDragPointerUp);
}

/** 根据指针位置把被拖条目插到目标条目的前/后（网格同一行按横向中线，其余按纵向中线） */
function reorderAt(x, y) {
    const { item, container } = sortDrag;
    if (!sortDrag.active || !item || !container) return;
    const under = document.elementFromPoint(x, y);
    const target = under && under.closest('[data-id]');
    if (!target || target === item || target.parentElement !== container) return;

    const rect = target.getBoundingClientRect();
    // 网格：同一行按横向中线判断前后，跨行按纵向中线；列表：始终按纵向中线
    const sameRow = container.id === 'cardGrid' && y >= rect.top && y <= rect.bottom;
    const before = sameRow
        ? x < rect.left + rect.width / 2
        : y < rect.top + rect.height / 2;
    if (before) container.insertBefore(item, target);
    else container.insertBefore(item, target.nextSibling);
}

function onDragPointerMove(e) {
    if (!sortDrag.active || e.pointerId !== sortDrag.pointerId) return;
    e.preventDefault();
    sortDrag.lastX = e.clientX;
    sortDrag.lastY = e.clientY;
    reorderAt(e.clientX, e.clientY);
    updateAutoScroll(e.clientY);
}

/** 拖到视口上下边缘时自动滚页，长列表也能一次拖到底 */
function updateAutoScroll(y) {
    const margin = 90;
    if (y < margin) sortDrag.scrollSpeed = -Math.ceil((margin - y) / 4);
    else if (y > window.innerHeight - margin) {
        sortDrag.scrollSpeed = Math.ceil((y - (window.innerHeight - margin)) / 4);
    } else {
        sortDrag.scrollSpeed = 0;
    }

    if (sortDrag.scrollSpeed && !sortDrag.scrollRaf) {
        sortDrag.scrollRaf = requestAnimationFrame(autoScrollStep);
    } else if (!sortDrag.scrollSpeed && sortDrag.scrollRaf) {
        cancelAnimationFrame(sortDrag.scrollRaf);
        sortDrag.scrollRaf = 0;
    }
}

function autoScrollStep() {
    sortDrag.scrollRaf = 0;
    if (!sortDrag.active || !sortDrag.scrollSpeed) return;
    window.scrollBy(0, sortDrag.scrollSpeed);
    reorderAt(sortDrag.lastX, sortDrag.lastY);
    sortDrag.scrollRaf = requestAnimationFrame(autoScrollStep);
}

/** 把当前视图（可能被筛选）的 DOM 顺序合并回完整列表，未显示条目的位置保持不变 */
function syncOrderFromDom(container) {
    const domIds = itemOrderOf(container);
    const idSet = new Set(domIds);
    const orderedVisible = domIds
        .map((id) => state.items.find((item) => item.id === id))
        .filter(Boolean);

    let cursor = 0;
    state.items = state.items.map((item) =>
        idSet.has(item.id) && cursor < orderedVisible.length
            ? orderedVisible[cursor++]
            : item
    );
    state.filtered = orderedVisible;
}

/** 键盘排序：把聚焦的卡片向前 / 后移动一格，并走同一套保存流程 */
function moveEntryByKeyboard(entry, direction) {
    const container = entry.parentElement;
    if (!container) return;
    if (direction < 0) {
        const prev = entry.previousElementSibling;
        if (!prev || !prev.dataset || !prev.dataset.id) return;
        container.insertBefore(entry, prev);
    } else {
        const next = entry.nextElementSibling;
        if (!next || !next.dataset || !next.dataset.id) return;
        container.insertBefore(next, entry);
    }
    syncOrderFromDom(container);
    // 移动 DOM 节点后浏览器可能丢失焦点，显式还回去，方便连续按方向键
    entry.focus({ preventScroll: true });
    queueOrderSave();
}

function onDragPointerUp(e) {
    if (!sortDrag.active) return;
    if (e.pointerId !== undefined && e.pointerId !== sortDrag.pointerId) return;

    const { item, container, startOrder, pointerId } = sortDrag;
    sortDrag.active = false;
    sortDrag.pointerId = null;
    sortDrag.item = null;
    sortDrag.container = null;
    sortDrag.scrollSpeed = 0;
    if (sortDrag.scrollRaf) {
        cancelAnimationFrame(sortDrag.scrollRaf);
        sortDrag.scrollRaf = 0;
    }
    document.removeEventListener('pointermove', onDragPointerMove);
    document.removeEventListener('pointerup', onDragPointerUp);
    document.removeEventListener('pointercancel', onDragPointerUp);
    document.body.classList.remove('is-dragging-entry');

    if (item) {
        item.classList.remove('is-dragging');
        if (pointerId !== null) {
            try { item.releasePointerCapture(pointerId); } catch { /* 已经释放 */ }
        }
    }
    if (!container || !item) return;

    const nextOrder = itemOrderOf(container).join(',');
    if (nextOrder === startOrder) return; // 没有移动就不发请求
    syncOrderFromDom(container);
    queueOrderSave();
}

let orderSaveTimer = null;

function queueOrderSave() {
    // 连续拖动 / 连按方向键时合并成一次保存，只发送最新的完整顺序
    clearTimeout(orderSaveTimer);
    if (state.sorting) setSortHint('fetching', '正在保存顺序…');
    orderSaveTimer = setTimeout(() => {
        const ids = state.items.map((item) => item.id);
        orderSaveChain = orderSaveChain
            .then(() => sendOrder(ids))
            .catch(() => { /* sendOrder 自己会提示，链不能断 */ });
    }, 300);
}

function postOrder(ids, password) {
    return fetch(`${API_URL}/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-fav-key': password },
        body: JSON.stringify({ order: ids })
    });
}

async function sendOrder(ids) {
    const seq = ++orderSaveSeq;
    if (state.sorting) setSortHint('fetching', '正在保存顺序…');

    try {
        let response = await postOrder(ids, getPassword());
        if (response.status === 401 || response.status === 403) {
            // SSO 会话过期：重新登录后自动重试一次
            clearPassword();
            const password = await ensurePassword('保存排序');
            if (!password) throw new Error('管理登录已失效，顺序未保存');
            response = await postOrder(ids, password);
        }
        const body = await response.json().catch(() => null);
        if (!response.ok || !body || !body.success) {
            throw new Error((body && body.error) || `顺序保存失败（${response.status}）`);
        }
        if (state.sorting && seq === orderSaveSeq) setSortHint('success', '顺序已保存');
    } catch (err) {
        const message = err && err.message ? err.message : '顺序保存失败，请稍后再试';
        if (state.sorting && seq === orderSaveSeq) setSortHint('error', message);
        else toast(message);
    }
}

// ---------- 详情抽屉 ----------

function findItem(id) {
    return state.items.find((item) => item.id === id);
}

function drawerHtml(item) {
    const domain = domainOf(item.url);
    const tags = (item.tags || []).map((tag) =>
        `<span class="mini-tag">${escapeHtml(tag)}</span>`).join('');
    const hiddenBadge = item.hidden ? '<span class="hidden-badge">已隐藏</span>' : '';

    return `
        <header class="drawer-head">
            <span class="drawer-icon">${iconHtml(item.icon, item.title)}</span>
            <div class="drawer-title-wrap">
                <div class="drawer-title-row">
                    <h2 class="drawer-title">${escapeHtml(item.title)}</h2>
                    ${hiddenBadge}
                </div>
                ${domain && isSafeUrl(item.url)
                    ? `<a class="drawer-domain" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(domain)}</a>`
                    : ''}
            </div>
            <button class="icon-btn" id="drawerCloseBtn" aria-label="关闭详情">✕</button>
        </header>
        <div class="drawer-body">
            ${item.description ? `<p class="drawer-desc">${escapeHtml(item.description)}</p>` : ''}
            ${tags ? `<div class="drawer-tags">${tags}</div>` : ''}
            <div class="drawer-meta">收藏于 ${formatCreatedAt(item.createdAt)}</div>
            ${item.content ? `<div class="md">${parseMarkdown(item.content)}</div>` : ''}
        </div>
        <footer class="drawer-foot">
            <button class="btn btn-secondary" id="drawerCopyBtn" title="复制链接">复制</button>
            <button class="btn btn-secondary" id="drawerEditBtn" title="编辑收藏">编辑</button>
            <button class="btn btn-secondary" id="drawerHideBtn" title="${item.hidden ? '取消隐藏，让这条收藏重新出现在列表里' : '隐藏这条收藏，默认不在列表里显示'}">${item.hidden ? '取消隐藏' : '隐藏'}</button>
            <button class="btn btn-danger" id="drawerDeleteBtn" title="删除收藏">删除</button>
            ${item.url && isSafeUrl(item.url)
                ? `<a class="btn btn-primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">访问 ↗</a>`
                : ''}
        </footer>`;
}

function openDrawer(id) {
    const item = findItem(id);
    if (!item) return;
    state.drawerId = id;
    $('drawer').innerHTML = drawerHtml(item);
    $('drawer').setAttribute('aria-hidden', 'false');
    const backdrop = $('drawerBackdrop');
    backdrop.hidden = false;
    requestAnimationFrame(() => document.body.classList.add('drawer-open'));
}

function closeDrawer() {
    if (state.drawerId === null) return;
    state.drawerId = null;
    document.body.classList.remove('drawer-open');
    $('drawer').setAttribute('aria-hidden', 'true');
    setTimeout(() => { $('drawerBackdrop').hidden = true; }, 260);
}

/** 抽屉里的隐藏 / 取消隐藏：用完整字段 PUT，避免覆盖掉其他内容 */
async function toggleDrawerHidden() {
    const item = findItem(state.drawerId);
    if (!item) return;
    const nextHidden = !item.hidden;
    const password = await ensurePassword(nextHidden ? '隐藏收藏' : '取消隐藏');
    if (!password) return;

    const btn = $('drawerHideBtn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = '处理中…';
    }

    try {
        const response = await fetch(`${API_URL}/${item.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'x-fav-key': password },
            body: JSON.stringify({
                title: item.title,
                url: item.url,
                icon: item.icon,
                description: item.description,
                tags: item.tags || [],
                content: item.content || '',
                hidden: nextHidden
            })
        });
        const body = await response.json().catch(() => null);

        if (response.status === 200 && body && body.success) {
            const index = state.items.findIndex((it) => it.id === item.id);
            if (nextHidden && !state.showHidden) {
                if (index !== -1) state.items.splice(index, 1);
            } else if (index !== -1) {
                state.items[index] = body.data;
            }
            renderSidebar();
            applyFilters();
            closeDrawer();
            toast(nextHidden ? '已隐藏这条收藏（加 ?hidden=1 查看）' : '已取消隐藏');
            return;
        }
        if (response.status === 403) {
            clearPassword();
            toast('管理登录已失效，请重新解锁');
            requestPassword('重新解锁');
        } else {
            toast((body && body.error) || `操作失败（${response.status}）`);
        }
    } catch {
        toast('网络错误，请稍后再试');
    }

    if (btn) {
        btn.disabled = false;
        btn.textContent = nextHidden ? '隐藏' : '取消隐藏';
    }
}

// ---------- 复制链接 / 删除确认 ----------

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        // 兼容不支持 Clipboard API 的环境
        const input = document.createElement('textarea');
        input.value = text;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        const ok = document.execCommand && document.execCommand('copy');
        document.body.removeChild(input);
        return ok;
    }
}

function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.hidden = false;
    requestAnimationFrame(() => document.body.classList.add('toast-open'));
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
        document.body.classList.remove('toast-open');
        setTimeout(() => { el.hidden = true; }, 220);
    }, 2200);
}

// 删除采用两步确认：第一次点把按钮变成「确认删除？」，4 秒内再点才真正执行
let deleteArmedTimer = null;

function resetDeleteArmed() {
    clearTimeout(deleteArmedTimer);
    const btn = document.getElementById('drawerDeleteBtn');
    if (btn) {
        btn.textContent = '删除';
        btn.classList.remove('armed');
        btn.disabled = false;
    }
}

async function handleDeleteClick(deleteBtn) {
    if (!deleteBtn.classList.contains('armed')) {
        deleteBtn.classList.add('armed');
        deleteBtn.textContent = '确认删除？';
        clearTimeout(deleteArmedTimer);
        deleteArmedTimer = setTimeout(resetDeleteArmed, 4000);
        return;
    }

    const item = findItem(state.drawerId);
    if (!item) return;
    const password = await ensurePassword('删除收藏');
    if (!password) {
        resetDeleteArmed();
        return;
    }

    deleteBtn.disabled = true;
    deleteBtn.textContent = '删除中…';
    try {
        const response = await fetch(`${API_URL}/${item.id}`, {
            method: 'DELETE',
            headers: { 'x-fav-key': password }
        });
        const body = await response.json().catch(() => null);

        if (response.status === 200 && body && body.success) {
            state.items = state.items.filter((it) => it.id !== item.id);
            renderSidebar();
            applyFilters();
            // 必须先关抽屉再清理状态；反过来 closeDrawer 会因"无打开抽屉"直接返回，
            // 导致抽屉卡在屏幕上关不掉（E2E 抓到过这个 bug）
            closeDrawer();
            toast('已删除');
            return;
        }
        if (response.status === 403) {
            clearPassword();
            toast('管理密码已失效，请重新解锁');
            requestPassword('重新解锁');
        } else {
            toast((body && body.error) || `删除失败（${response.status}）`);
        }
    } catch {
        toast('网络错误，请稍后再试');
    }
    resetDeleteArmed();
}

// ---------- 新增 / 编辑收藏模态框 ----------

let formScrollTop = 0; // 从预览面板返回编辑时恢复原来的滚动位置

function openModal(item = null) {
    state.editingId = item ? item.id : null;
    $('modalTitle').textContent = item ? '编辑收藏' : '新增收藏';
    setSubmitLabel();
    setUrlHint('', '');
    setTagsHint('', '');
    resetTagSuggestState();
    setFormStatus('');
    showFormPanel(true);

    if (item) {
        // 编辑：把现有内容灌进表单；icon 的默认值 🎯 也显示出来，
        // 这样自动填充就不会把它当成"空字段"去抓 favicon
        $('itemTitle').value = item.title || '';
        $('itemUrl').value = item.url || '';
        $('itemIcon').value = item.icon || '';
        $('itemTags').value = (item.tags || []).join(', ');
        $('itemDescription').value = item.description || '';
        $('itemContent').value = item.content || '';
        $('itemHidden').checked = Boolean(item.hidden);
    } else {
        // 新增：清空上次编辑残留的内容
        $('itemTitle').value = '';
        $('itemUrl').value = '';
        $('itemIcon').value = '';
        $('itemTags').value = '';
        $('itemDescription').value = '';
        $('itemContent').value = '';
        $('itemHidden').checked = false;
    }

    syncFormMeta(); // 字数统计 + 图标预览

    const backdrop = $('modalBackdrop');
    backdrop.hidden = false;
    requestAnimationFrame(() => document.body.classList.add('modal-open'));
    // 输入顺序从链接开始：新增时聚焦链接；编辑时多半是改标题，聚焦标题
    setTimeout(() => (state.editingId ? $('itemTitle') : $('itemUrl')).focus(), 220);
}

function closeModal() {
    state.editingId = null;
    resetTagSuggestState();
    clearTimeout(iconPreviewTimer);
    document.body.classList.remove('modal-open');
    setTimeout(() => { $('modalBackdrop').hidden = true; }, 220);
}

function showFormPanel(resetScroll = false) {
    $('previewPanel').hidden = true;
    $('addItemForm').hidden = false;
    if (resetScroll) formScrollTop = 0;
    const body = $('addItemForm').querySelector('.modal-body');
    if (body) body.scrollTop = formScrollTop;
}

function setFormStatus(kind, message) {
    const status = $('formStatus');
    status.className = `form-status${kind ? ` ${kind}` : ''}${message ? ' show' : ''}`;
    status.textContent = message || '';
}

function setSubmitLabel() {
    const label = state.editingId ? '保存修改' : '保存收藏';
    $('submitBtn').textContent = label;
    $('previewSaveBtn').textContent = label;
}

function setSubmitting(busy) {
    $('submitBtn').disabled = busy;
    $('previewSaveBtn').disabled = busy;
    if (busy) {
        $('submitBtn').textContent = '保存中…';
        $('previewSaveBtn').textContent = '保存中…';
    } else {
        setSubmitLabel();
    }
}

/** 出错时统一处理：如果当前停在预览面板，先切回编辑表单，错误信息才看得见 */
function showFormError(message) {
    if ($('addItemForm').hidden) showFormPanel();
    setFormStatus('error', message);
}

// ---------- 字数统计 & 图标实时预览 ----------

function updateCounters() {
    const titleCount = $('titleCount');
    const descCount = $('descCount');
    if (titleCount) {
        const len = $('itemTitle').value.length;
        titleCount.textContent = `${len} / 120`;
        titleCount.classList.toggle('at-limit', len >= 120);
    }
    if (descCount) {
        const len = $('itemDescription').value.length;
        descCount.textContent = `${len} / 300`;
        descCount.classList.toggle('at-limit', len >= 300);
    }
}

let iconPreviewSeq = 0; // 每次预览请求自增；过期的图片加载回调直接丢弃
let iconPreviewTimer = null;
let iconFetching = false; // 正在抓取站点信息

function setIconHint(kind, message) {
    const hint = $('iconHint');
    if (!hint) return;
    hint.className = `url-hint${kind ? ` ${kind}` : ''}`;
    hint.textContent = message || '';
}

function setIconPreviewTile(kind, content) {
    const tile = $('iconPreview');
    if (!tile) return;
    tile.className = `icon-preview${kind ? ` ${kind}` : ''}`;
    tile.textContent = '';
    if (content instanceof Node) tile.appendChild(content);
    else tile.textContent = content;
}

/**
 * 图标预览：抓取或手填图标后立即看到实际效果。
 *   空           → 默认 🎯（虚线框表示未设置）
 *   emoji / 文字 → 直接显示，与卡片渲染保持一致
 *   http(s) / data:image → 真实加载图片；加载中显示 …，失败给出红色提示，
 *   避免保存后才发现是裂图。
 */
function updateIconPreview() {
    if (!$('iconPreview')) return;
    const raw = $('itemIcon').value.trim();
    const seq = ++iconPreviewSeq;

    if (!raw) {
        if (iconFetching) {
            setIconPreviewTile('is-loading', '…');
            setIconHint('fetching', '正在抓取站点图标…');
        } else {
            setIconPreviewTile('is-default', '🎯');
            setIconHint('', '留空使用默认 🎯');
        }
        return;
    }

    if (!/^(https?:\/\/|data:image\/)/i.test(raw)) {
        setIconPreviewTile('', raw);
        setIconHint('', '');
        return;
    }

    const img = new Image();
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    setIconPreviewTile('is-loading', '…');
    setIconHint('fetching', '正在加载图标…');
    img.onload = () => {
        if (seq !== iconPreviewSeq) return; // 图标已经又改过了
        setIconPreviewTile('', img);
        setIconHint('success', '图标已加载');
    };
    img.onerror = () => {
        if (seq !== iconPreviewSeq) return;
        setIconPreviewTile('is-error', '!');
        setIconHint('error', '图片无法加载，请检查图标地址');
    };
    img.src = raw;
}

/** 用户输入图标：图片地址稍作防抖，避免敲到一半的 URL 反复报错/发请求；emoji 立即刷新 */
function handleIconInput() {
    clearTimeout(iconPreviewTimer);
    const raw = $('itemIcon').value.trim();
    // 图片地址，以及正在敲的协议前缀（h / ht / https: …）都等输入停顿后再判定，
    // 避免把半截字母先当成文字图标预览；emoji / 中文立即刷新
    const maybeImage = /^(https?:\/\/|data:image\/)/i.test(raw) ||
        /^[a-z][a-z0-9+.-]*(:(\/\/?)?)?$/i.test(raw);
    if (maybeImage) {
        iconPreviewSeq++; // 作废还在加载中的旧图片回调
        setIconPreviewTile('is-loading', '…');
        setIconHint('fetching', '正在加载图标…');
        iconPreviewTimer = setTimeout(updateIconPreview, 350);
    } else {
        updateIconPreview();
    }
}

/** 代码改了图标值后立即刷新预览（不等输入防抖） */
function refreshIconPreview() {
    clearTimeout(iconPreviewTimer);
    updateIconPreview();
}

/** 抓取站点信息期间：只有图标框为空时预览区才显示"抓取中"，已有内容不受影响 */
function setIconFetching(busy) {
    iconFetching = busy;
    if (!$('itemIcon').value.trim()) refreshIconPreview();
}

function syncFormMeta() {
    updateCounters();
    refreshIconPreview();
}

// ---------- 链接自动填充 / 手动抓取（站点标题 / 描述 / 图标） ----------

let urlFetchTimer = null;
let afterUnlockAction = null; // 解锁成功后要续跑的动作：'auto' / 'manual'

function setUrlHint(kind, message) {
    const hint = $('urlFetchHint');
    hint.className = `url-hint${kind ? ` ${kind}` : ''}`;
    hint.textContent = message || '';
}

function currentFetchUrl() {
    const inputValue = $('itemUrl').value.trim();
    if (!inputValue) return null;
    // 容忍不带协议的输入（example.com → https://example.com）
    const fetchUrl = /^https?:\/\//i.test(inputValue) ? inputValue : 'https://' + inputValue;
    return isSafeUrl(fetchUrl) ? { inputValue, fetchUrl } : null;
}

/**
 * 抓取站点信息并填充。applyMode：
 *   'auto'   只填空字段（新增时自动触发，绝不覆盖已填内容）
 *   'manual' 用户点了「抓取信息」按钮，按抓取结果明确覆盖
 */
async function fetchAndApplySiteInfo(applyMode, inputValue, fetchUrl) {
    setUrlHint('fetching', '🔍 正在获取站点信息…');
    setIconFetching(true);
    try {
        let password = getPassword();
        let response = await fetch(`/api/preview?url=${encodeURIComponent(fetchUrl)}`, {
            headers: { 'x-fav-key': password }
        });
        let body = await response.json().catch(() => null);

        if (response.status === 403) {
            // 密码失效（后台改过密码）：弹解锁框，成功后重试一次
            clearPassword();
            setUrlHint('error', '管理密码已失效，请在弹窗中重新输入');
            password = await requestPassword('重新解锁');
            if (!password) { setUrlHint('', ''); return; }
            response = await fetch(`/api/preview?url=${encodeURIComponent(fetchUrl)}`, {
                headers: { 'x-fav-key': password }
            });
            body = await response.json().catch(() => null);
            if (response.status === 403) {
                setUrlHint('error', '管理密码仍无效，请检查 Cloudflare Secret');
                return;
            }
        }
        if (!response.ok || !body || !body.success) { setUrlHint('', ''); return; }
        if ($('itemUrl').value.trim() !== inputValue) {
            // 链接已经改了，丢弃过期结果
            setUrlHint('', '');
            return;
        }

        const { title, description, icon } = body.data;
        if (applyMode === 'auto') {
            const filled = [];
            if (title && !$('itemTitle').value.trim()) { $('itemTitle').value = title; filled.push('标题'); }
            if (description && !$('itemDescription').value.trim()) { $('itemDescription').value = description; filled.push('描述'); }
            if (icon && !$('itemIcon').value.trim()) { $('itemIcon').value = icon; filled.push('图标'); }
            if (filled.length) {
                setUrlHint('success', `✨ 已自动填充：${filled.join('、')}（可自由修改）`);
            } else {
                setUrlHint('', '');
            }
        } else {
            // 手动刷新 = 明确意图，按抓取结果覆盖；站点没图标就回到默认 🎯
            let applied = [];
            if (title) { $('itemTitle').value = title; applied.push('标题'); }
            if (description) { $('itemDescription').value = description; applied.push('描述'); }
            $('itemIcon').value = icon || '🎯';
            applied.push('图标');
            setUrlHint('success', `🔄 已按抓取结果覆盖：${applied.join('、')}`);
        }
        syncFormMeta(); // 可能改动了标题/描述/图标：刷新字数和图标预览

        if (applyMode === 'auto' && !state.editingId && !$('itemTags').value.trim()) {
            // 站点信息填好后，标签为空就顺带让 AI 推荐（静默进行，失败不打扰）
            suggestTags('auto');
        }
    } catch {
        if (applyMode === 'manual') {
            setUrlHint('error', '网络错误，刷新失败');
        } else {
            setUrlHint('', ''); // 自动抓取失败不打扰用户，表单照常手填
        }
    } finally {
        setIconFetching(false);
    }
}

// 自动填充：只在「新增模式 + 标题/描述/图标全空」时触发；
// 编辑时改链接绝不自动覆盖（要用 🔄 按钮手动刷新）
const autofillFromUrl = debounce(() => {
    if (state.editingId) { setUrlHint('', ''); return; }
    const cur = currentFetchUrl();
    if (!cur) { setUrlHint('', ''); return; }

    if (!getPassword()) {
        setUrlHint('action', '🔒 解锁管理后即可自动获取站点信息（点击解锁）');
        return;
    }

    // 三字段都有内容就不浪费请求
    if ($('itemTitle').value.trim() && $('itemDescription').value.trim() && $('itemIcon').value.trim()) {
        return;
    }

    fetchAndApplySiteInfo('auto', cur.inputValue, cur.fetchUrl);
}, 600);

// 手动刷新按钮：明确意图才覆盖；没解锁先弹解锁框，解锁后自动续跑
async function refreshFromSiteInfo() {
    const cur = currentFetchUrl();
    if (!cur) {
        setUrlHint('error', '先填写链接再抓取站点信息');
        return;
    }
    if (!getPassword()) {
        afterUnlockAction = 'manual';
        requestPassword('解锁管理');
        return;
    }
    $('siteInfoBtn').disabled = true;
    try {
        await fetchAndApplySiteInfo('manual', cur.inputValue, cur.fetchUrl);
    } finally {
        $('siteInfoBtn').disabled = false;
    }
}

// ---------- AI 推荐标签（Workers AI，按 Neurons 计费） ----------

const TAGS_API_URL = '/api/suggest-tags';
const MAX_TAGS_FIELD = 20; // 与后端 LIMITS.tagCount 保持一致
let tagsRequestId = 0; // 每次请求 / 开关弹窗自增；过期的响应直接丢弃
let tagsSuggesting = false;

function setTagsHint(kind, message) {
    const hint = $('tagsHint');
    if (!hint) return;
    hint.className = `url-hint${kind ? ` ${kind}` : ''}`;
    hint.textContent = message || '';
}

function resetTagSuggestState() {
    tagsRequestId++;
    tagsSuggesting = false;
    const btn = $('suggestTagsBtn');
    if (btn) btn.disabled = false;
}

/** 自动模式下出错不打扰用户；手动模式给出红色提示 */
function showSuggestFailure(mode, message) {
    if (mode === 'manual') setTagsHint(message ? 'error' : '', message || '');
    else setTagsHint('', '');
}

/**
 * 请求 AI 推荐标签并填入表单。
 *   'auto'   抓取站点信息后、标签为空时自动调用：只填空标签，失败静默
 *   'manual' 用户点「✨ AI 推荐标签」：把缺少的推荐词追加到现有标签
 */
async function suggestTags(mode) {
    if (tagsSuggesting) return;
    if (mode === 'auto' && $('itemTags').value.trim()) return;

    const title = $('itemTitle').value.trim();
    const url = $('itemUrl').value.trim();
    const description = $('itemDescription').value.trim();
    const content = $('itemContent').value.trim();

    if (mode === 'manual' && !title && !url && !description) {
        setTagsHint('error', '先填写标题、链接或描述再推荐标签');
        return;
    }

    const requestId = ++tagsRequestId;
    tagsSuggesting = true;
    const btn = $('suggestTagsBtn');
    if (btn) btn.disabled = true;
    setTagsHint('fetching', '✨ 正在用 AI 推荐标签…');

    const snapshot = [title, url, description].join('\n');

    try {
        const response = await fetch(TAGS_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, url, description, content })
        });
        const body = await response.json().catch(() => null);

        if (requestId !== tagsRequestId) return; // 弹窗已关闭 / 有更新的请求
        // 请求期间标题、链接或描述变了：推荐结果可能对不上，丢弃
        const now = [$('itemTitle').value.trim(), $('itemUrl').value.trim(), $('itemDescription').value.trim()].join('\n');
        if (now !== snapshot) {
            setTagsHint('', '');
            return;
        }

        if (!response.ok || !body || !body.success || !body.data || !Array.isArray(body.data.tags)) {
            showSuggestFailure(mode, (body && body.error) || `AI 推荐失败（${response.status}）`);
            return;
        }

        const suggested = body.data.tags.map((t) => String(t).trim()).filter(Boolean);
        const current = $('itemTags').value.split(',').map((t) => t.trim()).filter(Boolean);
        if (mode === 'auto' && current.length) {
            setTagsHint('', ''); // 自动模式只补空标签，用户已经填了就不动
            return;
        }

        const added = [];
        for (const tag of suggested) {
            if (current.length >= MAX_TAGS_FIELD) break;
            if (current.includes(tag)) continue;
            current.push(tag);
            added.push(tag);
        }
        if (!added.length) {
            if (mode === 'manual') {
                setTagsHint(suggested.length ? 'success' : '', suggested.length ? '✨ AI 推荐的标签都已填写' : '');
            } else {
                setTagsHint('', '');
            }
            return;
        }
        $('itemTags').value = current.join(', ');
        setTagsHint('success', `✨ AI 推荐标签：${suggested.join('、')}（可自由修改）`);
    } catch {
        showSuggestFailure(mode, '网络错误，AI 推荐失败');
    } finally {
        if (requestId === tagsRequestId) {
            tagsSuggesting = false;
            if (btn) btn.disabled = false;
        }
    }
}

// ---------- 批量 AI 重打标签 ----------
// 流程：勾选收藏 → 并发调用 /api/suggest-tags（每次一条，按 id 读库）→
// 逐条预览、可改标签 → 用现有 PUT /api/favorites/:id 批量写回。

const BATCH_CONCURRENCY = 3; // AI 推荐并发（文本生成限速 300 次/分钟）
const BATCH_SAVE_CONCURRENCY = 4; // 写回并发

const batchState = {
    items: [], // 打开时刷新到的全部收藏（含隐藏）
    selected: new Set(),
    filter: '',
    keepOld: false,
    results: [], // { id, title, oldTags, tags, status: pending|ok|error|applied, error, saveError, apply }
    cancelRequested: false,
    progressTotal: 0,
    progressDone: 0,
    applying: false,
};
let batchRunId = 0; // 每次生成 / 关弹窗自增；过期响应直接丢弃

function setBatchStatus(id, kind, message) {
    const el = $(id);
    if (!el) return;
    el.className = `form-status${kind ? ` ${kind}` : ''}${message ? ' show' : ''}`;
    el.textContent = message || '';
}

function parseTagInput(value) {
    const tags = [];
    for (const raw of String(value || '').split(/[,，]/)) {
        const tag = raw.trim();
        if (tag && !tags.includes(tag)) tags.push(tag);
    }
    return tags;
}

function mergeTagList(base, extra) {
    const out = [];
    for (const tag of [...base, ...extra]) {
        const t = String(tag).trim();
        if (t && !out.includes(t)) out.push(t);
    }
    return out.slice(0, MAX_TAGS_FIELD);
}

async function fetchAllItemsForBatch() {
    try {
        const response = await fetch(`${API_URL}?${HIDDEN_PARAM}=1&limit=1000`, {
            headers: { Accept: 'application/json' }
        });
        const payload = await response.json().catch(() => null);
        if (response.ok && payload && payload.success === true && Array.isArray(payload.data)) {
            return payload.data;
        }
    } catch {
        // 网络失败时退回当前列表
    }
    return state.items.slice();
}

function batchItemById(id) {
    return batchState.items.find((it) => it.id === id) ||
        state.items.find((it) => it.id === id) || null;
}

function showBatchStep(step) {
    $('batchSelectStep').hidden = step !== 'select';
    $('batchProgressStep').hidden = step !== 'progress';
    $('batchPreviewStep').hidden = step !== 'preview';
}

async function openBatchModal() {
    const password = await ensurePassword('批量重打标签');
    if (!password) return;
    batchState.items = await fetchAllItemsForBatch();
    if (!batchState.items.length) {
        toast('还没有收藏可以处理');
        return;
    }
    batchRunId++;
    batchState.selected = new Set();
    batchState.results = [];
    batchState.filter = '';
    batchState.keepOld = false;
    batchState.cancelRequested = false;
    batchState.applying = false;
    batchState.progressTotal = 0;
    batchState.progressDone = 0;
    $('batchFilterInput').value = '';
    $('batchKeepOld').checked = false;
    setBatchStatus('batchStatus', '', '');
    setBatchStatus('batchApplyStatus', '', '');
    renderBatchSelect();
    showBatchStep('select');
    $('batchBackdrop').hidden = false;
    requestAnimationFrame(() => document.body.classList.add('batch-open'));
    setTimeout(() => $('batchFilterInput').focus(), 180);
}

function closeBatchModal() {
    if (batchState.applying) return;
    batchRunId++;
    batchState.cancelRequested = true;
    batchState.selected = new Set();
    batchState.results = [];
    document.body.classList.remove('batch-open');
    setTimeout(() => { $('batchBackdrop').hidden = true; }, 220);
}

function batchVisibleItems() {
    const filter = batchState.filter.trim().toLowerCase();
    if (!filter) return batchState.items;
    return batchState.items.filter((item) =>
        [item.title || '', item.url || '', ...(item.tags || [])]
            .some((s) => String(s).toLowerCase().includes(filter))
    );
}

function renderBatchSelect() {
    const visible = batchVisibleItems();
    $('batchList').innerHTML = visible.length
        ? visible.map((item) => {
            const tags = item.tags || [];
            const checked = batchState.selected.has(item.id) ? ' checked' : '';
            const tagsHtml = tags.length
                ? tags.map((t) => `<span class="mini-tag">${escapeHtml(t)}</span>`).join('')
                : '<span class="batch-no-tags">无标签</span>';
            return `
                <label class="check-row batch-item">
                    <input type="checkbox" data-batch-select="${item.id}"${checked}>
                    <span class="check-text">
                        <span class="check-title batch-item-title">${escapeHtml(item.title)}${item.hidden ? ' <span class="hidden-badge">已隐藏</span>' : ''}</span>
                        <span class="check-hint batch-item-meta">${tagsHtml}</span>
                    </span>
                </label>`;
        }).join('')
        : '<p class="form-hint">没有匹配的收藏</p>';
    updateBatchSelectionUi();
}

function updateBatchSelectionUi() {
    const count = batchState.selected.size;
    $('batchSelectInfo').textContent = `共 ${batchState.items.length} 条收藏，已选 ${count} 条`;
    $('batchCostHint').textContent = count
        ? `预计消耗约 ${count * 2} Neurons（Workers AI 每天免费 10,000；一次推荐实测约 1.6–2 Neurons）`
        : '勾选要重新打标签的收藏。AI 只会给出建议，下一步可以逐条预览、修改后再生效。';
    $('batchStartBtn').disabled = count === 0;
    $('batchStartBtn').textContent = count ? `✨ 开始生成（${count} 条）` : '✨ 开始生成';
}

async function startBatchGeneration() {
    if (!batchState.selected.size) return;
    batchState.keepOld = $('batchKeepOld').checked;
    batchState.results = [...batchState.selected].map((id) => {
        const item = batchItemById(id);
        return {
            id,
            title: item ? item.title : `#${id}`,
            oldTags: item ? (item.tags || []).slice() : [],
            tags: [],
            status: 'pending',
            error: '',
            saveError: '',
            apply: true,
        };
    });
    await runBatchGeneration(batchState.results);
}

async function runBatchGeneration(rows) {
    const runId = ++batchRunId;
    batchState.cancelRequested = false;
    batchState.progressTotal = rows.length;
    batchState.progressDone = 0;
    for (const row of rows) {
        row.status = 'pending';
        row.error = '';
        row.saveError = '';
    }
    setBatchStatus('batchStatus', '', '');
    setBatchStatus('batchApplyStatus', '', '');
    showBatchStep('progress');
    updateBatchProgress();

    let cursor = 0;
    const worker = async () => {
        while (cursor < rows.length) {
            if (batchState.cancelRequested || runId !== batchRunId) return;
            const row = rows[cursor++];
            try {
                const response = await fetch(TAGS_API_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: row.id })
                });
                const body = await response.json().catch(() => null);
                if (runId !== batchRunId) return;
                if (response.ok && body && body.success && body.data && Array.isArray(body.data.tags)) {
                    const suggested = body.data.tags.map((t) => String(t).trim()).filter(Boolean);
                    row.tags = mergeTagList(batchState.keepOld ? row.oldTags : [], suggested);
                    row.apply = true;
                    row.status = 'ok';
                } else {
                    row.status = 'error';
                    row.error = (body && body.error) || `AI 推荐失败（${response.status}）`;
                    if (response.status === 401 || response.status === 403) {
                        batchState.cancelRequested = true;
                    }
                }
            } catch {
                if (runId !== batchRunId) return;
                row.status = 'error';
                row.error = '网络错误，AI 推荐失败';
            } finally {
                if (runId === batchRunId) {
                    batchState.progressDone++;
                    updateBatchProgress();
                }
            }
        }
    };
    await Promise.all(
        Array.from({ length: Math.min(BATCH_CONCURRENCY, rows.length) }, () => worker())
    );
    if (runId !== batchRunId) return;
    showBatchPreview();
}

function updateBatchProgress() {
    const total = batchState.progressTotal || 1;
    const done = batchState.progressDone;
    const percent = Math.min(100, Math.round((done / total) * 100));
    $('batchProgressFill').style.width = `${percent}%`;
    $('batchProgressText').textContent = batchState.cancelRequested
        ? `正在停止… 已完成 ${done} / ${total}`
        : `正在生成标签… ${done} / ${total}`;
    $('batchStopBtn').disabled = batchState.cancelRequested;
    $('batchStopBtn').textContent = batchState.cancelRequested ? '正在停止…' : '停止并查看已生成';
}

function showBatchPreview() {
    const okCount = batchState.results.filter((r) => r.status === 'ok').length;
    const errorCount = batchState.results.filter((r) => r.status === 'error').length;
    if (!okCount && !errorCount) {
        // 一条都没生成（比如立刻点了停止）：回到选择界面
        showBatchStep('select');
        renderBatchSelect();
        setBatchStatus('batchStatus', 'error', '没有生成任何标签，请重试');
        return;
    }
    renderBatchPreview();
    showBatchStep('preview');
}

function renderBatchPreview() {
    const rows = batchState.results.filter((r) => r.status === 'ok' || r.status === 'error');
    const okCount = rows.filter((r) => r.status === 'ok').length;
    const errorCount = rows.filter((r) => r.status === 'error').length;
    const pendingCount = batchState.results.length - rows.length;
    $('batchPreviewInfo').textContent = `已生成 ${okCount} 条建议` +
        (errorCount ? `，${errorCount} 条失败` : '') +
        (pendingCount > 0 ? `，${pendingCount} 条未处理` : '') +
        '（可修改标签后再应用）';

    const retryBtn = $('batchRetryBtn');
    if (retryBtn) retryBtn.hidden = errorCount === 0;

    $('batchPreviewList').innerHTML = rows.map((row) => {
        if (row.status === 'error') {
            return `
                <div class="batch-preview-item is-error" data-batch-row="${row.id}">
                    <div class="batch-preview-head is-static">
                        <span class="batch-preview-title">${escapeHtml(row.title)}</span>
                    </div>
                    <p class="url-hint error">${escapeHtml(row.error || '推荐失败')}</p>
                </div>`;
        }
        const oldHtml = row.oldTags.length
            ? row.oldTags.map((t) => `<span class="mini-tag">${escapeHtml(t)}</span>`).join('')
            : '<span class="batch-no-tags">无标签</span>';
        return `
            <div class="batch-preview-item" data-batch-row="${row.id}">
                <label class="batch-preview-head">
                    <input type="checkbox" data-batch-apply="${row.id}"${row.apply ? ' checked' : ''}>
                    <span class="batch-preview-title">${escapeHtml(row.title)}</span>
                </label>
                <div class="batch-preview-tags">
                    <span class="batch-old-tags">${oldHtml}</span>
                    <span class="batch-arrow" aria-hidden="true">→</span>
                    <input type="text" class="batch-tags-input" data-batch-tags="${row.id}" value="${escapeHtml(row.tags.join(', '))}" placeholder="用逗号分隔，留空表示清空标签">
                </div>
                ${row.saveError ? `<p class="url-hint error">${escapeHtml(row.saveError)}</p>` : ''}
            </div>`;
    }).join('');

    refreshBatchApplyUi();
}

function refreshBatchApplyUi() {
    const checks = [...$('batchPreviewList').querySelectorAll('[data-batch-apply]')];
    const checkedCount = checks.filter((cb) => cb.checked).length;
    const okCount = batchState.results.filter((r) => r.status === 'ok').length;
    const busy = batchState.applying;
    $('batchApplyBtn').disabled = busy || checkedCount === 0;
    $('batchApplyBtn').textContent = busy ? '正在保存…' : `应用更改（${checkedCount}）`;
    $('batchApplyAllBtn').disabled = busy || okCount === 0;
    $('batchApplyNoneBtn').disabled = busy || okCount === 0;
    $('batchBackBtn').disabled = busy;
    $('batchRetryBtn').disabled = busy;
    $('batchPreviewCancelBtn').disabled = busy;
}

function setBatchApplyAll(checked) {
    for (const row of batchState.results) {
        if (row.status === 'ok') row.apply = checked;
    }
    renderBatchPreview();
}

async function retryBatchFailed() {
    if (batchState.applying) return;
    const failed = batchState.results.filter((r) => r.status === 'error');
    if (!failed.length) return;
    await runBatchGeneration(failed);
}

async function applyBatchChanges() {
    if (batchState.applying) return;
    const rows = batchState.results.filter((r) => r.status === 'ok' && r.apply);
    if (!rows.length) {
        setBatchStatus('batchApplyStatus', 'error', '没有勾选要应用的收藏');
        return;
    }
    for (const row of rows) {
        if (row.tags.length > MAX_TAGS_FIELD) {
            setBatchStatus('batchApplyStatus', 'error', `「${row.title}」标签超过 ${MAX_TAGS_FIELD} 个，请先删减`);
            return;
        }
        const tooLong = row.tags.find((t) => t.length > 30);
        if (tooLong) {
            setBatchStatus('batchApplyStatus', 'error', `「${row.title}」有标签过长（最多 30 字）：${tooLong}`);
            return;
        }
        if (!batchItemById(row.id)) {
            setBatchStatus('batchApplyStatus', 'error', `「${row.title}」不存在（可能已被删除），请返回重选`);
            return;
        }
    }

    batchState.applying = true;
    setBatchStatus('batchApplyStatus', '', '');
    refreshBatchApplyUi();
    const password = getPassword();

    let success = 0;
    let failed = 0;
    let firstError = '';
    let cursor = 0;
    const worker = async () => {
        while (cursor < rows.length) {
            const row = rows[cursor++];
            const item = batchItemById(row.id);
            row.saveError = '';
            try {
                const { status, body } = await createFavorite({
                    title: item.title,
                    url: item.url,
                    icon: item.icon,
                    description: item.description,
                    tags: row.tags,
                    content: item.content || '',
                    hidden: Boolean(item.hidden)
                }, password, row.id);
                if (status === 200 && body && body.success) {
                    row.status = 'applied';
                    row.saveError = '';
                    item.tags = row.tags.slice();
                    const live = state.items.find((it) => it.id === row.id);
                    if (live) live.tags = row.tags.slice();
                    success++;
                } else {
                    row.saveError = (body && body.error) || `保存失败（${status}）`;
                    failed++;
                    if (!firstError) firstError = row.saveError;
                }
            } catch {
                row.saveError = '网络错误，请稍后再试';
                failed++;
                if (!firstError) firstError = row.saveError;
            }
        }
    };
    await Promise.all(
        Array.from({ length: Math.min(BATCH_SAVE_CONCURRENCY, rows.length) }, () => worker())
    );
    batchState.applying = false;

    if (success > 0) {
        renderSidebar();
        applyFilters();
    }
    // 勾选的都保存成功就收工；未勾选的（或 AI 失败的）直接跳过，不再弹窗打扰
    if (!failed) {
        closeBatchModal();
        toast(success ? `已更新 ${success} 条收藏的标签` : '没有应用任何更改');
        if (success > 0) loadFavorites();
        return;
    }
    renderBatchPreview();
    setBatchStatus('batchApplyStatus', 'error', `已更新 ${success} 条，${failed} 条保存失败：${firstError}`);
}

function previewItem() {
    const title = $('itemTitle').value.trim();
    const url = $('itemUrl').value.trim();
    if (!title || !url) {
        setFormStatus('error', '请先填写标题和链接再预览');
        return;
    }
    if (!isSafeUrl(url)) {
        setFormStatus('error', '链接需要以 http:// 或 https:// 开头');
        return;
    }
    setFormStatus('');

    const icon = $('itemIcon').value.trim() || '🎯';
    const description = $('itemDescription').value.trim();
    const tags = parseTagInput($('itemTags').value);
    const content = $('itemContent').value.trim();
    const hidden = $('itemHidden').checked;
    const domain = domainOf(url);

    $('previewBody').innerHTML = `
        <div class="preview-card">
            <article class="card${hidden ? ' is-hidden' : ''}">
                <div class="card-head">
                    <span class="card-icon">${iconHtml(icon, title)}</span>
                    <h3 class="card-title">${escapeHtml(title)}</h3>
                </div>
                ${description ? `<p class="card-desc">${escapeHtml(description)}</p>` : ''}
                <div class="card-foot">
                    <div class="card-tags">
                        ${hidden ? '<span class="hidden-badge">已隐藏</span>' : ''}
                        ${tags.map((t) => `<span class="mini-tag">${escapeHtml(t)}</span>`).join('')}
                        ${domain ? `<span class="card-domain">${escapeHtml(domain)}</span>` : ''}
                    </div>
                </div>
            </article>
            ${content
                ? `<div class="preview-detail-label">详细内容</div><div class="md">${parseMarkdown(content)}</div>`
                : '<p class="preview-empty">（未填写详细内容）</p>'}
        </div>`;

    const formBody = $('addItemForm').querySelector('.modal-body');
    formScrollTop = formBody ? formBody.scrollTop : 0;
    $('addItemForm').hidden = true;
    $('previewPanel').hidden = false;
    const previewBody = $('previewPanel').querySelector('.modal-body');
    if (previewBody) previewBody.scrollTop = 0;
}

async function handleFormSubmit(e) {
    e.preventDefault();

    const title = $('itemTitle').value.trim();
    const url = $('itemUrl').value.trim();
    const icon = $('itemIcon').value.trim();
    const description = $('itemDescription').value.trim();
    const tags = $('itemTags').value.trim();
    const content = $('itemContent').value.trim();
    const hidden = $('itemHidden').checked;

    if (!title || !url) {
        showFormError('请填写标题和链接');
        return;
    }

    setSubmitting(true);
    setFormStatus('info', '保存中…');

    // 密码不放表单里：没解锁会自动弹解锁框（验证通过存本机，之后免输）
    let password = await ensurePassword(state.editingId ? '编辑收藏' : '新增收藏');
    if (!password) {
        setSubmitting(false);
        setFormStatus('');
        return;
    }

    try {
        let status, body;
        for (let attempt = 0; ; attempt++) {
            ({ status, body } = await createFavorite({
                title,
                url,
                icon: icon || undefined,
                description: description || undefined,
                tags: tags || undefined,
                content: content || undefined,
                hidden
            }, password, state.editingId));

            if ((status === 201 || status === 200) && body && body.success) {
                savePassword(password);
                if (state.editingId) {
                    // 编辑：原地替换，保持列表顺序不变；
                    // 如果刚被设为隐藏且当前没开 ?hidden=1，就从列表里移除
                    const index = state.items.findIndex((it) => it.id === state.editingId);
                    if (index !== -1) {
                        if (body.data.hidden && !state.showHidden) {
                            state.items.splice(index, 1);
                        } else {
                            state.items[index] = body.data;
                        }
                    }
                    renderSidebar();
                    applyFilters();
                    closeModal();
                    toast(body.data.hidden && !state.showHidden
                        ? '已保存，这条收藏已隐藏（加 ?hidden=1 查看）'
                        : '已保存修改');
                } else {
                    // 新增：插到列表最前面，不整页刷新；隐藏条目在普通模式下不显示
                    if (!body.data.hidden || state.showHidden) {
                        state.items.unshift(body.data);
                    }
                    state.selectedTags.clear();
                    renderSidebar();
                    applyFilters();
                    closeModal();
                    toast(body.data.hidden && !state.showHidden
                        ? '已添加并隐藏（加 ?hidden=1 查看）'
                        : '已添加收藏');
                }
                return;
            }

            if (status === 403 && attempt === 0) {
                // 密码在后台被改过：解锁框里重输一次，自动重试提交
                clearPassword();
                showFormError('管理密码已失效，请在弹窗中重新输入');
                password = await requestPassword('重新解锁');
                if (password) {
                    setFormStatus('info', '保存中…');
                    continue;
                }
                break;
            }
            break;
        }

        switch (status) {
            case 400:
                showFormError((body && body.error) || '提交内容未通过校验');
                break;
            case 404:
                showFormError('这条收藏已被删除，刷新页面看看');
                break;
            case 409:
                showFormError('这条链接已经收藏过了');
                break;
            case 503:
                showFormError('服务端还没设置 FAV_PASSWORD，写入已停用（见 SETUP.md 第 5 步）');
                break;
            default:
                showFormError((body && body.error) || `提交失败（${status}）`);
        }
    } catch (err) {
        showFormError(`网络错误：${err && err.message ? err.message : '请稍后再试'}`);
    } finally {
        setSubmitting(false);
    }
}

// ---------- 事件绑定 ----------

/** 卡片 / 列表行的点击委托：动作按钮、复制、整卡打开详情 */
function handleEntryClick(e) {
    // 排序模式下整卡只用于拖拽，不打开详情、不触发链接跳转
    if (state.sorting) {
        const link = e.target.closest('a');
        if (link) e.preventDefault();
        return;
    }
    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
        e.stopPropagation();
        const id = Number(actionEl.closest('[data-id]').dataset.id);
        if (actionEl.dataset.action === 'copy') {
            const item = findItem(id);
            if (item && item.url) {
                copyText(item.url).then((ok) => toast(ok ? '链接已复制' : '复制失败'));
            }
        }
        // visit 是真实链接，浏览器自行打开新标签页
        return;
    }
    const entry = e.target.closest('[data-id]');
    if (entry) {
        openDrawer(Number(entry.dataset.id));
    }
}

function handleEntryKeydown(e) {
    const entry = e.target.closest('[data-id]');
    if (state.sorting) {
        // 键盘排序：聚焦卡片后用方向键前后移动，和拖拽共用保存流程
        if (!entry || e.target !== entry) return;
        let direction = 0;
        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') direction = -1;
        else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') direction = 1;
        if (!direction) return;
        e.preventDefault();
        moveEntryByKeyboard(entry, direction);
        return;
    }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (entry && e.target === entry) {
        e.preventDefault();
        openDrawer(Number(entry.dataset.id));
    }
}

function bindEvents() {
    // 主题（图标由 CSS 按 data-theme 切换）
    $('themeToggle').addEventListener('click', () => {
        const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('theme', next);
    });

    // 搜索
    const searchInput = $('searchInput');
    searchInput.addEventListener('input', debounce(() => {
        state.search = searchInput.value;
        $('searchClear').hidden = searchInput.value === '';
        applyFilters();
    }, 150));
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && searchInput.value) {
            searchInput.value = '';
            state.search = '';
            $('searchClear').hidden = true;
            applyFilters();
        }
    });
    $('searchClear').addEventListener('click', () => {
        searchInput.value = '';
        state.search = '';
        $('searchClear').hidden = true;
        applyFilters();
        searchInput.focus();
    });

    // 链接输入防抖后自动抓取站点信息填充表单（仅新增模式且全空时）
    $('itemUrl').addEventListener('input', autofillFromUrl);

    // 未解锁时的抓取提示可点击 → 打开解锁框（解锁后续跑自动填充）
    $('urlFetchHint').addEventListener('click', () => {
        if ($('urlFetchHint').classList.contains('action')) {
            afterUnlockAction = 'auto';
            requestPassword('解锁管理');
        }
    });

    // 手动抓取按钮：按抓取结果覆盖标题/描述/图标
    $('siteInfoBtn').addEventListener('click', refreshFromSiteInfo);

    // AI 推荐标签（手动触发：合并缺少的推荐词）
    $('suggestTagsBtn').addEventListener('click', () => suggestTags('manual'));

    // 批量重打标签
    $('batchTagsBtn').addEventListener('click', openBatchModal);
    $('batchCloseBtn').addEventListener('click', closeBatchModal);
    $('batchCancelBtn').addEventListener('click', closeBatchModal);
    $('batchPreviewCancelBtn').addEventListener('click', closeBatchModal);
    $('batchStartBtn').addEventListener('click', startBatchGeneration);
    $('batchStopBtn').addEventListener('click', () => {
        batchState.cancelRequested = true;
        updateBatchProgress();
    });
    $('batchBackBtn').addEventListener('click', () => {
        if (batchState.applying) return;
        showBatchStep('select');
        renderBatchSelect();
    });
    $('batchRetryBtn').addEventListener('click', retryBatchFailed);
    $('batchApplyBtn').addEventListener('click', applyBatchChanges);
    $('batchApplyAllBtn').addEventListener('click', () => setBatchApplyAll(true));
    $('batchApplyNoneBtn').addEventListener('click', () => setBatchApplyAll(false));
    $('batchFilterInput').addEventListener('input', () => {
        batchState.filter = $('batchFilterInput').value;
        renderBatchSelect();
    });
    $('batchSelectAllBtn').addEventListener('click', () => {
        for (const item of batchVisibleItems()) batchState.selected.add(item.id);
        renderBatchSelect();
    });
    $('batchSelectUntaggedBtn').addEventListener('click', () => {
        batchState.selected = new Set(
            batchVisibleItems().filter((item) => !(item.tags || []).length).map((item) => item.id)
        );
        renderBatchSelect();
    });
    $('batchSelectNoneBtn').addEventListener('click', () => {
        batchState.selected.clear();
        renderBatchSelect();
    });
    $('batchList').addEventListener('change', (e) => {
        const cb = e.target.closest('[data-batch-select]');
        if (!cb) return;
        const id = Number(cb.dataset.batchSelect);
        if (cb.checked) batchState.selected.add(id);
        else batchState.selected.delete(id);
        updateBatchSelectionUi();
    });
    $('batchPreviewList').addEventListener('change', (e) => {
        const cb = e.target.closest('[data-batch-apply]');
        if (!cb) return;
        const row = batchState.results.find((r) => r.id === Number(cb.dataset.batchApply));
        if (!row) return;
        row.apply = cb.checked;
        refreshBatchApplyUi();
    });
    $('batchPreviewList').addEventListener('input', (e) => {
        const input = e.target.closest('[data-batch-tags]');
        if (!input) return;
        const row = batchState.results.find((r) => r.id === Number(input.dataset.batchTags));
        if (!row) return;
        row.tags = parseTagInput(input.value);
        row.saveError = '';
    });

    // 管理解锁对话框（同样不响应点外部，防止误触）
    $('unlockBtn').addEventListener('click', () => requestPassword('解锁管理'));
    $('unlockCancelBtn').addEventListener('click', cancelUnlock);
    $('unlockCloseBtn').addEventListener('click', cancelUnlock);

    // 视图切换
    document.querySelectorAll('.view-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.view = btn.dataset.view;
            localStorage.setItem(VIEW_KEY, state.view);
            renderToolbar();
            renderItems();
        });
    });

    // 标签导航（委托）：选择标签 + 移动端选完自动收起侧栏
    $('tagNav').addEventListener('click', (e) => {
        const btn = e.target.closest('.tag-item');
        if (!btn) return;
        const tag = btn.dataset.tag;
        if (!tag) {
            state.selectedTags.clear();
        } else if (state.selectedTags.has(tag)) {
            state.selectedTags.delete(tag);
        } else {
            state.selectedTags.add(tag);
        }
        renderSidebar();
        applyFilters();
        if (window.innerWidth <= 900) closeSidebar();
    });

    $('tagClearBtn').addEventListener('click', clearFilters);
    $('activeFilters').addEventListener('click', (e) => {
        if (e.target.closest('[data-clear-hidden]')) {
            state.showHidden = false;
            const url = new URL(location.href);
            url.searchParams.delete(HIDDEN_PARAM);
            history.replaceState(null, '', url.pathname + url.search + url.hash);
            loadFavorites();
            return;
        }
        if (e.target.closest('[data-clear-search]')) {
            $('searchInput').value = '';
            state.search = '';
            $('searchClear').hidden = true;
            applyFilters();
        }
        const removeTag = e.target.closest('[data-remove-tag]');
        if (removeTag) {
            state.selectedTags.delete(removeTag.dataset.removeTag);
            renderSidebar();
            applyFilters();
        }
    });

    // 卡片 / 列表（委托）
    $('cardGrid').addEventListener('click', handleEntryClick);
    $('rowList').addEventListener('click', handleEntryClick);
    $('cardGrid').addEventListener('keydown', handleEntryKeydown);
    $('rowList').addEventListener('keydown', handleEntryKeydown);

    // 拖拽排序：只有把手上的 pointerdown 才开始拖，卡片本身仍可正常点击
    $('sortBtn').addEventListener('click', toggleSortMode);
    $('cardGrid').addEventListener('pointerdown', onDragPointerDown);
    $('rowList').addEventListener('pointerdown', onDragPointerDown);

    // 抽屉
    $('drawerBackdrop').addEventListener('click', closeDrawer);
    $('drawer').addEventListener('click', async (e) => {
        if (e.target.closest('#drawerCloseBtn')) { closeDrawer(); return; }

        if (e.target.closest('#drawerCopyBtn')) {
            const item = findItem(state.drawerId);
            if (item && item.url) {
                copyText(item.url).then((copied) => toast(copied ? '链接已复制' : '复制失败'));
            }
            return;
        }

        if (e.target.closest('#drawerHideBtn')) {
            toggleDrawerHidden();
            return;
        }

        if (e.target.closest('#drawerEditBtn')) {
            const item = findItem(state.drawerId);
            if (!item) return;
            const password = await ensurePassword('编辑收藏');
            if (!password) return;
            closeDrawer();
            openModal(item);
            return;
        }

        const deleteBtn = e.target.closest('#drawerDeleteBtn');
        if (deleteBtn) {
            handleDeleteClick(deleteBtn);
        }
    });

    // 移动端侧边栏
    $('sidebarToggle').addEventListener('click', () => {
        const backdrop = $('sidebarBackdrop');
        backdrop.hidden = false;
        requestAnimationFrame(() => document.body.classList.add('sidebar-open'));
    });
    $('sidebarBackdrop').addEventListener('click', closeSidebar);

    // 新增收藏：没解锁先弹解锁框，解锁后自动打开表单
    $('addItemBtn').addEventListener('click', async () => {
        const password = await ensurePassword('新增收藏');
        if (!password) return;
        openModal();
    });
    // 字数统计 + 图标实时预览（手填图标 / 自动抓取都会更新预览）
    $('itemTitle').addEventListener('input', updateCounters);
    $('itemDescription').addEventListener('input', updateCounters);
    $('itemIcon').addEventListener('input', handleIconInput);

    // 关闭只走 ✕ / 取消 / 返回 / Escape —— 点到面板外面不关闭，防止输入内容误丢
    $('modalCloseBtn').addEventListener('click', closeModal);
    $('cancelBtn').addEventListener('click', closeModal);
    $('previewCancelBtn').addEventListener('click', closeModal);
    $('previewBtn').addEventListener('click', previewItem);
    $('previewBackBtn').addEventListener('click', () => showFormPanel());
    $('previewSaveBtn').addEventListener('click', () => {
        if ($('previewSaveBtn').disabled) return;
        $('addItemForm').requestSubmit(); // 在预览里直接保存，校验与错误提示同表单提交
    });
    $('addItemForm').addEventListener('submit', handleFormSubmit);

    // 重试
    $('retryBtn').addEventListener('click', loadFavorites);

    // Escape 逐层关闭（解锁框在最上层，最先处理）
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (document.body.classList.contains('unlock-open')) {
            cancelUnlock();
        } else if (document.body.classList.contains('batch-open')) {
            closeBatchModal();
        } else if (document.body.classList.contains('modal-open')) {
            closeModal();
        } else if (document.body.classList.contains('drawer-open')) {
            closeDrawer();
        } else if (document.body.classList.contains('sidebar-open')) {
            closeSidebar();
        } else if (state.sorting) {
            setSortUi(false);
        }
    });
}

function closeSidebar() {
    document.body.classList.remove('sidebar-open');
    setTimeout(() => { $('sidebarBackdrop').hidden = true; }, 240);
}

/** 清除全部筛选条件（搜索 + 标签） */
function clearFilters() {
    state.selectedTags.clear();
    state.search = '';
    $('searchInput').value = '';
    $('searchClear').hidden = true;
    renderSidebar();
    applyFilters();
}

// ---------- 启动 ----------

function init() {
    // 旧版本把管理密码存在浏览器里；SSO-only 后统一清掉。
    localStorage.removeItem(PASSWORD_KEY);
    sessionStorage.removeItem(PASSWORD_KEY);

    // 主题
    const savedTheme = localStorage.getItem('theme') || 'light';
    document.documentElement.setAttribute('data-theme', savedTheme);

    // 解锁状态图标
    updateUnlockIcon();

    bindEvents();
    loadFavorites();

    void (async () => {
        const ssoState = await checkSsoSession();
        const ssoError = new URLSearchParams(location.search).get('sso_error');
        if (ssoError) {
            openUnlockDialog('SSO 登录失败');
            setUnlockStatus('error', `SSO 登录失败：${ssoError}`);
        } else if (ssoState === 'ok') {
            toast('已通过 ohtoai SSO 解锁');
        } else if (ssoState === 'forbidden') {
            openUnlockDialog('没有管理权限');
        }
    })();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
