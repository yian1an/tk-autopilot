/**
 * TK Autopilot 前端主逻辑
 */

const API_BASE = '/api';

let activeTab = 'discover';
let discoverMode = '1688'; // '1688' or 'miaoshou'
let discoverState = { products: [], loading: false, keyword: '', category: '', stats: {}, page: 1 };
let miaoshouState = {
  products: [], loading: false,
  country: '马来西亚', category: '时尚配件', rankType: '热销榜', timeRange: '天榜', maxItems: 20,
  allProducts: []
};
let rulesState = { minPrice: '', maxPrice: '', minSales: '', categories: [], keywords: [], threshold: 60, maxCompetitors: '' };
let reviewBadgeCount = 0;

const CATEGORIES = ['耳饰', '发饰', '手链', '项链', '手机配饰', '戒指'];

// 品类 → 1688搜索关键词映射
const CATEGORY_KEYWORDS = {
  '耳饰': '耳环耳饰',
  '发饰': '发饰发夹',
  '手链': '手链手镯',
  '项链': '项链吊坠',
  '手机配饰': '手机挂链挂饰',
  '戒指': '戒指指环',
};

const TABS = {
  discover: { label: '智能选品', render: renderDiscover },
  review:   { label: '审核面板', render: renderReview },
  listing:  { label: '上品中心', render: renderListing },
  rules:    { label: '规则设置', render: renderRules },
  stats:    { label: '数据报表', render: renderStats },
};

// ===== Browser status =====
let browserConnected = false;
let miaoshouConnected = false;
let visionEnabled = (() => {
  try { const v = localStorage.getItem('visionEnabled'); return v == null ? true : v === '1'; }
  catch { return true; }
})();

async function checkBrowserStatus() {
  try {
    const [d1688, dMs] = await Promise.all([
      apiRequest('/browser/status'),
      apiRequest('/miaoshou/status'),
    ]);
    browserConnected = d1688.connected;
    miaoshouConnected = dMs.connected;
  } catch {
    browserConnected = false;
    miaoshouConnected = false;
  }
  updateBrowserUI();
}

function updateBrowserUI() {
  const d1 = document.getElementById('dot-1688');
  if (d1) d1.className = 'browser-dot' + (browserConnected ? ' connected' : '');
  const dm = document.getElementById('dot-miaoshou');
  if (dm) dm.className = 'browser-dot' + (miaoshouConnected ? ' connected' : '');
  const dv = document.getElementById('vision-dot');
  if (dv) dv.className = 'browser-dot' + (visionEnabled ? ' connected' : '');
  const vl = document.getElementById('vision-label');
  if (vl) vl.textContent = '\u89C6\u89C9AI' + (visionEnabled ? '' : '\u5173');
}

async function toggle1688() {
  const btn = document.getElementById('btn-1688');
  if (btn) btn.disabled = true;
  try {
    if (browserConnected) {
      showToast('1688\u6D4F\u89C8\u5668\u5DF2\u8FD0\u884C\u4E2D');
    } else {
      await apiRequest('/browser/launch', { method: 'POST' });
      browserConnected = true;
      showToast('1688\u6D4F\u89C8\u5668\u5DF2\u542F\u52A8');
    }
  } catch {
    showToast('1688\u542F\u52A8\u5931\u8D25', 'error');
  }
  if (btn) btn.disabled = false;
  updateBrowserUI();
}

async function toggleMiaoshou() {
  const btn = document.getElementById('btn-miaoshou');
  if (btn) btn.disabled = true;
  try {
    if (miaoshouConnected) {
      showToast('\u5999\u624B\u6D4F\u89C8\u5668\u5DF2\u8FD0\u884C\u4E2D');
    } else {
      await apiRequest('/miaoshou/launch', { method: 'POST' });
      miaoshouConnected = true;
      showToast('\u5999\u624B\u6D4F\u89C8\u5668\u5DF2\u542F\u52A8\uFF0C\u8BF7\u624B\u52A8\u767B\u5F55');
    }
  } catch {
    showToast('\u5999\u624B\u542F\u52A8\u5931\u8D25', 'error');
  }
  if (btn) btn.disabled = false;
  updateBrowserUI();
}

function toggleVision() {
  visionEnabled = !visionEnabled;
  try { localStorage.setItem('visionEnabled', visionEnabled ? '1' : '0'); } catch {}
  showToast('\u89C6\u89C9AI\u5DF2' + (visionEnabled ? '\u5F00\u542F' : '\u5173\u95ED'));
  updateBrowserUI();
}

// 兼容旧调用
async function toggleBrowser() {
  if (discoverMode === 'miaoshou') return toggleMiaoshou();
  return toggle1688();
}

// ===== Theme toggle =====
// 初始 data-theme 由 index.html 的 inline <script> 设在 <html>（避免 FOUC）
// 这里同步到 <body>，并绑定切换按钮 + 跟随系统变化
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.body.setAttribute('data-theme', theme);
}
function initThemeToggle() {
  // 首次加载：把 html 上的初始值同步到 body
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  applyTheme(cur);

  const btn = document.getElementById('btn-theme-toggle');
  if (btn) {
    btn.addEventListener('click', () => {
      const c = document.body.getAttribute('data-theme') || 'light';
      const next = c === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem('tk-theme', next); } catch {}
    });
  }
  // 若用户没显式选过，跟随系统变化
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e) => {
      if (localStorage.getItem('tk-theme')) return;
      applyTheme(e.matches ? 'dark' : 'light');
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
}

// ===== Init =====
document.addEventListener('DOMContentLoaded', () => {
  initThemeToggle();
  initNavigation();
  loadRules();
  switchTab('discover');
  checkBrowserStatus();
  setInterval(checkBrowserStatus, 5000);
});

function initNavigation() {
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => switchTab(item.dataset.tab));
  });
}

function switchTab(tab) {
  activeTab = tab;
  const items = Array.from(document.querySelectorAll('.nav-item'));
  let activeIdx = 0;
  items.forEach((item, i) => {
    const isActive = item.dataset.tab === tab;
    item.classList.toggle('active', isActive);
    if (isActive) activeIdx = i;
  });
  // 滑动指示器：写入 --indicator-index 让 CSS transition 自然过渡
  const nav = document.querySelector('.bottom-nav');
  if (nav) nav.style.setProperty('--indicator-index', activeIdx);
  const titleEl = document.getElementById('page-title');
  if (titleEl) titleEl.textContent = TABS[tab].label;
  TABS[tab].render(document.getElementById('main-content'));
}

