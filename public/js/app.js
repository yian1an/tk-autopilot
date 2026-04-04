/**
 * TK Autopilot 前端主逻辑
 */

const API_BASE = '/api';

let activeTab = 'discover';
let discoverState = { products: [], loading: false, keyword: '', category: '', stats: {} };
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
  discover: { icon: '\u{1F50D}', label: '智能选品', render: renderDiscover },
  review:   { icon: '\u{1F4CB}', label: '审核面板', render: renderReview },
  listing:  { icon: '\u{1F680}', label: '上品中心', render: renderListing },
  rules:    { icon: '\u2699\uFE0F', label: '规则设置', render: renderRules },
  stats:    { icon: '\u{1F4CA}', label: '数据报表', render: renderStats },
};

// ===== Browser status =====
let browserConnected = false;

async function checkBrowserStatus() {
  try {
    const data = await apiRequest('/browser/status');
    browserConnected = data.connected;
  } catch { browserConnected = false; }
  updateBrowserUI();
}

function updateBrowserUI() {
  const dot = document.getElementById('browser-dot');
  const label = document.getElementById('browser-label');
  if (!dot || !label) return;
  if (browserConnected) {
    dot.className = 'browser-dot connected';
    label.textContent = '1688已连接';
  } else {
    dot.className = 'browser-dot';
    label.textContent = '启动1688';
  }
}

async function toggleBrowser() {
  if (browserConnected) return;
  const btn = document.getElementById('browser-btn');
  if (btn) btn.disabled = true;
  try {
    await apiRequest('/browser/launch', { method: 'POST' });
    browserConnected = true;
    showToast('1688浏览器已启动');
  } catch {
    showToast('启动失败', 'error');
  }
  if (btn) btn.disabled = false;
  updateBrowserUI();
}

// ===== Init =====
document.addEventListener('DOMContentLoaded', () => {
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
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.tab === tab);
  });
  document.getElementById('page-title').textContent = TABS[tab].label;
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
  container.innerHTML = `
    <div class="search-bar">
      <input class="search-input" id="search-keyword" type="text"
             placeholder="\u641C\u7D221688\u5546\u54C1\u5173\u952E\u8BCD..." value="${discoverState.keyword}">
      <button class="btn btn-primary" id="btn-search">\u91C7\u96C6</button>
    </div>
    <div class="category-tags" id="category-tags">
      <div class="tag ${discoverState.category === '' ? 'active' : ''}" data-cat="">\u5168\u90E8</div>
      ${CATEGORIES.map(c => `<div class="tag ${discoverState.category === c ? 'active' : ''}" data-cat="${c}">${c}</div>`).join('')}
      <div class="tag" data-cat="__recommend" style="border-color:var(--accent-orange);color:var(--accent-orange)">\u2728 \u63A8\u8350\u6D41</div>
    </div>
    <div id="product-list"></div>
    <div id="load-status"></div>
  `;

  // Events
  document.getElementById('btn-search').addEventListener('click', doSearch);
  // 中文输入法兼容：composing期间不响应Enter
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

  const listEl = document.getElementById('product-list');
  const statusEl = document.getElementById('load-status');
  if (statusEl) statusEl.innerHTML = '';

  // Show progress panel
  if (listEl) renderProgressPanel(listEl);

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
      data = await apiRequest(`/products/search?${params}`);
    }
    clearInterval(pollTimer);

    // 检查是否返回了错误（验证码等）
    if (data.error) {
      if (data.needBrowser) {
        if (listEl) listEl.innerHTML = `
          <div class="verification-prompt">
            <div class="verification-icon">\u{1F310}</div>
            <div class="verification-title">浏览器未启动</div>
            <p class="verification-text">请先点击右上角"启动1688"按钮启动浏览器，完成登录后再搜索</p>
          </div>`;
      } else if (data.needVerification) {
        if (listEl) listEl.innerHTML = `
          <div class="verification-prompt">
            <div class="verification-icon">\u26A0\uFE0F</div>
            <div class="verification-title">需要验证</div>
            <p class="verification-text">请在1688浏览器窗口中完成登录/验证，然后点击重新搜索</p>
            <button class="btn btn-primary" onclick="doSearch()">重新搜索</button>
          </div>`;
      } else {
        if (listEl) listEl.innerHTML = `<div class="empty-state"><div class="empty-icon">\u26A0\uFE0F</div><p>${data.message || '搜索失败'}</p></div>`;
      }
      discoverState.loading = false;
      return;
    }

    discoverState.products = data.items || [];
    discoverState.stats = data.stats || {};
    discoverState.source = data.source || '';
    renderProducts();

    // 异步触发视觉AI评分（不阻塞搜索结果展示）
    if (discoverState.products.length > 0) {
      triggerVisionScoring(pollTimer);
    }
    return; // pollTimer由triggerVisionScoring管理
  } catch (err) {
    clearInterval(pollTimer);
    if (listEl) listEl.innerHTML = '<div class="empty-state"><div class="empty-icon">\u26A0\uFE0F</div><p>搜索失败，请稍后重试</p></div>';
  }
  discoverState.loading = false;
}

