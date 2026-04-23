/**
 * 步骤1：选择店铺
 * 采集箱列表页 → 选中商品 → 点"选择店铺" → 全选 → 确定 → 处理警告 → 等待类目加载
 */
const { sleep, progress, scrollToProduct, closeGuidePopup, dismissBrowserBars, safeClick } = require('./helpers');
const { assertDialogOpen, visualCheck } = require('../verifyHelpers');

const LOADING_KEYWORDS = ['加载中', '处理中', '匹配中', '分类中', '请稍候', '载入中', '获取中', 'Loading', 'loading'];

async function step1SelectShop(page, productIndex) {
  progress(1, '选择店铺...');
  console.log('[上品] 步骤1: 选择店铺');

  await page.waitForSelector('.vue-recycle-scroller__item-view', { timeout: 15000 });
  await sleep(2500);

  // 关闭浏览器恢复提示条和新手指南弹窗
  await dismissBrowserBars(page);
  await closeGuidePopup(page);

  // 滚动目标商品行到可见区域（虚拟滚动列表中靠后的行可能不在视口内）
  await scrollToProduct(page, productIndex);

  // ── 1.1 选中商品 checkbox ──
  const cbClicked = await page.evaluate((idx) => {
    const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
    if (idx >= views.length) return { error: 'index-out-of-range', total: views.length };
    const view = views[idx];
    const cb = view.querySelector('.jx-checkbox');
    if (!cb) return { error: 'no-checkbox' };
    if (!cb.classList.contains('is-checked')) { cb.click(); return { ok: true }; }
    return { ok: true, note: 'already-checked' };
  }, productIndex);
  if (cbClicked?.error) throw new Error('步骤1-商品选中失败: ' + cbClicked.error + (cbClicked.total != null ? ', 共' + cbClicked.total + '行' : ''));
  console.log('[上品] 1.1 商品checkbox:', JSON.stringify(cbClicked));
  await sleep(700);

  // 验证
  const cbVerified = await page.evaluate((idx) => {
    const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
    const cb = views[idx]?.querySelector('.jx-checkbox');
    return cb?.classList.contains('is-checked') || false;
  }, productIndex);
  if (!cbVerified) throw new Error('步骤1-商品checkbox点击后仍未选中');
  console.log('[上品] 1.1 验证: 商品已选中 ✓');

  // ── 1.2 点"选择店铺"按钮 ──
  await page.screenshot({ path: 'debug-listing-step1-1-before.png' }).catch(() => {});

  const shopBtnInfo = await page.evaluate(() => {
    const bar = document.querySelector('.sticky-operate-box, .collect-box-batch-operate-group-v2');
    if (!bar) return { error: 'no-toolbar' };
    for (const b of bar.querySelectorAll('button')) {
      const t = (b.textContent || '').trim();
      if (t !== '选择店铺') continue;
      const r = b.getBoundingClientRect();
      if (r.y < 0 || r.width < 10) continue;
      return {
        x: Math.round(r.x + r.width / 2),
        y: Math.round(r.y + r.height / 2),
        disabled: b.disabled || b.getAttribute('aria-disabled') === 'true'
      };
    }
    return { error: 'no-shop-btn' };
  });
  if (shopBtnInfo.error) throw new Error('步骤1-"选择店铺"按钮未找到: ' + shopBtnInfo.error);
  if (shopBtnInfo.disabled) throw new Error('步骤1-"选择店铺"按钮被禁用');
  console.log('[上品] 1.2 选择店铺按钮定位:', JSON.stringify(shopBtnInfo));

  await safeClick(page, shopBtnInfo.x, shopBtnInfo.y, '选择店铺');
  await sleep(2500);
  await assertDialogOpen(page, '店铺', '步骤1-选择店铺弹窗');

  // ── 1.3 点"全选" checkbox ──
  await page.screenshot({ path: 'debug-listing-step1-2-dialog.png' }).catch(() => {});

  const selectAllPos = await page.evaluate(() => {
    let shopDialog = null;
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, .jx-overlay-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      const text = (d.textContent || '').trim();
      if (!text.includes('选择店铺')) continue;
      if (d.querySelector('.jx-tree')) continue;
      if (d.querySelector('.collect-box-editor')) continue;
      const rect = d.getBoundingClientRect();
      if (rect.width > 1300 || rect.height > 800) continue;
      shopDialog = d;
      break;
    }
    if (!shopDialog) return { error: 'no-shop-dialog' };

    // 约定6：精确文字等于"全选"，用ownText严格相等
    for (const el of shopDialog.querySelectorAll('label, span, div')) {
      const ownText = Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent.trim())
        .join('').trim();
      if (ownText !== '全选') continue;
      let cbHost = el.closest('label.jx-checkbox, label.el-checkbox, .jx-checkbox, .el-checkbox');
      if (!cbHost) cbHost = el.closest('label');
      if (!cbHost) continue;
      const r = cbHost.getBoundingClientRect();
      if (r.y < 0 || r.x < 0 || r.width < 10) continue;
      return {
        ok: true,
        pos: {
          x: Math.round(r.x + 10),
          y: Math.round(r.y + r.height / 2),
          checked: cbHost.classList.contains('is-checked')
        }
      };
    }
    return { error: 'no-select-all' };
  });

  console.log('[上品] 1.3 全选checkbox定位:', JSON.stringify(selectAllPos));
  if (selectAllPos.error) {
    await page.screenshot({ path: 'debug-listing-step1-3-no-selectall.png' }).catch(() => {});
    throw new Error('步骤1.3-全选checkbox未找到: ' + selectAllPos.error);
  }

  if (!selectAllPos.pos.checked) {
    await page.mouse.click(selectAllPos.pos.x, selectAllPos.pos.y);
    await sleep(1000);
    console.log('[上品] 1.3 已点击全选');
  } else {
    console.log('[上品] 1.3 全选已是选中状态，跳过');
  }

  await page.screenshot({ path: 'debug-listing-step1-3-after-select.png' }).catch(() => {});

  // 验证选中数 > 0
  const afterSelect = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, .jx-overlay-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      const text = (d.textContent || '').trim();
      if (!text.includes('选择店铺')) continue;
      if (d.querySelector('.jx-tree')) continue;
      if (d.querySelector('.collect-box-editor')) continue;
      const match = text.match(/全部\s*\((\d+)\s*\/\s*(\d+)\)/) || text.match(/已选\s*\((\d+)\)/);
      return { tabCounter: match ? match[0] : null, selectedNum: match ? parseInt(match[1]) : 0 };
    }
    return null;
  });
  console.log('[上品] 1.3 验证:', JSON.stringify(afterSelect));
  if (afterSelect && afterSelect.selectedNum === 0) {
    throw new Error('步骤1.3-点击全选后已选数仍为0: ' + afterSelect.tabCounter);
  }

  // ── 1.4 点"确定" ──
  const confirmBtnInfo = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (!(d.textContent || '').includes('店铺')) continue;
      if (d.querySelector('.jx-tree')) continue;
      const footer = d.querySelector('.el-dialog__footer, .jx-dialog__footer');
      const source = footer || d;
      for (const b of source.querySelectorAll('button')) {
        const t = (b.textContent || '').trim();
        if (t !== '确定') continue;
        const r = b.getBoundingClientRect();
        if (r.y < 0 || b.disabled) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
    }
    return { error: 'no-confirm-btn' };
  });
  if (confirmBtnInfo.error) throw new Error('步骤1-弹窗"确定"按钮未找到');
  console.log('[上品] 1.4 确定按钮:', JSON.stringify(confirmBtnInfo));
  await page.mouse.click(confirmBtnInfo.x, confirmBtnInfo.y);
  await sleep(3000);

  // ── 1.4.1 处理"提示"弹窗（选完店铺后必然出现，点"关闭"） ──
  const tipClosePos = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-message-box, .el-dialog, .jx-dialog, [role="dialog"]')) {
      if (getComputedStyle(d).display === 'none') continue;
      const text = (d.textContent || '').trim();
      if (!text.includes('提示')) continue;
      for (const b of d.querySelectorAll('button')) {
        const t = (b.textContent || '').trim();
        if (t === '关闭' || t === '确定' || t === '知道了') {
          const r = b.getBoundingClientRect();
          if (r.y < 0 || r.width < 5) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), btn: t };
        }
      }
    }
    return null;
  });
  if (tipClosePos) {
    await page.mouse.click(tipClosePos.x, tipClosePos.y);
    console.log('[上品] 1.4.1 关闭"提示"弹窗, 点击:', tipClosePos.btn);
    await sleep(2000);
  }

  // ── 1.4.2 处理进度结果弹窗（"总计: X 成功: X 失败: X"，有"关闭"按钮） ──
  const progressDialogClose = await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, .el-message-box, [role="dialog"]')) {
      if (getComputedStyle(d).display === 'none') continue;
      const text = (d.textContent || '').trim();
      if (!(text.includes('总计') || text.includes('成功') || text.includes('失败'))) continue;
      for (const b of d.querySelectorAll('button')) {
        const bt = (b.textContent || '').trim();
        if (bt === '关闭' || bt === '确定' || bt === '知道了') {
          const r = b.getBoundingClientRect();
          if (r.y < 0 || r.width < 5) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), btn: bt };
        }
      }
    }
    return null;
  });
  if (progressDialogClose) {
    await page.mouse.click(progressDialogClose.x, progressDialogClose.y);
    console.log('[上品] 1.4.2 关闭进度结果弹窗, 点击:', progressDialogClose.btn);
    await sleep(1500);
  }

  // ── 1.5 等待预发布类目加载完成（稳定性检查，约定12） ──
  // 就绪条件（全部满足 + 连续2次稳定）：
  //   A. 文字不含加载关键词
  //   B. 与上次轮询文字一致
  //   C. "编辑"按钮可见且未禁用
  //   D. 无 loading 图标
  //   E. 行文字包含 ">"/"＞" —— 类目路径格式"大类>小类"（如"平价饰品>戒指"）。
  //      类目慢加载时 A-D 可能提前通过但类目仍未出，上品必失败，硬性要求已出现
  console.log('[上品] 1.6 等待产品就绪（预发布类目加载完成）...');
  let prevText = '';
  let stableCount = 0;
  let isReady = false;
  const maxWait = 120000;
  const startWait = Date.now();
  let lastState = null;

  while (Date.now() - startWait < maxWait) {
    const state = await page.evaluate((idx) => {
      const views = document.querySelectorAll('.vue-recycle-scroller__item-view');
      if (idx >= views.length) return { error: 'out-of-range' };
      const row = views[idx];
      const text = (row.textContent || '').trim();
      let editBtnReady = false;
      for (const b of row.querySelectorAll('button, a')) {
        if ((b.textContent || '').trim() !== '编辑') continue;
        const disabled = b.disabled || b.getAttribute('aria-disabled') === 'true' || (b.className || '').toString().includes('is-disabled');
        if (!disabled && b.offsetParent !== null) { editBtnReady = true; break; }
      }
      const hasLoadingIcon = !!row.querySelector('.el-loading-mask, .jx-loading, [class*="loading"]:not([class*="loaded"]), .is-loading');
      return { text: text.slice(0, 200), editBtnReady, hasLoadingIcon };
    }, productIndex);

    if (state?.error) throw new Error('步骤1.6-商品行消失: ' + state.error);
    lastState = state;

    const hasLoadingText = LOADING_KEYWORDS.some(kw => state.text.includes(kw));
    const isStable = state.text === prevText;
    const btnOk = state.editBtnReady;
    const noLoadingIcon = !state.hasLoadingIcon;
    const hasCategory = state.text.includes('>') || state.text.includes('＞');

    if (!hasLoadingText && isStable && btnOk && noLoadingIcon && hasCategory) {
      stableCount++;
      if (stableCount >= 2) {
        isReady = true;
        console.log('[上品] 1.6 产品已就绪:', state.text.slice(0, 100));
        break;
      }
    } else {
      stableCount = 0;
    }

    prevText = state.text;
    const elapsed = Math.floor((Date.now() - startWait) / 1000);
    console.log(`[上品] 1.6 [${elapsed}s] 等待... loadingText=${hasLoadingText} stable=${isStable} btnOk=${btnOk} noIcon=${noLoadingIcon} hasCategory=${hasCategory}`);
    await sleep(2000);
  }

  if (!isReady) {
    await page.screenshot({ path: 'debug-listing-step1-6-timeout.png' }).catch(() => {});
    console.error('[上品] 1.6 超时120s, 最后状态:', JSON.stringify(lastState));
    throw new Error('步骤1.6-类目加载超时（120s）: 商品行未出现类目路径，上品必失败');
  }

  await sleep(1500);
  await page.screenshot({ path: 'debug-listing-step1-final.png' }).catch(() => {});

  const vs1 = await visualCheck(page, 'debug-listing-step1-final.png',
    '页面上是否有红色错误弹窗提示？只关心错误弹窗，不要关心下拉框。严格JSON返回 {"ok":true/false,"issues":[]}');
  if (vs1.ok === false && vs1.issues?.length > 0) {
    console.log('[上品] 1.6 视觉检查发现问题:', JSON.stringify(vs1.issues).slice(0, 200));
  }

  console.log('[上品] 步骤1 ✓ 完成');
}

module.exports = step1SelectShop;