// ===== API =====
async function apiRequest(endpoint, options = {}) {
  const res = await fetch(`${API_BASE}${endpoint}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  return res.json();
}

// ===== Toast =====
function showToast(message, type = 'success') {
  let toast = document.querySelector('.toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.className = `toast ${type}`;
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => toast.classList.remove('show'), 2200);
}

// ===== Rules =====
async function loadRules() {
  try {
    const data = await apiRequest('/rules');
    if (data && !data.error) {
      rulesState.minPrice = data.minPrice ?? '';
      rulesState.maxPrice = data.maxPrice ?? '';
      rulesState.minSales = data.minSales ?? '';
      rulesState.categories = data.categories || [];
      rulesState.keywords = data.keywords || [];
      rulesState.threshold = data.threshold ?? 60;
      rulesState.maxCompetitors = data.maxCompetitors ?? '';
    }
  } catch (e) { /* use defaults */ }
}

// ===== Update review badge =====
function updateReviewBadge(count) {
  reviewBadgeCount = count;
  const navItem = document.querySelector('[data-tab="review"]');
  if (!navItem) return;
  let badge = navItem.querySelector('.nav-badge');
  if (count > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'nav-badge';
      navItem.appendChild(badge);
    }
    badge.textContent = count;
  } else if (badge) {
    badge.remove();
  }
}

// ===================================================
//  DISCOVER TAB
// ===================================================
function renderDiscover(container) {
  const modeSwitch = `
    <div class="mode-switch">
      <button class="mode-btn ${discoverMode === '1688' ? 'active' : ''}" data-mode="1688">1688\u641C\u7D22</button>
      <button class="mode-btn ${discoverMode === 'miaoshou' ? 'active' : ''}" data-mode="miaoshou">\u5999\u624B\u70ED\u9500</button>
    </div>
  `;

  if (discoverMode === 'miaoshou') {
    renderMiaoshouDiscover(container, modeSwitch);
    return;
  }

  container.innerHTML = `
    ${modeSwitch}
    <div class="search-bar">
      <input class="search-input" id="search-keyword" type="text"
             placeholder="搜索1688商品关键词..." value="${discoverState.keyword}">
      <button class="btn btn-primary" id="btn-search">采集</button>
      <button class="btn btn-ghost" id="btn-refresh" title="换一批">换一批</button>
    </div>
    <div class="category-tags" id="category-tags">
      <div class="tag ${discoverState.category === '' ? 'active' : ''}" data-cat="">\u5168\u90E8</div>
      ${CATEGORIES.map(c => `<div class="tag ${discoverState.category === c ? 'active' : ''}" data-cat="${c}">${c}</div>`).join('')}
      <div class="tag ${discoverState.category === '__recommend' ? 'active' : ''}" data-cat="__recommend">\u63A8\u8350\u6D41</div>
    </div>
    <div id="product-list"></div>
    <div id="load-status"></div>
  `;

  bindModeSwitch(container);

  // Events
  document.getElementById('btn-search').addEventListener('click', () => {
    discoverState.page = 1; // 新搜索从第1页开始
    doSearch();
  });
  document.getElementById('btn-refresh').addEventListener('click', () => {
    console.log('[前端] 刷新按钮点击, 当前page:', discoverState.page, 'loading:', discoverState.loading);
    discoverState.page = (discoverState.page || 1) + 1;
    doSearch();
  });
  let isComposing = false;
  const searchInput = document.getElementById('search-keyword');
  searchInput.addEventListener('compositionstart', () => { isComposing = true; });
  searchInput.addEventListener('compositionend', () => { isComposing = false; });
  searchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !isComposing && !e.isComposing) doSearch();
  });
  document.querySelectorAll('#category-tags .tag').forEach(tag => {
    tag.addEventListener('click', () => {
      discoverState.category = tag.dataset.cat;
      discoverState.page = 1; // 换品类重置页码
      document.querySelectorAll('#category-tags .tag').forEach(t => t.classList.toggle('active', t.dataset.cat === discoverState.category));
      doSearch();
    });
  });

  if (discoverState.products.length > 0) {
    renderProducts();
  } else {
    doSearch();
  }
}

function bindModeSwitch(container) {
  container.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const newMode = btn.dataset.mode;
      if (newMode === discoverMode) return;
      discoverMode = newMode;
      renderDiscover(document.getElementById('main-content'));
      updateBrowserUI();
    });
  });
}

// ===== Miaoshou Discover Mode =====
function renderMiaoshouDiscover(container, modeSwitch) {
  const ms = miaoshouState;
  // 16 个站点 — 与妙手页面 div.option-item 文字 100% 一致（顺序按妙手页面默认排序）
  const countries = [
    '美国', '日本', '越南', '泰国', '菲律宾', '马来西亚', '印度尼西亚', '英国',
    '新加坡', '德国', '法国', '意大利', '西班牙', '墨西哥', '巴西', '沙特'
  ];
  // 32 个类目 — 与妙手页面 div.option-item 文字 100% 一致
  const categories = [
    '全部', '其他', '票务与代金券', '居家日用', '厨房用品', '家纺布艺', '家电',
    '女装与女士内衣', '穆斯林时尚', '鞋靴', '美妆个护', '手机与数码', '电脑办公',
    '宠物用品', '母婴用品', '运动与户外', '玩具和爱好', '家具', '五金工具',
    '家装建材', '汽车与摩托车', '时尚配件', '食品饮料', '保健',
    '图书&杂志&音频', '儿童时尚', '男装与男士内衣', '箱包', '虚拟商品',
    '二手', '收藏品', '珠宝与衍生品'
  ];
  const rankTypes = ['热销榜', '热推榜'];
  const timeRanges = ['天榜', '周榜', '月榜'];

  container.innerHTML = `
    ${modeSwitch}
    <div class="miaoshou-filters">
      <div class="filter-row">
        <span class="filter-label">站点</span>
        <div class="filter-options" id="ms-country">
          ${countries.map(c => `<span class="filter-chip ${ms.country === c ? 'active' : ''}" data-val="${c}">${c}</span>`).join('')}
        </div>
      </div>
      <div class="filter-row">
        <span class="filter-label">品类</span>
        <div class="filter-options" id="ms-category">
          ${categories.map(c => `<span class="filter-chip ${ms.category === c ? 'active' : ''}" data-val="${c}">${c}</span>`).join('')}
        </div>
      </div>
      <div class="filter-row">
        <span class="filter-label">榜单</span>
        <div class="filter-options" id="ms-rank">
          ${rankTypes.map(r => `<span class="filter-chip ${ms.rankType === r ? 'active' : ''}" data-val="${r}">${r}</span>`).join('')}
        </div>
      </div>
      <div class="filter-row">
        <span class="filter-label">时间</span>
        <div class="filter-options" id="ms-time">
          ${timeRanges.map(t => `<span class="filter-chip ${ms.timeRange === t ? 'active' : ''}" data-val="${t}">${t}</span>`).join('')}
        </div>
      </div>
      <div class="filter-row">
        <span class="filter-label">数量</span>
        <div class="filter-options" id="ms-count">
          ${[20, 50, 100].map(n => `<span class="filter-chip ${ms.maxItems === n ? 'active' : ''}" data-val="${n}">${n}条</span>`).join('')}
        </div>
      </div>
    </div>
    <button class="btn btn-primary" id="btn-ms-fetch" ${ms.loading ? 'disabled' : ''}>
      ${ms.loading ? '抓取中...' : '开始抓取'}
    </button>
    <div id="ms-progress-panel"></div>
    <div id="ms-stats-bar"></div>
    <div id="product-list"></div>
    <div id="load-status"></div>
  `;

  bindModeSwitch(container);

  // Filter chip clicks
  document.querySelectorAll('#ms-country .filter-chip').forEach(c => {
    c.addEventListener('click', () => {
      ms.country = c.dataset.val;
      document.querySelectorAll('#ms-country .filter-chip').forEach(x => x.classList.toggle('active', x.dataset.val === ms.country));
    });
  });
  document.querySelectorAll('#ms-category .filter-chip').forEach(c => {
    c.addEventListener('click', () => {
      ms.category = c.dataset.val;
      document.querySelectorAll('#ms-category .filter-chip').forEach(x => x.classList.toggle('active', x.dataset.val === ms.category));
    });
  });
  document.querySelectorAll('#ms-rank .filter-chip').forEach(c => {
    c.addEventListener('click', () => {
      ms.rankType = c.dataset.val;
      document.querySelectorAll('#ms-rank .filter-chip').forEach(x => x.classList.toggle('active', x.dataset.val === ms.rankType));
    });
  });
  document.querySelectorAll('#ms-time .filter-chip').forEach(c => {
    c.addEventListener('click', () => {
      ms.timeRange = c.dataset.val;
      document.querySelectorAll('#ms-time .filter-chip').forEach(x => x.classList.toggle('active', x.dataset.val === ms.timeRange));
    });
  });
  document.querySelectorAll('#ms-count .filter-chip').forEach(c => {
    c.addEventListener('click', () => {
      ms.maxItems = parseInt(c.dataset.val);
      document.querySelectorAll('#ms-count .filter-chip').forEach(x => x.classList.toggle('active', parseInt(x.dataset.val) === ms.maxItems));
    });
  });

  document.getElementById('btn-ms-fetch').addEventListener('click', doMiaoshouFetch);

  if (ms.products.length > 0) {
    renderMiaoshouProducts();
  }
}

const MS_PROGRESS_STEPS = [
  '\u6253\u5F00\u70ED\u9500\u699C\u9875\u9762',
  '\u8FDB\u5165TikTok\u70ED\u9500',
  '\u8BBE\u7F6E\u7B5B\u9009\u6761\u4EF6',
  '\u6293\u53D6\u70ED\u9500\u5546\u54C1',
  '\u6293\u53D6\u5B8C\u6210',
  '\u6279\u91CF\u627E\u540C\u6B3E',
  '\u627E\u540C\u6B3E\u5B8C\u6210',
];

function renderMsProgressPanel() {
  const panel = document.getElementById('ms-progress-panel');
  if (!panel) return;
  panel.innerHTML = `
    <div class="search-progress">
      ${MS_PROGRESS_STEPS.map((label, i) => `
        <div class="progress-step" id="ms-pstep-${i + 1}">
          <div class="step-icon"><span class="step-num">${i + 1}</span></div>
          <span class="step-label">${label}...</span>
        </div>
      `).join('')}
    </div>
  `;
}

function updateMsProgressStep(step, status, message) {
  for (let i = 1; i <= 7; i++) {
    const el = document.getElementById('ms-pstep-' + i);
    if (!el) continue;
    const icon = el.querySelector('.step-icon');
    const label = el.querySelector('.step-label');
    if (i < step) {
      el.className = 'progress-step done';
      icon.innerHTML = '\u2713';
    } else if (i === step) {
      el.className = 'progress-step active';
      icon.innerHTML = '<div class="step-pulse"></div>';
      if (message) label.textContent = message;
    } else {
      el.className = 'progress-step';
      icon.innerHTML = '<span class="step-num">' + i + '</span>';
    }
  }
}

async function doMiaoshouFetch() {
  if (miaoshouState.loading) return;
  miaoshouState.loading = true;
  miaoshouState.products = [];
  miaoshouState.allProducts = [];

  const listEl = document.getElementById('product-list');
  const statusEl = document.getElementById('load-status');
  if (statusEl) statusEl.innerHTML = '';
  if (listEl) listEl.innerHTML = '';

  // Disable button
  const btn = document.getElementById('btn-ms-fetch');
  if (btn) { btn.disabled = true; btn.textContent = '\u6293\u53D6\u4E2D...'; }

  renderMsProgressPanel();

  // Poll progress
  let pollTimer = setInterval(async () => {
    try {
      const p = await apiRequest('/miaoshou/progress');
      updateMsProgressStep(p.step, p.status, p.message);
    } catch {}
  }, 800);

  try {
    // Phase 1: fetch hot products
    const hotData = await apiRequest('/miaoshou/hot-products', {
      method: 'POST',
      body: JSON.stringify({
        country: miaoshouState.country,
        category: miaoshouState.category,
        rankType: miaoshouState.rankType,
        timeRange: miaoshouState.timeRange,
        maxItems: miaoshouState.maxItems || 20,
      }),
    });

    if (hotData.error) {
      clearInterval(pollTimer);
      if (hotData.needBrowser) {
        if (listEl) listEl.innerHTML = `
          <div class="verification-prompt">
            
            <div class="verification-title">\u5999\u624B\u6D4F\u89C8\u5668\u672A\u542F\u52A8</div>
            <p class="verification-text">\u8BF7\u5148\u70B9\u51FB\u53F3\u4E0A\u89D2\u6309\u94AE\u542F\u52A8\u5999\u624B\u6D4F\u89C8\u5668\uFF0C\u5B8C\u6210\u767B\u5F55\u540E\u518D\u6293\u53D6</p>
          </div>`;
      } else {
        if (listEl) listEl.innerHTML = `<div class="empty-state"><p>${hotData.message}</p></div>`;
      }
      miaoshouState.loading = false;
      if (btn) { btn.disabled = false; btn.textContent = '\u5F00\u59CB\u6293\u53D6'; }
      return;
    }

    miaoshouState.allProducts = (hotData.items || []).map((p, i) => ({
      ...p,
      _origIndex: i,
      _rowOnPage: i % 20,
    }));

    // Phase 2: batch find similar (auto pipeline, 10分钟超时)
    // 失败时明确提示用户并中断，避免静默显示"0个可采集"
    if (miaoshouState.allProducts.length > 0) {
      const abortWithError = (title, detail) => {
        clearInterval(pollTimer);
        showToast(title + ': ' + detail, 'error');
        updateMsProgressStep(7, 'error', title + ': ' + detail);
        if (listEl) listEl.innerHTML = `<div class="empty-state"><div class="empty-icon"></div><p>${title}: ${detail}</p><p style="margin-top:8px;font-size:13px;color:#888;">如确认无其它任务在跑，可调用 POST /api/reset-find-lock 重置锁后重试</p></div>`;
        miaoshouState.loading = false;
        if (btn) { btn.disabled = false; btn.textContent = '开始抓取'; }
      };

      try {
        const controller = new AbortController();
        const fetchTimeout = setTimeout(() => controller.abort(), 600000);
        const batchResp = await fetch(API_BASE + '/miaoshou/batch-find-similar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ products: miaoshouState.allProducts }),
          signal: controller.signal,
        });
        clearTimeout(fetchTimeout);
        const batchData = await batchResp.json();

        if (batchData.error === true || !batchData.success || !batchData.results) {
          const msg = batchData.message || '未知异常';
          console.error('[找同款] 后端返回异常:', JSON.stringify(batchData).slice(0, 200));
          abortWithError('找同款失败', msg);
          return;
        }

        // 诊断：打印后端返回的结果结构
        console.log('[找同款] 后端返回结果数:', batchData.results.length);
        batchData.results.forEach((r, i) => {
          const fr = r.findResult;
          console.log(`[找同款] #${i}: status=${fr?.status}, keys=${fr ? Object.keys(fr).join(',') : 'null'}`);
          if (i < miaoshouState.allProducts.length) {
            miaoshouState.allProducts[i].findResult = fr;
          }
        });
      } catch (batchErr) {
        console.error('找同款请求异常:', batchErr.message);
        abortWithError('找同款请求异常', batchErr.message);
        return;
      }
    }

    // Phase 3: vision score for matched products
    const matchedProducts = miaoshouState.allProducts.filter(p => {
      const fr = p.findResult;
      return fr && (fr.status === 'auto_match' || fr.status === 'need_confirm');
    });
    console.log(`[找同款] allProducts总数: ${miaoshouState.allProducts.length}, 有findResult的: ${miaoshouState.allProducts.filter(p => p.findResult).length}, matched: ${matchedProducts.length}`);

    if (matchedProducts.length > 0) {
      // 更新进度面板显示视觉评分阶段
      updateMsProgressStep(6, 'running', `AI视觉评估中... (${matchedProducts.length}个商品)`);

      try {
        const visionItems = matchedProducts
          .filter(p => p.imageUrl)
          .map(p => ({ id: p.id, imageUrl: p.imageUrl, title: p.title, category: '时尚配件' }));

        if (visionItems.length > 0) {
          const visionController = new AbortController();
          const visionTimeout = setTimeout(() => visionController.abort(), 600000);
          const vResp = await fetch(API_BASE + '/vision-score-batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: visionItems }),
            signal: visionController.signal,
          });
          clearTimeout(visionTimeout);
          const vData = await vResp.json();
          if (vData.success && vData.results) {
            vData.results.forEach(r => {
              const prod = miaoshouState.allProducts.find(p => p.id === r.id);
              if (prod && r.score) {
                prod.visionScore = r.score.totalScore;
                prod.visionDetail = r.score.scores;
                prod.visionSummary = r.score.summary;
                prod.visionRecommendation = r.score.recommendation;
              }
            });
          }
        }
      } catch (visionErr) {
        console.error('视觉评分异常:', visionErr.message);
      }
    }

    clearInterval(pollTimer);
    updateMsProgressStep(7, 'done', `完成！找到${matchedProducts.length}个可采集商品`);

    // Filter: only show auto_match and need_confirm
    miaoshouState.products = miaoshouState.allProducts.filter(p => {
      const fr = p.findResult;
      return fr && (fr.status === 'auto_match' || fr.status === 'need_confirm');
    });

    renderMiaoshouProducts();
    renderMsStatsBar();

  } catch (err) {
    clearInterval(pollTimer);
    if (listEl) listEl.innerHTML = `<div class="empty-state"><p>抓取失败: ${err.message}</p></div>`;
  }

  miaoshouState.loading = false;
  if (btn) { btn.disabled = false; btn.textContent = '开始抓取'; }
}

function renderMsStatsBar() {
  const bar = document.getElementById('ms-stats-bar');
  if (!bar) return;
  const total = miaoshouState.allProducts.length;
  const matched = miaoshouState.products.filter(p => p.findResult?.status === 'auto_match').length;
  const confirm = miaoshouState.products.filter(p => p.findResult?.status === 'need_confirm').length;
  const totalMatched = matched + confirm;
  bar.innerHTML = `
    <div class="ms-stats-bar">
      <span>共检索 <strong>${total}</strong> 个热销商品</span>
      <span>→ 找到同款 <strong>${totalMatched}</strong> 个</span>
      <span>→ 可采集 <strong class="text-green">${matched}</strong> 个</span>
      <span>→ 待确认 <strong class="text-orange">${confirm}</strong> 个</span>
    </div>
  `;
}