async function triggerVisionScoring(pollTimer) {
  const items = discoverState.products
    .filter(p => p.imageUrl && p.imageUrl.startsWith('http'))
    .map(p => ({ id: p.id, imageUrl: p.imageUrl, title: p.title, category: p.category }));

  if (items.length === 0) {
    clearInterval(pollTimer);
    discoverState.loading = false;
    return;
  }

  try {
    const data = await apiRequest('/vision-score-batch', {
      method: 'POST',
      body: JSON.stringify({ items }),
    });
    clearInterval(pollTimer);

    if (data.success && data.results) {
      data.results.forEach(r => {
        const product = discoverState.products.find(p => p.id === r.id);
        if (product && r.score) {
          product.visionScore = r.score.totalScore;
          product.visionDetail = r.score.scores;
          product.visionSummary = r.score.summary;
          product.visionRecommendation = r.score.recommendation;
          // 综合评分：视觉60% + 规则40%
          product.combinedScore = Math.round(r.score.totalScore * 0.6 + (product.filterScore || 0) * 0.4);
        }
      });
      renderProducts();
    }
  } catch (err) {
    clearInterval(pollTimer);
    console.error('视觉评分失败:', err);
  }
  discoverState.loading = false;
}

function renderProducts() {
  const listEl = document.getElementById('product-list');
  const statusEl = document.getElementById('load-status');
  if (!listEl) return;

  const products = discoverState.products;
  if (products.length === 0) {
    listEl.innerHTML = '<div class="empty-state"><div class="empty-icon">\u{1F50D}</div><p>没有找到匹配的商品，试试其他关键词</p></div>';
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
          <span>\u2B50 ${product.rating}</span>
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
        <div class="review-stat-value pending">${s.pending}</div>
        <div class="review-stat-label">\u5F85\u5BA1\u6838</div>
      </div>
      <div class="review-stat">
        <div class="review-stat-value approved">${s.approved}</div>
        <div class="review-stat-label">\u5DF2\u901A\u8FC7</div>
      </div>
      <div class="review-stat">
        <div class="review-stat-value skipped">${s.skipped}</div>
        <div class="review-stat-label">\u5DF2\u8DF3\u8FC7</div>
      </div>
      <div class="review-stat">
        <div class="review-stat-value rate">${s.passRate}%</div>
        <div class="review-stat-label">\u901A\u8FC7\u7387</div>
      </div>
    </div>
  `;

  // 审美学习统计条
  if (aestheticStats.total > 0) {
    html += `
      <div class="aesthetic-bar">
        <div class="aesthetic-badge">审美学习 <span>${aestheticStats.total}</span></div>
        <div class="aesthetic-detail">
          通过均分 <strong>${aestheticStats.avgApprovedScore}</strong>
          &nbsp;|&nbsp;跳过均分 <strong>${aestheticStats.avgSkippedScore}</strong>
        </div>
        ${aestheticProfile ? `<div class="aesthetic-detail">${aestheticProfile.summary || ''}</div>` : ''}
      </div>
    `;
  }

  if (reviewItems.length === 0) {
    html += `
      <div class="panel">
        <div class="empty-state">
          <div class="empty-icon">\u{1F4CB}</div>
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
        <span class="pricing-flag">${p.flag}</span>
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

async function renderListing(container) {
  container.innerHTML = '<div class="loading-overlay"><div class="spinner"></div>\u52A0\u8F7D\u4E0A\u54C1\u961F\u5217...</div>';
  try {
    const data = await apiRequest('/listing/list');
    listingItems = data.items || [];
    renderListingContent(container);
  } catch {
    container.innerHTML = '<div class="empty-state"><p>\u52A0\u8F7D\u5931\u8D25</p></div>';
  }
}

function renderListingContent(container) {
  if (listingItems.length === 0) {
    container.innerHTML = `
      <div class="panel">
        <div class="panel-header"><h3>\u4E0A\u54C1\u961F\u5217</h3></div>
        <div class="empty-state">
          <div class="empty-icon">\u{1F680}</div>
          <p>\u6682\u65E0\u5F85\u4E0A\u54C1\u5546\u54C1\uFF0C\u53BB\u5BA1\u6838\u9762\u677F\u901A\u8FC7\u5546\u54C1\u5427</p>
          <button class="btn btn-primary" style="margin-top:16px" onclick="switchTab('review')">\u53BB\u5BA1\u6838</button>
        </div>
      </div>`;
    return;
  }

  const approvedCount = listingItems.filter(i => i.status === 'approved').length;
  const listingCount = listingItems.filter(i => i.status === 'listing').length;
  const listedCount = listingItems.filter(i => i.status === 'listed').length;
  const total = listingItems.length;

  let html = '';

  // Header stats
  html += `
    <div class="listing-header">
      <span class="listing-count">\u5171 <strong>${total}</strong> \u4E2A\u5546\u54C1</span>
      <span class="listing-count">
        \u5F85\u4E0A\u54C1 <strong>${approvedCount}</strong>
        \u00A0\u00B7\u00A0\u4E0A\u54C1\u4E2D <strong>${listingCount}</strong>
        \u00A0\u00B7\u00A0\u5DF2\u4E0A\u67B6 <strong>${listedCount}</strong>
      </span>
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
      ${listingInProgress ? '\u4E0A\u54C1\u4E2D...' : '\u{1F680} \u4E00\u952E\u4E0A\u54C1 (' + approvedCount + ' \u4E2A\u5546\u54C1)'}
    </button>`;
  }

  // Cards
  html += `<div id="listing-list">${listingItems.map(renderListingCard).join('')}</div>`;

  container.innerHTML = html;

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
      <div class="listing-markets">
        ${markets.map(code => {
          const p = pricing[code];
          if (!p) return '';
          const profitClass = p.profitMargin >= 0 ? 'positive' : 'negative';
          return `
            <div class="market-chip selected" data-market="${code}">
              <span class="market-chip-flag">${p.flag}</span>
              <div class="market-chip-info">
                <span class="market-chip-price">${p.currency} ${p.sellingPrice.toFixed(2)}</span>
                <span class="market-chip-profit ${profitClass}">\u5229\u6DA6 ${p.profitMargin.toFixed(0)}%</span>
              </div>
              <span class="market-chip-check">\u2713</span>
            </div>
          `;
        }).join('')}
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
          <div class="stat-value">0</div>
          <div class="stat-label">\u5DF2\u91C7\u96C6</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">0</div>
          <div class="stat-label">\u5DF2\u4E0A\u67B6</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">0%</div>
          <div class="stat-label">\u901A\u8FC7\u7387</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">$0</div>
          <div class="stat-label">\u9884\u4F30\u5229\u6DA6</div>
        </div>
      </div>
    </div>`;
}