function renderMiaoshouProducts() {
  const listEl = document.getElementById('product-list');
  if (!listEl) return;
  const products = miaoshouState.products;
  if (products.length === 0) {
    listEl.innerHTML = '<div class="empty-state"><p>\u6CA1\u6709\u627E\u5230\u5339\u914D\u7684\u5546\u54C1</p></div>';
    return;
  }

  // 批量操作栏
  const batchBarHtml = `
    <div class="ms-batch-bar">
      <label class="ms-batch-checkbox">
        <input type="checkbox" id="ms-select-all">
        <span class="ms-batch-label">全选</span>
      </label>
      <span class="ms-batch-count">已选 <strong id="ms-selected-count">0</strong> 个</span>
      <button class="btn btn-collect btn-batch-collect" id="btn-batch-collect" disabled>批量采集</button>
    </div>
  `;

  listEl.innerHTML = batchBarHtml + `<div class="ms-product-list">${products.map((p, i) => renderMiaoshouCard(p, i)).join('')}</div>`;

  // Bind confirm/reject
  listEl.querySelectorAll('.btn-ms-confirm').forEach(btn => {
    btn.addEventListener('click', () => confirmMatch(btn.dataset.id));
  });
  listEl.querySelectorAll('.btn-ms-reject').forEach(btn => {
    btn.addEventListener('click', () => rejectMatch(btn.dataset.id));
  });
  listEl.querySelectorAll('.btn-collect:not(.btn-batch-collect)').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      doMiaoshouCollect(btn.dataset.id, btn);
    });
  });

  // Bind 复选框
  listEl.querySelectorAll('.ms-card-checkbox input').forEach(cb => {
    cb.addEventListener('change', updateBatchSelection);
  });
  document.getElementById('ms-select-all')?.addEventListener('change', toggleSelectAll);
  document.getElementById('btn-batch-collect')?.addEventListener('click', doBatchCollect);
  updateBatchSelection();
}

function updateBatchSelection() {
  const checked = document.querySelectorAll('.ms-card-checkbox input:checked');
  const count = checked.length;
  const countEl = document.getElementById('ms-selected-count');
  if (countEl) countEl.textContent = count;
  const btn = document.getElementById('btn-batch-collect');
  if (btn) btn.disabled = count === 0;

  // 同步全选状态
  const all = document.querySelectorAll('.ms-card-checkbox input');
  const selectAll = document.getElementById('ms-select-all');
  if (selectAll && all.length > 0) {
    selectAll.checked = checked.length === all.length;
  }
}

function toggleSelectAll(e) {
  const check = e.target.checked;
  document.querySelectorAll('.ms-card-checkbox input').forEach(cb => { cb.checked = check; });
  updateBatchSelection();
}

async function doBatchCollect() {
  const checked = [...document.querySelectorAll('.ms-card-checkbox input:checked')];
  if (checked.length === 0) return;

  const items = checked.map(cb => {
    const card = cb.closest('.ms-card');
    const productId = card?.dataset.id;
    const product = miaoshouState.products.find(p => p.id === productId);
    return { product, productId, card };
  }).filter(x => x.product);

  const btn = document.getElementById('btn-batch-collect');
  if (btn) { btn.disabled = true; btn.textContent = `批量采集中... (0/${items.length})`; }

  let success = 0, failed = 0;
  for (let i = 0; i < items.length; i++) {
    const { product, productId, card } = items[i];
    if (btn) btn.textContent = `批量采集中... (${i + 1}/${items.length})`;

    try {
      const res = await apiRequest('/miaoshou/collect-hot', {
        method: 'POST',
        body: JSON.stringify({ rowOnPage: product._rowOnPage, product: { title: product.title } }),
      });
      if (res.success) {
        success++;
        // 卡片上的单个采集按钮变为已采集
        const collectBtn = card?.querySelector('.btn-collect:not(.btn-batch-collect)');
        if (collectBtn) {
          collectBtn.textContent = '\u2705 已采集';
          collectBtn.classList.add('btn-collected');
          collectBtn.disabled = true;
        }
        // 隐藏复选框
        const cbWrapper = card?.querySelector('.ms-card-checkbox');
        if (cbWrapper) cbWrapper.style.display = 'none';
      } else {
        failed++;
        showToast(`#${i + 1} ${res.message}`, 'error');
      }
    } catch (err) {
      failed++;
      showToast(`#${i + 1} ${err.message}`, 'error');
    }

    // 间隔2秒，避免操作太快
    if (i < items.length - 1) await sleep(2000);
  }

  if (btn) { btn.disabled = false; btn.textContent = '批量采集'; }
  showToast(`批量采集完成：成功${success}个，失败${failed}个`);
  updateBatchSelection();
}

async function doMiaoshouCollect(productId, btn) {
  const product = miaoshouState.products.find(p => p.id === productId);
  if (!product) return;
  if (btn.disabled) return;
  btn.disabled = true;
  const origText = btn.textContent;
  btn.textContent = '采集中...';
  try {
    const res = await apiRequest('/miaoshou/collect-hot', {
      method: 'POST',
      body: JSON.stringify({ rowOnPage: product._rowOnPage, product: { title: product.title } }),
    });
    if (res.success) {
      btn.textContent = '\u2705 已采集';
      btn.classList.add('btn-collected');
      showToast(res.message || '采集成功');
    } else {
      btn.disabled = false;
      btn.textContent = origText;
      showToast(res.message || '采集失败', 'error');
    }
  } catch (err) {
    btn.disabled = false;
    btn.textContent = origText;
    showToast('采集失败: ' + err.message, 'error');
  }
}

function renderMiaoshouCard(product, index) {
  const fr = product.findResult || {};
  const isAuto = fr.status === 'auto_match';
  const isConfirm = fr.status === 'need_confirm';
  const matchBadgeClass = isAuto ? 'match-auto' : 'match-confirm';
  const matchBadgeText = isAuto ? '\u81EA\u52A8\u5339\u914D' : '\u5F85\u786E\u8BA4';

  const bestMatch = isAuto ? fr.bestMatch : (fr.matches && fr.matches.find(m => m.matchStatus === 'need_confirm'));
  const matchHtml = bestMatch ? `
    <div class="match-candidate">
      <div class="match-info">
        <span class="match-badge ${matchBadgeClass}">${matchBadgeText}</span>
        <span class="match-confidence">\u7F6E\u4FE1\u5EA6: ${bestMatch.comparison?.confidence || '?'}/10</span>
      </div>
      <div class="match-link-row">
        <img class="match-img" src="${bestMatch.imageUrl || '/images/placeholder.svg'}" alt="" referrerPolicy="no-referrer" onerror="this.src='/images/placeholder.svg'" onclick="event.stopPropagation(); showImagePreview('${(bestMatch.imageUrl || '').replace(/'/g, "\\'")}', '1688同款')">
        <div class="match-detail">
          <div class="match-title">${(bestMatch.title || '').slice(0, 40)}</div>
          <div class="match-price">${bestMatch.price || ''}</div>
          <div class="match-supplier">${bestMatch.supplier || ''}</div>
          ${bestMatch.sourceUrl ? `<a class="match-buy-link" href="${bestMatch.sourceUrl}" target="_blank" rel="noopener">去1688采购 \u2192</a>` : ''}
        </div>
      </div>
      ${bestMatch.comparison?.reason ? `<div class="match-reason">${bestMatch.comparison.reason}</div>` : ''}
      ${isConfirm ? `
        <div class="match-confirm-panel">
          <button class="btn btn-sm btn-accent btn-ms-confirm" data-id="${product.id}">确认并采集</button>
          <button class="btn btn-sm btn-ghost btn-ms-reject" data-id="${product.id}">不是同款</button>
        </div>
      ` : ''}
    </div>
  ` : '';

  // Vision score
  const hasVision = product.visionScore != null;
  const visionBadge = hasVision
    ? `<span class="vision-badge ${product.visionScore >= 70 ? 'vision-gold' : product.visionScore >= 50 ? 'vision-blue' : 'vision-gray'}">\u89C6\u89C9 ${product.visionScore}</span>`
    : '';

  return `
    <div class="ms-card" style="animation-delay:${index * 0.04}s" data-id="${product.id}">
      <div class="ms-card-main">
        ${isAuto ? `
          <label class="ms-card-checkbox">
            <input type="checkbox">
          </label>
        ` : ''}
        <div class="ms-card-rank">
          <span class="rank-badge">${product.rank || index + 1}</span>
        </div>
        <div class="ms-card-image" onclick="showImagePreview('${(product.imageUrl || '').replace(/'/g, "\\'")}', '${(product.title || '').replace(/'/g, "\\'").slice(0, 50)}')">
          <img src="${product.imageUrl || '/images/placeholder.svg'}" alt="${product.title}" loading="lazy"
               referrerPolicy="no-referrer" onerror="handleImgError(this)"
               data-original-url="${product.imageUrl || ''}" data-product-id="${product.id}" data-retry="0">
          <div class="zoom-hint"></div>
        </div>
        <div class="ms-card-body">
          <div class="card-title">${product.title}</div>
          <div class="ms-card-meta">
            <span class="card-price">${product.price ? ('RM ' + product.price.toFixed(2)) : ''}</span>
            ${visionBadge}
          </div>
          <div class="ms-card-sales">
            <span>\u65E5\u9500 <strong>${formatSales(product.dailySales || 0)}</strong></span>
            <span>\u603B\u9500 <strong>${formatSales(product.sales || 0)}</strong></span>
            ${product.gmv ? `<span>GMV <strong>${product.gmv}</strong></span>` : ''}
          </div>
        </div>
      </div>
      ${matchHtml}
      ${isAuto ? `
        <div class="ms-card-actions">
          <button class="btn btn-collect btn-sm" data-id="${product.id}">一键采集</button>
        </div>
      ` : ''}
    </div>
  `;
}

async function confirmMatch(productId) {
  const product = miaoshouState.products.find(p => p.id === productId);
  if (product && product.findResult) {
    product.findResult.status = 'auto_match';
    // 把need_confirm的最佳match设为bestMatch
    if (!product.findResult.bestMatch) {
      product.findResult.bestMatch = product.findResult.matches?.find(m => m.matchStatus === 'need_confirm');
    }
  }
  renderMiaoshouProducts();
  renderMsStatsBar();
  // 自动触发采集
  await sleep(300);
  const btn = document.querySelector(`.btn-collect[data-id="${productId}"]`);
  if (btn) doMiaoshouCollect(productId, btn);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function rejectMatch(productId) {
  miaoshouState.products = miaoshouState.products.filter(p => p.id !== productId);
  renderMiaoshouProducts();
  renderMsStatsBar();
  showToast('\u5DF2\u79FB\u9664');
}

async function addMsToReview(productId) {
  const product = miaoshouState.products.find(p => p.id === productId);
  if (!product) return;
  try {
    await apiRequest('/review/add', {
      method: 'POST',
      body: JSON.stringify({
        product: {
          id: product.id,
          title: product.title,
          imageUrl: product.imageUrl,
          price: product.price || 0,
          sourceUrl: '',
          filterScore: product.visionScore || 50,
        }
      }),
    });
    showToast('\u5DF2\u52A0\u5165\u5BA1\u6838\u961F\u5217');
    updateReviewBadge(reviewBadgeCount + 1);
  } catch {
    showToast('\u64CD\u4F5C\u5931\u8D25', 'error');
  }
}

const PROGRESS_STEPS = [
  '正在启动搜索引擎',
  '正在搜索商品',
  '正在加载结果',
  '正在分析数据',
  '规则筛选完成',
  'AI视觉评估中...',
];

function renderProgressPanel(listEl) {
  listEl.innerHTML = `
    <div class="search-progress">
      ${PROGRESS_STEPS.map((label, i) => `
        <div class="progress-step" id="pstep-${i + 1}">
          <div class="step-icon"><span class="step-num">${i + 1}</span></div>
          <span class="step-label">${label}...</span>
        </div>
      `).join('')}
    </div>
  `;
}

function updateProgressStep(step, status, message) {
  for (let i = 1; i <= 6; i++) {
    const el = document.getElementById('pstep-' + i);
    if (!el) continue;
    const icon = el.querySelector('.step-icon');
    const label = el.querySelector('.step-label');
    if (i < step) {
      el.className = 'progress-step done';
      icon.innerHTML = '\u2713';
    } else if (i === step) {
      el.className = 'progress-step active';
      icon.innerHTML = '<div class="step-pulse"></div>';
      if (message) label.textContent = message;
    } else {
      el.className = 'progress-step';
      icon.innerHTML = '<span class="step-num">' + i + '</span>';
    }
  }
}

async function doSearch() {
  const input = document.getElementById('search-keyword');
  if (input) discoverState.keyword = input.value.trim();
  if (discoverState.loading) return;
  discoverState.loading = true;

  // 清空旧数据
  discoverState.products = [];

  const listEl = document.getElementById('product-list');
  const statusEl = document.getElementById('load-status');
  if (statusEl) statusEl.innerHTML = `<div class="load-status">正在搜索第 ${discoverState.page || 1} 批...</div>`;

  // Show progress panel
  if (listEl) {
    listEl.innerHTML = '';
    renderProgressPanel(listEl);
  }

  // 禁用刷新按钮
  const refreshBtn = document.getElementById('btn-refresh');
  if (refreshBtn) { refreshBtn.disabled = true; refreshBtn.textContent = '加载中...'; }

  // Start polling progress
  let pollTimer = setInterval(async () => {
    try {
      const r = await fetch(API_BASE + '/search/progress');
      const p = await r.json();
      updateProgressStep(p.step, p.status, p.message);
    } catch {}
  }, 500);

  try {
    let data;
    if (discoverState.category === '__recommend') {
      data = await apiRequest('/recommend');
    } else {
      const params = new URLSearchParams();
      let searchKeyword = discoverState.keyword;
      if (discoverState.category && CATEGORY_KEYWORDS[discoverState.category]) {
        const catKw = CATEGORY_KEYWORDS[discoverState.category];
        searchKeyword = searchKeyword ? `${searchKeyword} ${catKw}` : catKw;
      }
      if (searchKeyword) params.set('keyword', searchKeyword);
      params.set('page', String(discoverState.page || 1));
      data = await apiRequest(`/products/search?${params}`);
    }
    clearInterval(pollTimer);

    // 检查是否返回了错误（验证码等）
    if (data.error) {
      if (data.needBrowser) {
        if (listEl) listEl.innerHTML = `
          <div class="verification-prompt">
            
            <div class="verification-title">浏览器未启动</div>
            <p class="verification-text">请先点击右上角"启动1688"按钮启动浏览器，完成登录后再搜索</p>
          </div>`;
      } else if (data.needVerification) {
        if (listEl) listEl.innerHTML = `
          <div class="verification-prompt">
            
            <div class="verification-title">需要验证</div>
            <p class="verification-text">请在1688浏览器窗口中完成登录/验证，然后点击重新搜索</p>
            <button class="btn btn-primary" onclick="doSearch()">重新搜索</button>
          </div>`;
      } else {
        if (listEl) listEl.innerHTML = `<div class="empty-state"><p>${data.message || '搜索失败'}</p></div>`;
      }
      discoverState.loading = false;
      const rb = document.getElementById('btn-refresh');
      if (rb) { rb.disabled = false; rb.textContent = '换一批'; }
      return;
    }

    clearInterval(pollTimer);
    discoverState.products = data.items || [];
    discoverState.stats = data.stats || {};
    discoverState.source = data.source || '';
    renderProducts();

    // 立即解锁，允许用户点刷新（视觉评分异步独立运行）
    discoverState.loading = false;
    const rbDone = document.getElementById('btn-refresh');
    if (rbDone) { rbDone.disabled = false; rbDone.textContent = '换一批'; }

    // 视觉AI评分（受顶部开关控制）
    if (visionEnabled && discoverState.products.length > 0) {
      triggerVisionScoring(null);
    }
    return;
  } catch (err) {
    clearInterval(pollTimer);
    if (listEl) listEl.innerHTML = '<div class="empty-state"><p>搜索失败，请稍后重试</p></div>';
  }
  discoverState.loading = false;
  const rb2 = document.getElementById('btn-refresh');
  if (rb2) { rb2.disabled = false; rb2.textContent = '换一批'; }
}

async function triggerVisionScoring(pollTimer) {
  const items = discoverState.products
    .filter(p => p.imageUrl && p.imageUrl.startsWith('http'))
    .map(p => ({ id: p.id, imageUrl: p.imageUrl, title: p.title, category: p.category }));

  if (items.length === 0) return;

  try {
    const data = await apiRequest('/vision-score-batch', {
      method: 'POST',
      body: JSON.stringify({ items }),
    });
    if (data.success && data.results) {
      data.results.forEach(r => {
        const product = discoverState.products.find(p => p.id === r.id);
        if (product && r.score) {
          product.visionScore = r.score.totalScore;
          product.visionDetail = r.score.scores;
          product.visionSummary = r.score.summary;
          product.visionRecommendation = r.score.recommendation;
          product.combinedScore = Math.round(r.score.totalScore * 0.6 + (product.filterScore || 0) * 0.4);
        }
      });
      renderProducts();
    }
  } catch (err) {
    console.error('视觉评分失败:', err);
  }
  // loading状态由doSearch管理，这里不再修改
}

function renderProducts() {
  const listEl = document.getElementById('product-list');
  const statusEl = document.getElementById('load-status');
  if (!listEl) return;

  const products = discoverState.products;
  if (products.length === 0) {
    listEl.innerHTML = '<div class="empty-state"><p>没有找到匹配的商品，试试其他关键词</p></div>';
    return;
  }

  listEl.innerHTML = `<div class="product-grid">${products.map((p, i) => renderProductCard(p, i)).join('')}</div>`;

  // Bind card actions
  listEl.querySelectorAll('.btn-add').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      addToReview(btn.dataset.id);
    });
  });
  listEl.querySelectorAll('.btn-dismiss').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      dismissProduct(btn.dataset.id);
    });
  });

  // Status
  const stats = discoverState.stats;
  if (statusEl) {
    const sourceLabel = { rpa: 'RPA\u7F51\u9875\u6293\u53D6', api: '1688\u5206\u9500API', mock: '\u6A21\u62DF\u6570\u636E' };
    const srcText = discoverState.source ? ` \u00B7 ${sourceLabel[discoverState.source] || discoverState.source}` : '';
    statusEl.innerHTML = `<div class="load-status">\u5DF2\u52A0\u8F7D <span class="count">${stats.total || products.length}</span> \u4E2A\u5546\u54C1\uFF0CAI\u63A8\u8350 <span class="recommended-count">${stats.recommended || 0}</span> \u4E2A${srcText}</div>`;
  }
}

function renderProductCard(product, index) {
  const hasVision = product.visionScore != null;
  const displayScore = hasVision ? product.combinedScore : product.filterScore;
  const scoreColorClass = hasVision
    ? (displayScore >= 80 ? 'vision-gold' : displayScore >= 60 ? 'vision-blue' : 'vision-gray')
    : (product.filterScore >= 75 ? 'high' : product.filterScore >= 50 ? 'medium' : 'low');
  const cardClass = [
    'product-card',
    product.recommended ? 'recommended' : '',
    product.inReview ? 'in-review' : ''
  ].filter(Boolean).join(' ');

  const imgSrc = product.imageUrl || '';
  const origUrl = product.imageUrl || '';

  // 视觉评分详情
  let visionDetailHtml = '';
  if (hasVision && product.visionDetail) {
    const d = product.visionDetail;
    const dims = [
      { label: '颜值', key: 'appearance' },
      { label: '东南亚适配', key: 'seaFit' },
      { label: '图片质量', key: 'imageQuality' },
      { label: '差异化', key: 'uniqueness' },
      { label: '社交潜力', key: 'socialPotential' },
    ];
    visionDetailHtml = `
      <div class="vision-detail">
        ${dims.map(dim => {
          const val = d[dim.key] || 0;
          return `<div class="vision-dim">
            <span class="vision-dim-label">${dim.label}</span>
            <div class="vision-dim-bar"><div class="vision-dim-fill" style="width:${val * 10}%"></div></div>
            <span class="vision-dim-val">${val}</span>
          </div>`;
        }).join('')}
        ${product.visionSummary ? `<div class="vision-summary">${product.visionSummary}</div>` : ''}
      </div>`;
  }

  // 评分徽章
  const recLabel = product.visionRecommendation
    ? `<div class="score-rec">${product.visionRecommendation}</div>` : '';
  const scoreBadge = hasVision
    ? `<div class="ai-score ${scoreColorClass}">${displayScore}${recLabel}</div>`
    : `<div class="ai-score ${scoreColorClass} score-loading">${displayScore}</div>`;

  return `
    <div class="${cardClass}" style="animation-delay:${index * 0.05}s" data-id="${product.id}">
      <div class="card-image">
        <img src="${imgSrc}" alt="${product.title}" loading="lazy"
             referrerPolicy="no-referrer" crossOrigin="anonymous"
             data-original-url="${origUrl}" data-product-id="${product.id}" data-retry="0"
             onerror="handleImgError(this)">
        ${scoreBadge}
        ${product.recommended ? '<div class="recommend-tag">AI推荐</div>' : ''}
        ${product.source ? `<div class="source-tag source-${product.source}">${product.source === 'miaoshou' ? '妙手' : '1688'}</div>` : ''}
      </div>
      <div class="card-body">
        <div class="card-title">${product.title}</div>
        <div class="card-price"><span class="currency">\u00A5</span>${product.price.toFixed(2)}</div>
        <div class="card-meta">
          <span class="sales">月销 ${formatSales(product.sales)}</span>
          <span>评分 ${product.rating}</span>
        </div>
        <div class="card-supplier">${product.supplierName}</div>
        ${visionDetailHtml}
        <div class="card-tags">
          ${(product.tags || []).map(t => `<span class="card-tag">${t}</span>`).join('')}
        </div>
        <div class="card-actions">
          <button class="btn btn-add ${product.inReview ? 'added' : ''}" data-id="${product.id}"
                  ${product.inReview ? 'disabled' : ''}>
            ${product.inReview ? '已加入' : '+ 加入审核'}
          </button>
          <button class="btn btn-dismiss" data-id="${product.id}" title="不感兴趣">\u2715</button>
        </div>
      </div>
    </div>
  `;
}

// ===== 图片三层降级 =====
// ===== 图片预览 Lightbox =====
function showImagePreview(imageUrl, title) {
  if (!imageUrl) return;
  let overlay = document.getElementById('image-preview-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'image-preview-overlay';
    overlay.className = 'image-preview-overlay';
    overlay.innerHTML = `
      <div class="image-preview-close" onclick="closeImagePreview()">\u2715</div>
      <div class="image-preview-title" id="preview-title"></div>
      <img class="image-preview-img" id="preview-img" referrerPolicy="no-referrer">
    `;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeImagePreview(); });
    document.body.appendChild(overlay);
  }
  document.getElementById('preview-img').src = imageUrl;
  document.getElementById('preview-title').textContent = title || '';
  overlay.classList.add('show');
}

function closeImagePreview() {
  const overlay = document.getElementById('image-preview-overlay');
  if (overlay) overlay.classList.remove('show');
}

function handleImgError(img) {
  const originalUrl = img.dataset.originalUrl || '';
  const productId = img.dataset.productId || '';
  const retry = parseInt(img.dataset.retry || '0');

  if (retry === 0 && originalUrl) {
    // 第一层失败 → 第二层：后端代理
    img.dataset.retry = '1';
    img.src = '/api/proxy-image?url=' + encodeURIComponent(originalUrl);
  } else if (retry === 1 && productId) {
    // 第二层失败 → 第三层：本地图片
    img.dataset.retry = '2';
    img.src = '/api/local-image/' + productId;
  } else {
    // 全部失败 → 占位图
    img.dataset.retry = '3';
    img.onerror = null;
    img.src = '/images/placeholder.svg';
  }
}

function formatSales(n) {
  if (n >= 10000) return (n / 10000).toFixed(1) + 'w';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}

async function addToReview(productId) {
  const product = discoverState.products.find(p => p.id === productId);
  if (!product || product.inReview) return;

  try {
    await apiRequest('/review/add', {
      method: 'POST',
      body: JSON.stringify({ product }),
    });
    product.inReview = true;
    renderProducts();
    updateReviewBadge(reviewBadgeCount + 1);
    showToast('\u5DF2\u52A0\u5165\u5BA1\u6838\u961F\u5217');
  } catch {
    showToast('\u64CD\u4F5C\u5931\u8D25', 'error');
  }
}

async function dismissProduct(productId) {
  try {
    await apiRequest('/review/dismiss', {
      method: 'POST',
      body: JSON.stringify({ productId }),
    });
    discoverState.products = discoverState.products.filter(p => p.id !== productId);
    discoverState.stats.total = discoverState.products.length;
    discoverState.stats.recommended = discoverState.products.filter(p => p.recommended).length;
    renderProducts();
    showToast('\u5DF2\u6807\u8BB0\u4E0D\u611F\u5174\u8DA3');
  } catch {
    showToast('\u64CD\u4F5C\u5931\u8D25', 'error');
  }
}

// ===================================================
//  REVIEW TAB
// ===================================================
let reviewStats = { pending: 0, approved: 0, skipped: 0, passRate: 0 };
let reviewItems = [];

let aestheticStats = { total: 0, approved: 0, skipped: 0, avgApprovedScore: 0, avgSkippedScore: 0 };
let aestheticProfile = null;

async function renderReview(container) {
  container.innerHTML = '<div class="loading-overlay"><div class="spinner"></div>\u52A0\u8F7D\u4E2D...</div>';
  try {
    const [listData, statsData, aStats, aProfile] = await Promise.all([
      apiRequest('/review/list'),
      apiRequest('/stats/review'),
      apiRequest('/aesthetic/stats'),
      apiRequest('/aesthetic/profile'),
    ]);
    reviewItems = listData.items || [];
    reviewStats = statsData;
    aestheticStats = aStats || aestheticStats;
    aestheticProfile = aProfile?.profile || null;
    updateReviewBadge(reviewItems.length);
    renderReviewContent(container);
  } catch {
    container.innerHTML = '<div class="empty-state"><p>\u52A0\u8F7D\u5931\u8D25</p></div>';
  }
}

function renderReviewContent(container) {
  const s = reviewStats;

  let html = `
    <div class="review-stats">
      <div class="review-stat">
        <div class="review-stat-label">\u5F85\u5BA1\u6838</div>
        <div class="review-stat-value pending">${s.pending}</div>
      </div>
      <div class="review-stat">
        <div class="review-stat-label">\u5DF2\u901A\u8FC7</div>
        <div class="review-stat-value approved">${s.approved}</div>
      </div>
      <div class="review-stat">
        <div class="review-stat-label">\u5DF2\u8DF3\u8FC7</div>
        <div class="review-stat-value skipped">${s.skipped}</div>
      </div>
      <div class="review-stat">
        <div class="review-stat-label">\u901A\u8FC7\u7387</div>
        <div class="review-stat-value rate">${s.passRate}%</div>
      </div>
    </div>
  `;

  // 审美学习统计条
  if (aestheticStats.total > 0) {
    html += `
      <div class="aesthetic-bar aesthetic-stats-bar">
        <span class="ms-badge">
          <div class="aesthetic-badge">审美学习 <span>${aestheticStats.total}</span></div>
        </span>
        <div class="aesthetic-detail">
          <span class="ms-stat">通过均分 <strong>${aestheticStats.avgApprovedScore}</strong></span>
          <span class="ms-divider"></span>
          <span class="ms-stat">跳过均分 <strong>${aestheticStats.avgSkippedScore}</strong></span>
        </div>
        ${aestheticProfile ? `<div class="aesthetic-detail">${aestheticProfile.summary || ''}</div>` : ''}
      </div>
    `;
  }

  if (reviewItems.length === 0) {
    html += `
      <div class="panel">
        <div class="empty-state">
          
          <p>\u6682\u65E0\u5F85\u5BA1\u6838\u5546\u54C1\uFF0C\u53BB\u667A\u80FD\u9009\u54C1\u9875\u91C7\u96C6\u5427</p>
          <button class="btn btn-primary" style="margin-top:16px" onclick="switchTab('discover')">\u53BB\u91C7\u96C6</button>
        </div>
      </div>`;
  } else {
    html += `<div id="review-list">${reviewItems.map(renderReviewCard).join('')}</div>`;
  }

  container.innerHTML = html;

  // Bind actions
  container.querySelectorAll('.btn-approve').forEach(btn => {
    btn.addEventListener('click', () => handleReviewAction(btn.dataset.id, 'approve'));
  });
  container.querySelectorAll('.btn-skip').forEach(btn => {
    btn.addEventListener('click', () => handleReviewAction(btn.dataset.id, 'skip'));
  });
}

function renderReviewCard(item) {
  const score = item.filter_score || 0;
  const scoreClass = score >= 75 ? 'high' : score >= 50 ? 'medium' : 'low';
  const pricing = item.pricing || {};

  // Extract source id for display
  const sourceId = (item.source || '').replace('1688_', '');

  return `
    <div class="review-card" data-card-id="${item.id}">
      <div class="review-card-inner">
        <img class="review-card-image" src="${item.image_url || ''}" alt="" referrerPolicy="no-referrer" crossOrigin="anonymous" onerror="handleImgError(this)" data-original-url="${item.image_url || ''}" data-product-id="${(item.source || '').replace('1688_', '')}" data-retry="0">
        <div class="review-card-info">
          <div class="review-card-title">${item.title}</div>
          <div class="review-card-meta">
            <span class="review-card-price">\u00A5${(item.cost_price || 0).toFixed(2)}</span>
            <span class="review-card-score ${scoreClass}">AI ${score}</span>
          </div>
          <div class="review-card-supplier">${sourceId ? '1688 #' + sourceId : ''}</div>
        </div>
      </div>
      <div class="review-pricing">
        ${renderPricingChips(pricing)}
      </div>
      <div class="review-actions">
        <button class="btn btn-approve" data-id="${item.id}">\u2713 \u901A\u8FC7</button>
        <button class="btn btn-skip" data-id="${item.id}">\u8DF3\u8FC7</button>
      </div>
    </div>
  `;
}

function renderPricingChips(pricing) {
  const markets = ['MY', 'TH', 'SG'];
  return markets.map(code => {
    const p = pricing[code];
    if (!p) return '';
    const profitClass = p.profitMargin >= 0 ? 'positive' : 'negative';
    return `
      <div class="pricing-chip">
        <span class="pricing-flag">${code}</span>
        <div class="pricing-detail">
          <span class="pricing-sell">${p.currency} ${p.sellingPrice.toFixed(2)}</span>
          <span class="pricing-profit ${profitClass}">\u5229\u6DA6 ${p.profitMargin.toFixed(0)}%</span>
        </div>
      </div>
    `;
  }).join('');
}

async function handleReviewAction(productId, action) {
  const card = document.querySelector(`[data-card-id="${productId}"]`);
  if (!card) return;

  // Slide animation
  card.classList.add(action === 'approve' ? 'slide-right' : 'slide-left');

  try {
    const item = reviewItems.find(i => i.id === Number(productId));
    const productData = item ? {
      id: (item.source || '').replace('1688_', ''),
      title: item.title,
      imageUrl: item.image_url,
      price: item.cost_price,
      category: '',
      visionScore: item.filter_score,
      ruleScore: item.filter_score,
    } : {};
    await apiRequest(`/products/${productId}/${action}`, {
      method: 'POST',
      body: JSON.stringify({ productData }),
    });

    // Update stats locally
    if (action === 'approve') {
      reviewStats.approved++;
    } else {
      reviewStats.skipped++;
    }
    reviewStats.pending = Math.max(0, reviewStats.pending - 1);
    const total = reviewStats.approved + reviewStats.skipped;
    reviewStats.passRate = total > 0 ? Math.round((reviewStats.approved / total) * 100) : 0;

    // Remove from list after animation
    setTimeout(() => {
      reviewItems = reviewItems.filter(item => item.id !== Number(productId));
      updateReviewBadge(reviewItems.length);

      // Re-render stats + list
      const container = document.getElementById('main-content');
      if (container && activeTab === 'review') {
        renderReviewContent(container);
      }
    }, 400);

    showToast(action === 'approve' ? '\u5546\u54C1\u5DF2\u901A\u8FC7\uFF0C\u8FDB\u5165\u4E0A\u54C1\u961F\u5217' : '\u5DF2\u8DF3\u8FC7');
  } catch {
    card.classList.remove('slide-right', 'slide-left');
    showToast('\u64CD\u4F5C\u5931\u8D25', 'error');
  }
}

// ===================================================
//  LISTING TAB
// ===================================================
let listingItems = [];
let listingInProgress = false;
let miaoshouListingActive = false;
let miaoshouListingAutoMode = false;
// 步骤定义：stepNum → 显示名称
const MS_STEPS = [
  { num: 1,  label: '选择店铺' },
  { num: 2,  label: '打开编辑' },
  { num: 3,  label: '清理标题' },
  { num: 4,  label: '消除水印' },
  { num: 5,  label: '定价库存' },
  { num: 7,  label: '物流信息' },
  { num: 8,  label: '多国家售卖' },
  { num: 9,  label: '保存同步' },
  { num: 10, label: '其他店铺' },
  { num: 11, label: '关闭编辑' },
  { num: 12, label: '批量发布' },
];
// 每个步骤的状态：'pending' | 'running' | 'done' | 'error' | 'warn'
let msStepStates = {};
let msStepErrors = {};  // step → error 或 warning 文字
// 用户面向的商品行号（1-indexed，符合直觉）；发给后端前 -1 转 0-indexed
let msProductIndex = 1;

// 上品参数（页面刷新重置为默认）
const MS_WATERMARK_ALL = ['去除水印', '去除logo', '去除文字'];
const MS_DESC_DEFAULT = 'All products in this store are shipped from China, with an estimated delivery time of about 12 days. If you have any questions, please contact customer service. Thank you~';
let listingParams = {
  priceMultiplier: 1.8,
  stock: 99,
  watermarkOptions: ['去除水印', '去除logo'],
  defaultDesc: MS_DESC_DEFAULT
};
// 参数折叠面板展开状态（跨 re-render 保留）
let msParamsOpen = false;

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function msResetSteps() {
  msStepStates = {};
  msStepErrors = {};
  MS_STEPS.forEach(s => { msStepStates[s.num] = 'pending'; msStepErrors[s.num] = ''; });
}
msResetSteps();

async function renderListing(container) {
  container.innerHTML = '<div class="loading-overlay"><div class="spinner"></div>加载上品队列...</div>';
  try {
    const data = await apiRequest('/listing/list');
    listingItems = data.items || [];
    renderListingContent(container);
  } catch {
    container.innerHTML = '<div class="empty-state"><p>加载失败</p></div>';
  }
}

function renderMiaoshouListingPanel() {
  const stepBtnsHtml = MS_STEPS.map(s => {
    const state = msStepStates[s.num] || 'pending';
    let btnClass = 'ms-step-btn';
    let extra = '';
    if (state === 'done')         btnClass += ' ms-step-done';
    else if (state === 'warn')    btnClass += ' ms-step-warn';
    else if (state === 'running') { btnClass += ' ms-step-running'; extra = ' disabled'; }
    else if (state === 'error')   btnClass += ' ms-step-error';
    if (miaoshouListingActive && state !== 'running') extra = ' disabled';
    const title = (state === 'warn' || state === 'error') && msStepErrors[s.num]
      ? ` title="${escapeHtml(msStepErrors[s.num])}"` : '';
    return `<button class="${btnClass}" data-step="${s.num}"${extra}${title}>${s.num}. ${s.label}</button>`;
  }).join('');

  // 错误信息显示
  const errorStep = MS_STEPS.find(s => msStepStates[s.num] === 'error');
  const errorHtml = errorStep
    ? `<div id="ms-step-error" style="margin-top:10px;padding:10px 14px;background:var(--bg-error, #fef2f2);border:1px solid var(--accent-red);border-radius:8px;font-size:13px;color:var(--accent-red);word-break:break-all">
        <strong>步骤${errorStep.num} ${errorStep.label} 失败:</strong> ${escapeHtml(msStepErrors[errorStep.num])}
      </div>`
    : '';

  // 警告信息（步骤完成但有警告，如步骤7类目未匹配）
  const warnSteps = MS_STEPS.filter(s => msStepStates[s.num] === 'warn');
  const warnHtml = warnSteps.length > 0
    ? `<div style="margin-top:10px;padding:10px 14px;background:rgba(245,158,11,0.08);border:1px solid #f59e0b;border-radius:8px;font-size:13px;color:#b45309;word-break:break-all">
        ${warnSteps.map(s => `<div><strong>步骤${s.num} ${s.label}:</strong> ${escapeHtml(msStepErrors[s.num] || '')}</div>`).join('')}
      </div>`
    : '';

  const allDone = MS_STEPS.every(s => msStepStates[s.num] === 'done' || msStepStates[s.num] === 'warn');
  const doneHtml = allDone
    ? '<div style="margin-top:10px;padding:10px 14px;background:var(--bg-success, #f0fdf4);border:1px solid var(--accent-green);border-radius:8px;font-size:13px;color:var(--accent-green);font-weight:bold">全部步骤完成</div>'
    : '';

  // 参数设置折叠面板
  const wmOpts = listingParams.watermarkOptions || [];
  const paramsHtml = `
    <details class="ms-params"${msParamsOpen ? ' open' : ''}>
      <summary>参数设置（默认值，页面刷新重置）</summary>
      <div class="ms-params-grid">
        <label>
          价格倍率
          <input type="number" id="ms-param-price" step="0.1" min="0.1" value="${listingParams.priceMultiplier}" ${miaoshouListingActive ? 'disabled' : ''}>
        </label>
        <label>
          库存数量
          <input type="number" id="ms-param-stock" min="1" step="1" value="${listingParams.stock}" ${miaoshouListingActive ? 'disabled' : ''}>
        </label>
        <div class="ms-params-wm">
          <span style="font-size:12px;color:var(--text-secondary);margin-right:6px">消除水印选项:</span>
          ${MS_WATERMARK_ALL.map(opt => `
            <label><input type="checkbox" class="ms-param-wm" value="${escapeHtml(opt)}" ${wmOpts.includes(opt) ? 'checked' : ''} ${miaoshouListingActive ? 'disabled' : ''}> ${escapeHtml(opt)}</label>
          `).join('')}
        </div>
        <label class="ms-params-desc">
          产品描述默认文字（步骤3c，商品描述为空时填入）
          <textarea id="ms-param-desc" rows="3" ${miaoshouListingActive ? 'disabled' : ''}>${escapeHtml(listingParams.defaultDesc)}</textarea>
        </label>
      </div>
    </details>
  `;

  return `
    <div class="panel" style="margin-bottom:20px">
      <div class="panel-header"><h3>妙手上品</h3></div>
      <div style="padding:16px">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:14px">
          <button class="btn btn-primary btn-sm" id="btn-ms-nav">打开妙手采集箱</button>
          <div style="display:flex;align-items:center;gap:4px">
            <label style="font-size:13px;color:var(--text-secondary)">商品行号:</label>
            <input type="number" id="ms-product-index" value="${msProductIndex}" min="1" max="50"
              style="width:60px;padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px"
              ${miaoshouListingActive ? 'disabled' : ''}
              title="1=第一个商品，2=第二个，依次类推">
            <span style="font-size:11px;color:var(--text-tertiary);white-space:nowrap">1=第一个，2=第二个，依次类推</span>
          </div>
          <label style="font-size:13px;display:flex;align-items:center;gap:4px;cursor:pointer;margin-left:8px">
            <input type="checkbox" id="ms-auto-mode" ${miaoshouListingAutoMode ? 'checked' : ''} ${miaoshouListingActive ? 'disabled' : ''}>
            自动模式
          </label>
          <button class="btn btn-sm" id="btn-ms-reset" style="margin-left:auto;color:var(--text-secondary)">重置</button>
        </div>
        ${paramsHtml}
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px" id="ms-step-buttons">
          ${stepBtnsHtml}
        </div>
        ${errorHtml}
        ${warnHtml}
        ${doneHtml}
      </div>
    </div>`;
}

function bindMiaoshouListingEvents() {
  // 导航按钮
  const navBtn = document.getElementById('btn-ms-nav');
  if (navBtn) {
    navBtn.addEventListener('click', async () => {
      navBtn.disabled = true;
      navBtn.textContent = '导航中...';
      try {
        const r = await apiRequest('/miaoshou/navigate-to-collection', { method: 'POST' });
        showToast(r.message || '已打开采集箱');
      } catch (e) { showToast(e.message, 'error'); }
      navBtn.disabled = false;
      navBtn.textContent = '打开妙手采集箱';
    });
  }

  // 自动模式 checkbox
  const autoCheck = document.getElementById('ms-auto-mode');
  if (autoCheck) {
    autoCheck.addEventListener('change', () => { miaoshouListingAutoMode = autoCheck.checked; });
  }

  // 商品行号 — 输入时持久化到变量，防止面板刷新丢失
  const idxInput = document.getElementById('ms-product-index');
  if (idxInput) {
    idxInput.addEventListener('input', () => {
      // 1-indexed：用户输入 0 或非法值统一夹到 1
      const v = parseInt(idxInput.value);
      msProductIndex = (Number.isFinite(v) && v >= 1) ? v : 1;
    });
    // 失焦时若输入框残留 0 / 空，回写显示为 1，避免视觉残留
    idxInput.addEventListener('blur', () => {
      if (msProductIndex < 1) msProductIndex = 1;
      idxInput.value = String(msProductIndex);
    });
  }

  // 重置按钮
  const resetBtn = document.getElementById('btn-ms-reset');
  if (resetBtn) {
    resetBtn.addEventListener('click', async () => {
      if (miaoshouListingActive) return;
      msResetSteps();
      try { await apiRequest('/listing/reset', { method: 'POST' }); } catch {}
      const container = document.getElementById('main-content');
      if (container) renderListingContent(container);
    });
  }

  // 步骤按钮
  const btnWrap = document.getElementById('ms-step-buttons');
  if (btnWrap) {
    btnWrap.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-step]');
      if (!btn || btn.disabled || miaoshouListingActive) return;
      const stepNum = parseInt(btn.dataset.step);
      if (miaoshouListingAutoMode) {
        await msRunAutoFrom(stepNum);
      } else {
        await msRunSingleStep(stepNum);
      }
    });
  }

  // 参数设置 — 输入时即时同步到 listingParams
  const priceInput = document.getElementById('ms-param-price');
  if (priceInput) priceInput.addEventListener('input', () => {
    const v = parseFloat(priceInput.value);
    if (!isNaN(v) && v > 0) listingParams.priceMultiplier = v;
  });
  const stockInput = document.getElementById('ms-param-stock');
  if (stockInput) stockInput.addEventListener('input', () => {
    const v = parseInt(stockInput.value);
    if (!isNaN(v) && v >= 1) listingParams.stock = v;
  });
  const descInput = document.getElementById('ms-param-desc');
  if (descInput) descInput.addEventListener('input', () => {
    listingParams.defaultDesc = descInput.value;
  });
  document.querySelectorAll('input.ms-param-wm').forEach(cb => {
    cb.addEventListener('change', () => {
      const checked = Array.from(document.querySelectorAll('input.ms-param-wm:checked')).map(c => c.value);
      listingParams.watermarkOptions = checked;
    });
  });
  // 记忆参数面板开/合状态
  const paramsDetails = document.querySelector('.ms-params');
  if (paramsDetails) paramsDetails.addEventListener('toggle', () => { msParamsOpen = paramsDetails.open; });
}

// 执行单个步骤
async function msRunSingleStep(stepNum) {
  if (miaoshouListingActive) return;
  miaoshouListingActive = true;
  msStepStates[stepNum] = 'running';
  msStepErrors[stepNum] = '';
  msRefreshPanel();

  // 用户面向 1-indexed → 后端 0-indexed
  const idx = Math.max(0, msProductIndex - 1);
  try {
    const r = await apiRequest(`/listing/step/${stepNum}`, {
      method: 'POST',
      body: JSON.stringify({ productIndex: idx, params: listingParams })
    });
    if (r.success) {
      if (r.warning) {
        msStepStates[stepNum] = 'warn';
        msStepErrors[stepNum] = r.warning;
      } else {
        msStepStates[stepNum] = 'done';
      }
    } else {
      msStepStates[stepNum] = 'error';
      msStepErrors[stepNum] = r.message || '未知错误';
    }
  } catch (e) {
    msStepStates[stepNum] = 'error';
    msStepErrors[stepNum] = e.message || '请求失败';
  }
  miaoshouListingActive = false;
  msRefreshPanel();
}

// 自动模式：从指定步骤开始依次执行
async function msRunAutoFrom(startStep) {
  if (miaoshouListingActive) return;
  miaoshouListingActive = true;

  // 用户面向 1-indexed → 后端 0-indexed
  const idx = Math.max(0, msProductIndex - 1);
  const startIdx = MS_STEPS.findIndex(s => s.num === startStep);

  for (let i = startIdx; i < MS_STEPS.length; i++) {
    const s = MS_STEPS[i];
    msStepStates[s.num] = 'running';
    msStepErrors[s.num] = '';
    msRefreshPanel();

    try {
      const r = await apiRequest(`/listing/step/${s.num}`, {
        method: 'POST',
        body: JSON.stringify({ productIndex: idx, params: listingParams })
      });
      if (r.success) {
        if (r.warning) {
          msStepStates[s.num] = 'warn';
          msStepErrors[s.num] = r.warning;
        } else {
          msStepStates[s.num] = 'done';
        }
      } else {
        msStepStates[s.num] = 'error';
        msStepErrors[s.num] = r.message || '未知错误';
        msRefreshPanel();
        break; // 失败即停（warn 不停）
      }
    } catch (e) {
      msStepStates[s.num] = 'error';
      msStepErrors[s.num] = e.message || '请求失败';
      msRefreshPanel();
      break;
    }
  }
  miaoshouListingActive = false;
  msRefreshPanel();
}

// 刷新面板（不重新加载整个列表）
function msRefreshPanel() {
  const container = document.getElementById('main-content');
  if (!container) return;
  const panel = container.querySelector('.panel');
  if (panel) {
    // 只替换妙手面板部分
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = renderMiaoshouListingPanel();
    const oldPanel = container.firstElementChild;
    if (oldPanel) container.replaceChild(tempDiv.firstElementChild, oldPanel);
    bindMiaoshouListingEvents();
  }
}

function renderListingContent(container) {
  const msPanel = renderMiaoshouListingPanel();

  if (listingItems.length === 0) {
    container.innerHTML = msPanel + `
      <div class="panel">
        <div class="panel-header"><h3>\u4E0A\u54C1\u961F\u5217</h3></div>
        <div class="empty-state">
          
          <p>\u6682\u65E0\u5F85\u4E0A\u54C1\u5546\u54C1\uFF0C\u53BB\u5BA1\u6838\u9762\u677F\u901A\u8FC7\u5546\u54C1\u5427</p>
          <button class="btn btn-primary" style="margin-top:16px" onclick="switchTab('review')">\u53BB\u5BA1\u6838</button>
        </div>
      </div>`;
    bindMiaoshouListingEvents();
    return;
  }

  const approvedCount = listingItems.filter(i => i.status === 'approved').length;
  const listingCount = listingItems.filter(i => i.status === 'listing').length;
  const listedCount = listingItems.filter(i => i.status === 'listed').length;
  const total = listingItems.length;

  let html = msPanel;

  // Header stats
  html += `
    <div class="listing-header">
      <span class="listing-count">共 <strong>${total}</strong> 个商品</span>
      <span class="listing-count">
        待上品 <strong>${approvedCount}</strong>
        \u00A0\u00B7\u00A0上品中 <strong>${listingCount}</strong>
        \u00A0\u00B7\u00A0已上架 <strong>${listedCount}</strong>
      </span>
      <button class="btn btn-sm btn-ghost" id="btn-listing-clear" style="margin-left:auto;color:var(--accent-red)">清空全部</button>
    </div>
  `;

  // Progress bar (visible when listing in progress)
  if (listingCount > 0 || listingInProgress) {
    const progress = total > 0 ? Math.round(((listedCount + listingCount) / total) * 100) : 0;
    html += `
      <div class="listing-progress-wrap">
        <div class="listing-progress-bar">
          <div class="listing-progress-fill" id="listing-progress" style="width:${progress}%"></div>
        </div>
        <div class="listing-progress-text">
          <span>\u4E0A\u54C1\u8FDB\u5EA6</span>
          <span class="done">${listedCount + listingCount} / ${total}</span>
        </div>
      </div>
    `;
  }

  // Start button
  if (approvedCount > 0) {
    html += `<button class="btn btn-listing-start" id="btn-listing-start" ${listingInProgress ? 'disabled' : ''}>
      ${listingInProgress ? '\u4E0A\u54C1\u4E2D...' : '\u4E00\u952E\u4E0A\u54C1 (' + approvedCount + ' \u4E2A\u5546\u54C1)'}
    </button>`;
  }

  // Cards
  html += `<div id="listing-list">${listingItems.map(renderListingCard).join('')}</div>`;

  container.innerHTML = html;

  // Bind miaoshou listing events
  bindMiaoshouListingEvents();

  // Bind start button
  const startBtn = document.getElementById('btn-listing-start');
  if (startBtn) {
    startBtn.addEventListener('click', startListing);
  }

  // Bind market chip toggles
  container.querySelectorAll('.market-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      chip.classList.toggle('selected');
    });
  });

  // Bind 一键采集到妙手按钮
  container.querySelectorAll('.btn-collect-1688').forEach(btn => {
    btn.addEventListener('click', () => doCollectFrom1688(btn.dataset.url, btn));
  });

  // Bind 删除按钮
  container.querySelectorAll('.btn-listing-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('确定删除这个商品？')) return;
      try {
        const res = await apiRequest('/listing/delete', {
          method: 'POST',
          body: JSON.stringify({ id: btn.dataset.id }),
        });
        if (res.success) {
          showToast('已删除');
          renderListing(document.getElementById('main-content'));
        } else {
          showToast(res.message || '删除失败', 'error');
        }
      } catch (err) {
        showToast('删除失败', 'error');
      }
    });
  });

  // Bind 清空所有按钮
  const clearBtn = document.getElementById('btn-listing-clear');
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      if (!confirm('确定清空所有上品商品？此操作不可恢复！')) return;
      try {
        const res = await apiRequest('/listing/clear', { method: 'POST' });
        if (res.success) {
          showToast('已清空');
          renderListing(document.getElementById('main-content'));
        } else {
          showToast(res.message || '清空失败', 'error');
        }
      } catch (err) {
        showToast('清空失败', 'error');
      }
    });
  }
}

async function doCollectFrom1688(url, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  const origText = btn.textContent;
  btn.textContent = '采集中...';
  try {
    const res = await apiRequest('/collect/from-1688', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
    if (res.success) {
      btn.textContent = '\u2705 已采集到妙手';
      btn.classList.add('btn-collected');
      showToast(res.message || '采集成功');
    } else {
      btn.disabled = false;
      btn.textContent = origText;
      showToast(res.message || '采集失败', 'error');
    }
  } catch (err) {
    btn.disabled = false;
    btn.textContent = origText;
    showToast('采集失败: ' + err.message, 'error');
  }
}

function renderListingCard(item) {
  const pricing = item.pricing || {};
  const statusLabel = { approved: '\u5F85\u4E0A\u54C1', listing: '\u4E0A\u54C1\u4E2D', listed: '\u5DF2\u4E0A\u67B6' };
  const statusClass = item.status;
  const markets = ['MY', 'TH', 'SG'];

  return `
    <div class="listing-card" data-listing-id="${item.id}">
      <div class="listing-card-top">
        <img class="listing-card-image" src="${item.image_url || ''}" alt="" referrerPolicy="no-referrer" crossOrigin="anonymous" onerror="handleImgError(this)" data-original-url="${item.image_url || ''}" data-product-id="${(item.source || '').replace('1688_', '')}" data-retry="0">
        <div class="listing-card-info">
          <div class="listing-card-title">${item.title}</div>
          <div class="listing-card-row">
            <span class="listing-cost">\u00A5${(item.cost_price || 0).toFixed(2)}</span>
            <span class="status-tag ${statusClass}">${statusLabel[item.status] || item.status}</span>
          </div>
        </div>
      </div>
      <div class="listing-markets country-grid">
        ${markets.map(code => {
          const p = pricing[code];
          if (!p) return '';
          const profitClass = p.profitMargin >= 0 ? 'positive' : 'negative';
          return `
            <div class="market-chip country-badge selected" data-market="${code}">
              <span class="market-chip-flag country-code">${code}</span>
              <div class="market-chip-info country-pricing">
                <span class="market-chip-price"><span class="currency">${p.currency}</span>${p.sellingPrice.toFixed(2)}</span>
                <span class="market-chip-profit ${profitClass}">\u5229\u6DA6 ${p.profitMargin.toFixed(0)}%</span>
              </div>
              <span class="market-chip-check"><svg class="ic-check-circle" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg></span>
            </div>
          `;
        }).join('')}
      </div>
      <div class="listing-card-actions">
        ${item.source_url ? `<button class="btn btn-collect btn-collect-1688" data-url="${item.source_url}">一键采集到妙手</button>` : ''}
        <button class="btn btn-listing-delete" data-id="${item.id}" title="删除">删除</button>
      </div>
    </div>
  `;
}

async function startListing() {
  const approvedCount = listingItems.filter(i => i.status === 'approved').length;
  if (approvedCount === 0 || listingInProgress) return;

  listingInProgress = true;
  const container = document.getElementById('main-content');
  renderListingContent(container);

  try {
    await apiRequest('/listing/start', {
      method: 'POST',
      body: JSON.stringify({ markets: ['MY', 'TH', 'SG'] }),
    });

    // Update local state
    listingItems.forEach(item => {
      if (item.status === 'approved') item.status = 'listing';
    });
    renderListingContent(container);

    // Animate progress bar
    const progressEl = document.getElementById('listing-progress');
    if (progressEl) {
      requestAnimationFrame(() => { progressEl.style.width = '60%'; });
    }

    showToast('\u4E0A\u54C1\u4EFB\u52A1\u5DF2\u542F\u52A8');

    // Simulate completion after delay
    setTimeout(async () => {
      try {
        await apiRequest('/listing/complete', { method: 'POST' });
        listingItems.forEach(item => {
          if (item.status === 'listing') item.status = 'listed';
        });
        listingInProgress = false;
        if (activeTab === 'listing') {
          renderListingContent(document.getElementById('main-content'));
        }
        showToast('\u5168\u90E8\u5546\u54C1\u5DF2\u4E0A\u67B6\u6210\u529F');
      } catch {
        listingInProgress = false;
      }
    }, 3000);

  } catch {
    listingInProgress = false;
    showToast('\u4E0A\u54C1\u5931\u8D25', 'error');
    renderListingContent(container);
  }
}

// ===================================================
//  RULES TAB
// ===================================================
function renderRules(container) {
  const s = rulesState;
  container.innerHTML = `
    <div class="panel">
      <div class="panel-header"><h3>\u9009\u54C1\u89C4\u5219\u914D\u7F6E</h3></div>
      <div class="rules-form" id="rules-form">

        <div class="form-group">
          <label class="form-label">\u91C7\u8D2D\u4EF7\u683C\u533A\u95F4 (\u00A5)</label>
          <div class="form-row">
            <input class="form-input" id="rule-min-price" type="number" placeholder="\u6700\u4F4E\u4EF7" value="${s.minPrice}" step="0.1">
            <span class="form-separator">\u2014</span>
            <input class="form-input" id="rule-max-price" type="number" placeholder="\u6700\u9AD8\u4EF7" value="${s.maxPrice}" step="0.1">
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">\u6700\u4F4E\u6708\u9500\u91CF</label>
          <input class="form-input" id="rule-min-sales" type="number" placeholder="0 = \u4E0D\u9650\u5236" value="${s.minSales}">
          <span class="form-hint">\u8BBE\u7F6E\u4E3A 0 \u6216\u7559\u7A7A\u8868\u793A\u4E0D\u9650\u5236\u6708\u9500</span>
        </div>

        <div class="form-group">
          <label class="form-label">\u76EE\u6807\u54C1\u7C7B</label>
          <div class="checkbox-group" id="rule-categories">
            ${CATEGORIES.map(c => `
              <label class="checkbox-item ${s.categories.includes(c) ? 'checked' : ''}">
                <input type="checkbox" value="${c}" ${s.categories.includes(c) ? 'checked' : ''}>
                <span class="check-indicator">\u2713</span>
                <span class="checkbox-label">${c}</span>
              </label>
            `).join('')}
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">\u5173\u952E\u8BCD\u8FC7\u6EE4</label>
          <div class="keyword-input-wrap" id="keyword-wrap">
            ${s.keywords.map(kw => `<span class="keyword-tag">${kw}<span class="keyword-remove" data-kw="${kw}">\u00D7</span></span>`).join('')}
            <input class="keyword-input" id="keyword-input" placeholder="\u8F93\u5165\u540E\u6309\u56DE\u8F66\u6DFB\u52A0">
          </div>
          <span class="form-hint">\u5546\u54C1\u6807\u9898\u5305\u542B\u4EFB\u4E00\u5173\u952E\u8BCD\u5373\u52A0\u5206</span>
        </div>

        <div class="form-group">
          <label class="form-label">AI \u63A8\u8350\u9608\u503C</label>
          <div class="range-wrap">
            <input class="range-slider" id="rule-threshold" type="range" min="0" max="100" value="${s.threshold}">
            <span class="range-value" id="threshold-value">${s.threshold}</span>
          </div>
          <span class="form-hint">\u8BC4\u5206\u9AD8\u4E8E\u6B64\u503C\u7684\u5546\u54C1\u5C06\u88AB\u6807\u8BB0\u4E3A\u300CAI\u63A8\u8350\u300D</span>
        </div>

        <div class="form-group">
          <label class="form-label">\u7ADE\u54C1\u5BC6\u5EA6\u4E0A\u9650</label>
          <input class="form-input" id="rule-max-competitors" type="number" placeholder="\u4E0D\u9650\u5236" value="${s.maxCompetitors}">
          <span class="form-hint">\u540C\u6B3E\u5356\u5BB6\u6570\u8D85\u8FC7\u6B64\u503C\u5219\u964D\u4F4E\u8BC4\u5206</span>
        </div>

      </div>
      <div class="save-bar">
        <button class="btn btn-save" id="btn-save-rules">\u4FDD\u5B58\u89C4\u5219</button>
      </div>
    </div>

    <div class="panel" style="margin-top:12px">
      <div class="panel-header"><h3>审美学习</h3></div>
      <div id="aesthetic-section" style="padding:16px 20px">
        <div class="loading-overlay"><div class="spinner"></div>加载中...</div>
      </div>
    </div>

    <div class="panel" style="margin-top:12px">
      <div class="panel-header"><h3>品类重量尺寸配置</h3></div>
      <div id="category-specs-section" style="padding:16px 20px">
        <div class="loading-overlay"><div class="spinner"></div>加载中...</div>
      </div>
    </div>

    <div class="panel" style="margin-top:12px">
      <div class="panel-header"><h3>API 配置</h3></div>
      <div id="api-config-section" style="padding:16px 20px">
        <div class="loading-overlay"><div class="spinner"></div>加载中...</div>
      </div>
    </div>
  `;

  // Checkbox toggle
  document.querySelectorAll('#rule-categories .checkbox-item').forEach(item => {
    item.addEventListener('click', () => {
      const input = item.querySelector('input');
      input.checked = !input.checked;
      item.classList.toggle('checked', input.checked);
    });
  });

  // Threshold slider
  const slider = document.getElementById('rule-threshold');
  const valueEl = document.getElementById('threshold-value');
  slider.addEventListener('input', () => { valueEl.textContent = slider.value; });

  // Keyword input
  const kwInput = document.getElementById('keyword-input');
  let kwComposing = false;
  kwInput.addEventListener('compositionstart', () => { kwComposing = true; });
  kwInput.addEventListener('compositionend', () => { kwComposing = false; });
  kwInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !kwComposing && !e.isComposing && kwInput.value.trim()) {
      e.preventDefault();
      addKeyword(kwInput.value.trim());
      kwInput.value = '';
    }
  });

  // Remove keyword
  document.querySelectorAll('.keyword-remove').forEach(btn => {
    btn.addEventListener('click', () => removeKeyword(btn.dataset.kw));
  });

  // Save
  document.getElementById('btn-save-rules').addEventListener('click', saveRules);

  // Load aesthetic section
  loadAestheticSection();
  // Load category-specs section
  loadCategorySpecsSection();
  // Load API config status
  loadApiConfigSection();
}

// API 配置状态展示（不展示 key 值，仅显示已配置/未配置 + 代理是否启用）
async function loadApiConfigSection() {
  const section = document.getElementById('api-config-section');
  if (!section) return;
  try {
    const s = await apiRequest('/system/config-status');
    const dot = (state) => {
      const colors = {
        configured: '#10B981',   // 绿
        missing:    '#EF4444',   // 红
        unused:     '#A1A1AA',   // 灰
      };
      return `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${colors[state]||'#A1A1AA'};margin-right:6px;vertical-align:middle"></span>`;
    };
    const stateLabel = (state) => ({
      configured: '已配置',
      missing:    '未配置',
      unused:     '未启用',
    }[state] || state);
    const proxyText = s.proxyEnabled
      ? `<span style="color:var(--success);font-weight:500">已启用</span> <span style="color:var(--text-tertiary);font-family:var(--font-mono);font-size:13px">${escapeHtml(s.proxy)}</span>`
      : `<span style="color:var(--text-tertiary)">未启用（直连）</span>`;
    section.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:12px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span style="color:var(--text-secondary);font-size:13px">Qwen-VL API Key</span>
          <span style="font-size:13px;font-weight:500">${dot(s.qwen)}${stateLabel(s.qwen)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span style="color:var(--text-secondary);font-size:13px">DeepSeek API Key</span>
          <span style="font-size:13px;font-weight:500">${dot(s.deepseek)}${stateLabel(s.deepseek)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span style="color:var(--text-secondary);font-size:13px">阿里巴巴分销 API</span>
          <span style="font-size:13px;font-weight:500">${dot(s.alibaba)}${stateLabel(s.alibaba)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span style="color:var(--text-secondary);font-size:13px">HTTP 代理</span>
          <span style="font-size:13px">${proxyText}</span>
        </div>
        <p style="margin-top:8px;padding-top:12px;border-top:1px solid var(--border-subtle);font-size:12px;color:var(--text-tertiary);line-height:1.6">
          密钥从项目根目录的 <code style="font-family:var(--font-mono);background:var(--bg-surface);padding:1px 5px;border-radius:4px">.env</code> 文件读取（参见 <code style="font-family:var(--font-mono);background:var(--bg-surface);padding:1px 5px;border-radius:4px">.env.example</code>），出于安全考虑此处不显示具体值。
        </p>
      </div>
    `;
  } catch {
    section.innerHTML = '<p style="color:var(--text-tertiary)">加载失败</p>';
  }
}

async function loadAestheticSection() {
  const section = document.getElementById('aesthetic-section');
  if (!section) return;
  try {
    const [stats, profileData] = await Promise.all([
      apiRequest('/aesthetic/stats'),
      apiRequest('/aesthetic/profile'),
    ]);
    const profile = profileData?.profile;
    let html = `
      <div class="aesthetic-profile-box">
        <p>已学习 <strong>${stats.total || 0}</strong> 条记录（通过 ${stats.approved || 0} / 跳过 ${stats.skipped || 0}）</p>
        <p>通过均分: <strong>${stats.avgApprovedScore || 0}</strong> &nbsp; 跳过均分: <strong>${stats.avgSkippedScore || 0}</strong></p>
    `;
    if (profile) {
      html += `
        <div style="margin-top:12px;padding:12px;background:var(--bg-input);border-radius:var(--radius-sm);border:1px solid var(--border)">
          <p style="font-size:13px;color:var(--text-primary);margin-bottom:8px"><strong>审美画像</strong>（基于 ${profile.sampleCount || '?'} 条数据）</p>
          <p style="font-size:12px;color:var(--text-secondary);line-height:1.6">${profile.summary || '暂无'}</p>
          ${profile.preferredStyles ? `<p style="font-size:11px;color:var(--text-muted);margin-top:6px">偏好风格: ${profile.preferredStyles.join('、')}</p>` : ''}
          ${profile.preferredColors ? `<p style="font-size:11px;color:var(--text-muted)">偏好颜色: ${profile.preferredColors.join('、')}</p>` : ''}
          ${profile.avoidStyles ? `<p style="font-size:11px;color:var(--text-muted)">回避风格: ${profile.avoidStyles.join('、')}</p>` : ''}
        </div>
      `;
    } else {
      html += `<p style="font-size:12px;color:var(--text-muted);margin-top:8px">通过/跳过满10条后自动生成审美画像</p>`;
    }
    html += `
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="btn btn-primary btn-sm" id="btn-refresh-aesthetic">刷新画像</button>
          <button class="btn btn-danger btn-sm" id="btn-clear-aesthetic">清除数据</button>
        </div>
      </div>
    `;
    section.innerHTML = html;

    document.getElementById('btn-refresh-aesthetic')?.addEventListener('click', async () => {
      showToast('正在刷新审美画像...');
      await apiRequest('/aesthetic/refresh', { method: 'POST' });
      loadAestheticSection();
      showToast('审美画像已更新');
    });
    document.getElementById('btn-clear-aesthetic')?.addEventListener('click', async () => {
      if (!confirm('确定清除所有审美学习数据？')) return;
      await apiRequest('/aesthetic/clear', { method: 'POST' });
      loadAestheticSection();
      showToast('审美数据已清除');
    });
  } catch {
    section.innerHTML = '<p style="color:var(--text-muted)">加载失败</p>';
  }
}

// ── 品类重量尺寸配置编辑器 ─────────────────────────────
// 数据格式：{ categories: [{ names:[...], weight, length, width, height, aliases:[...] }] }
let categorySpecsState = { categories: [] };

async function loadCategorySpecsSection() {
  const section = document.getElementById('category-specs-section');
  if (!section) return;
  try {
    const data = await apiRequest('/category-specs');
    categorySpecsState.categories = Array.isArray(data.categories) ? data.categories : [];
    renderCategorySpecsEditor();
  } catch {
    section.innerHTML = '<p style="color:var(--text-muted)">加载失败</p>';
  }
}

function renderCategorySpecsEditor() {
  const section = document.getElementById('category-specs-section');
  if (!section) return;
  const rows = categorySpecsState.categories.map((row, i) => `
    <tr data-idx="${i}">
      <td>
        <input class="cs-names" type="text" value="${escapeHtml((row.names || []).join('/'))}" placeholder="如：手镯/手链">
      </td>
      <td><input class="cs-weight" type="number" min="1" value="${row.weight || 0}"></td>
      <td><input class="cs-length" type="number" min="1" value="${row.length || 0}"></td>
      <td><input class="cs-width"  type="number" min="1" value="${row.width  || 0}"></td>
      <td><input class="cs-height" type="number" min="1" value="${row.height || 0}"></td>
      <td>
        <input class="cs-aliases" type="text" value="${escapeHtml((row.aliases || []).join(', '))}" placeholder="bracelet, gelang, ...">
      </td>
      <td><button class="btn btn-sm cs-del" title="删除">×</button></td>
    </tr>
  `).join('');
  section.innerHTML = `
    <p style="font-size:13px;color:var(--text-secondary);margin-bottom:10px">
      妙手类目匹配品类名后，使用对应重量和尺寸填入"步骤7 物流信息"。类目名称用 <strong>/</strong> 分隔多个中文同义词，别名用 <strong>逗号</strong> 分隔本地语言（大小写不敏感）。
    </p>
    <div style="overflow-x:auto">
      <table class="cs-table" style="width:100%;border-collapse:collapse;font-size:13px">
        <thead>
          <tr>
            <th style="text-align:left;padding:6px">品类名称（中文，/分隔）</th>
            <th>重量(g)</th>
            <th>长(cm)</th>
            <th>宽(cm)</th>
            <th>高(cm)</th>
            <th style="text-align:left;padding:6px">别名（多语言，逗号分隔）</th>
            <th></th>
          </tr>
        </thead>
        <tbody id="cs-tbody">${rows}</tbody>
      </table>
    </div>
    <div style="display:flex;gap:8px;margin-top:12px">
      <button class="btn btn-sm" id="cs-add">+ 添加品类</button>
      <button class="btn btn-save btn-sm" id="cs-save" style="margin-left:auto">保存配置</button>
      <button class="btn btn-sm" id="cs-reload">重新加载</button>
    </div>
  `;

  section.querySelectorAll('.cs-del').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const tr = e.target.closest('tr');
      const idx = parseInt(tr.dataset.idx);
      categorySpecsState.categories.splice(idx, 1);
      renderCategorySpecsEditor();
    });
  });
  document.getElementById('cs-add').addEventListener('click', () => {
    categorySpecsState.categories.push({ names: [], weight: 80, length: 12, width: 15, height: 2, aliases: [] });
    renderCategorySpecsEditor();
  });
  document.getElementById('cs-reload').addEventListener('click', loadCategorySpecsSection);
  document.getElementById('cs-save').addEventListener('click', saveCategorySpecs);
}

async function saveCategorySpecs() {
  const tbody = document.getElementById('cs-tbody');
  if (!tbody) return;
  const rows = [];
  for (const tr of tbody.querySelectorAll('tr')) {
    const namesText = tr.querySelector('.cs-names').value.trim();
    if (!namesText) continue; // 空行跳过
    const names = namesText.split(/[\/／]/).map(s => s.trim()).filter(Boolean);
    if (names.length === 0) continue;
    const weight = parseInt(tr.querySelector('.cs-weight').value);
    const length = parseInt(tr.querySelector('.cs-length').value);
    const width  = parseInt(tr.querySelector('.cs-width').value);
    const height = parseInt(tr.querySelector('.cs-height').value);
    if ([weight, length, width, height].some(v => !Number.isFinite(v) || v <= 0)) {
      showToast(`品类"${names[0]}"的重量/尺寸必须是正整数`, 'error');
      return;
    }
    const aliases = tr.querySelector('.cs-aliases').value
      .split(',').map(s => s.trim()).filter(Boolean);
    rows.push({ names, weight, length, width, height, aliases });
  }
  try {
    const r = await apiRequest('/category-specs', {
      method: 'POST',
      body: JSON.stringify({ version: 1, categories: rows })
    });
    if (r.success) {
      showToast(`已保存 ${r.count} 个品类`);
      categorySpecsState.categories = rows;
    } else {
      showToast(r.message || '保存失败', 'error');
    }
  } catch (e) {
    showToast('保存失败: ' + (e.message || ''), 'error');
  }
}

function addKeyword(kw) {
  if (rulesState.keywords.includes(kw)) return;
  rulesState.keywords.push(kw);
  if (activeTab === 'rules') renderRules(document.getElementById('main-content'));
}

function removeKeyword(kw) {
  rulesState.keywords = rulesState.keywords.filter(k => k !== kw);
  if (activeTab === 'rules') renderRules(document.getElementById('main-content'));
}

async function saveRules() {
  const checkedCats = [];
  document.querySelectorAll('#rule-categories input:checked').forEach(input => {
    checkedCats.push(input.value);
  });

  const payload = {
    ruleName: '默认规则',
    minPrice: parseFloat(document.getElementById('rule-min-price').value) || null,
    maxPrice: parseFloat(document.getElementById('rule-max-price').value) || null,
    minSales: parseInt(document.getElementById('rule-min-sales').value) || null,
    categories: checkedCats,
    keywords: rulesState.keywords,
    threshold: parseInt(document.getElementById('rule-threshold').value),
    maxCompetitors: parseInt(document.getElementById('rule-max-competitors').value) || null,
  };

  try {
    const res = await apiRequest('/rules', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.success) {
      // Update local state
      rulesState = { ...rulesState, ...payload };
      showToast('\u89C4\u5219\u5DF2\u4FDD\u5B58\uFF0C\u9009\u54C1\u8BC4\u5206\u5C06\u5B9E\u65F6\u66F4\u65B0');
      // Clear discover cache so next visit re-scores
      discoverState.products = [];
    } else {
      showToast('\u4FDD\u5B58\u5931\u8D25', 'error');
    }
  } catch {
    showToast('\u4FDD\u5B58\u5931\u8D25', 'error');
  }
}

// ===================================================
//  STATS TAB
// ===================================================
function renderStats(container) {
  container.innerHTML = `
    <div class="panel">
      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">\u5DF2\u91C7\u96C6</div>
          <div class="stat-value">0</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">\u5DF2\u4E0A\u67B6</div>
          <div class="stat-value">0</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">\u901A\u8FC7\u7387</div>
          <div class="stat-value">0%</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">\u9884\u4F30\u5229\u6DA6</div>
          <div class="stat-value">$0</div>
        </div>
      </div>
    </div>`;
}
