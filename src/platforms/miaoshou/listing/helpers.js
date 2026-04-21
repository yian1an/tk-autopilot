/**
 * 上品流程 — 通用工具函数
 * 所有步骤文件共享的辅助逻辑
 */
const axios = require('axios');
const config = require(require('path').join(__dirname, '../../../../config/default.json'));
const progressManager = require('../../../shared/progressManager');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── 进度更新 ──────────────────────────────────────────────
function progress(step, msg) {
  progressManager.setProgress('listing', step, 'running', msg);
}

// ── 品类重量尺寸对照表 ──────────────────────────────────────
const CATEGORY_SPECS = {
  '手镯': { weight: 80, length: 12, width: 15, height: 2 },
  '手链': { weight: 80, length: 12, width: 15, height: 2 },
  '耳环': { weight: 80, length: 12, width: 15, height: 2 },
  '项链': { weight: 80, length: 12, width: 15, height: 2 },
  '戒指': { weight: 80, length: 12, width: 15, height: 2 },
  '发饰': { weight: 120, length: 12, width: 15, height: 2 },
  '假发': { weight: 200, length: 15, width: 15, height: 5 },
  '帽子': { weight: 200, length: 25, width: 30, height: 15 },
  '手表': { weight: 200, length: 12, width: 12, height: 10 },
  '围巾': { weight: 200, length: 25, width: 30, height: 3 },
  '钥匙扣': { weight: 80, length: 12, width: 15, height: 2 },
  '发箍': { weight: 150, length: 25, width: 25, height: 5 },
  'default': { weight: 80, length: 12, width: 15, height: 2 }
};

function getSpecsByTitle(title) {
  for (const [keyword, specs] of Object.entries(CATEGORY_SPECS)) {
    if (keyword !== 'default' && title.includes(keyword)) return specs;
  }
  return CATEGORY_SPECS['default'];
}

// ── Qwen AI 标题清理 ──────────────────────────────────────
async function cleanShopNameFromText(text) {
  try {
    const response = await axios.post(config.qwen.apiUrl, {
      model: 'qwen3-vl-flash',
      messages: [{
        role: 'system',
        content: '你是一个电商标题清理助手。用户给你一段商品标题，你需要判断其中有没有跟商品本身无关的词（比如店铺名、品牌商标名等）。判断标准是：这个词是否在描述商品的特征（材质、用途、人群、风格等）？如果不是，就是需要删除的店铺名。只返回清理后的标题，不要解释。如果没有需要删除的内容，原样返回。'
      }, {
        role: 'user',
        content: text
      }],
      max_tokens: 500
    }, {
      headers: { 'Authorization': 'Bearer ' + config.qwen.apiKey, 'Content-Type': 'application/json' },
      timeout: 15000,
      proxy: false
    });
    const cleaned = response.data.choices[0].message.content.trim();
    if (cleaned && cleaned.length > 0) {
      console.log('[上品] 标题清理:', text.slice(0, 30), '→', cleaned.slice(0, 30));
      return cleaned;
    }
    return text;
  } catch (e) {
    console.error('[上品] 标题清理失败:', e.message);
    return text;
  }
}

// ── Tab 切换（evaluate 里 click 是安全的，见约定1例外） ──────
async function clickTab(page, tabName) {
  await page.evaluate((name) => {
    for (const t of document.querySelectorAll('.scroll-menu-nav__item')) {
      if ((t.textContent || '').trim().includes(name)) { t.click(); return; }
    }
  }, tabName);
  await sleep(1500);
}

// ── 关闭次要弹窗（绝不关主编辑面板和国家编辑弹窗，见约定4） ──
async function closeAllDialogs(page) {
  await page.evaluate(() => {
    const isMainEditor = (el) => {
      const cls = el.className?.toString() || '';
      if (cls.includes('collect-box-editor-dialog') || cls.includes('base-item-edit-dialog')) return true;
      if (el.querySelector('.scroll-menu-nav') && el.querySelector('.collect-box-editor')) return true;
      const r = el.getBoundingClientRect();
      if (r.width >= 1200 && r.height >= 700) return true;
      return false;
    };
    for (const d of document.querySelectorAll('[role="dialog"], .el-dialog, .jx-overlay-dialog, .el-message-box, .jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (isMainEditor(d)) continue;
      if (d.classList.contains('jx-dialog') && d.querySelector('.jx-tree')) continue;
      for (const b of d.querySelectorAll('button')) {
        const t = (b.textContent || '').trim();
        if (t === '取消' || t === '知道了' || t === '关闭' || t === '确定') { b.click(); break; }
      }
    }
  });
  await sleep(500);
}

// ── 精确关闭"保存成功/操作成功"类弹窗（不碰其他弹窗，避免触发 dirty 状态）──
async function dismissSuccessDialogs(page) {
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('.el-message-box, [role="dialog"]')) {
      if (getComputedStyle(d).display === 'none') continue;
      const text = (d.textContent || '').trim();
      if (!text.includes('成功') && !text.includes('知道了')) continue;
      for (const b of d.querySelectorAll('button')) {
        const bt = (b.textContent || '').trim();
        if (bt === '确定' || bt === '知道了' || bt === '关闭') { b.click(); break; }
      }
    }
  });
  await sleep(500);
}

// ── 页面错误检测 ──────────────────────────────────────────
async function checkForError(page, context) {
  const errorText = await page.evaluate(() => {
    for (const m of document.querySelectorAll('.el-message--error, .jx-message--error')) {
      if (m.offsetParent !== null) return (m.textContent || '').trim().slice(0, 100);
    }
    for (const d of document.querySelectorAll('.el-message-box')) {
      if (getComputedStyle(d).display === 'none') continue;
      const text = (d.textContent || '').trim();
      if (text.includes('有误') || text.includes('失败') || text.includes('错误')) return text.slice(0, 100);
    }
    return null;
  });
  if (errorText) {
    console.error('[上品] 检测到错误 [' + context + ']:', errorText);
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-message-box')) {
        if (getComputedStyle(d).display === 'none') continue;
        for (const b of d.querySelectorAll('button')) { b.click(); break; }
      }
    });
    await sleep(500);
    throw new Error(context + ': ' + errorText);
  }
}

async function softCheckError(page, context) {
  try {
    await checkForError(page, context);
    return null;
  } catch (e) {
    console.error('[上品] 软错误 [' + context + ']:', e.message);
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-message-box')) {
        if (getComputedStyle(d).display === 'none') continue;
        for (const b of d.querySelectorAll('button')) { b.click(); break; }
      }
    }).catch(() => {});
    await sleep(500);
    return e.message;
  }
}

async function checkForSuccess(page) {
  return page.evaluate(() => {
    for (const m of document.querySelectorAll('.el-message--success, .jx-message--success')) {
      if (m.offsetParent !== null) return (m.textContent || '').trim().slice(0, 100);
    }
    for (const m of document.querySelectorAll('.el-message, .jx-message')) {
      if (m.offsetParent === null) continue;
      const t = (m.textContent || '').trim();
      if (t.includes('成功')) return t.slice(0, 100);
    }
    return null;
  });
}

// ── "未保存修改"警告处理 ──────────────────────────────────
async function handleUnsavedWarning(page, maxAttempts = 3) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const warning = await page.evaluate(() => {
      for (const d of document.querySelectorAll('.el-message-box, .el-dialog, .jx-dialog, [role="dialog"]')) {
        if (getComputedStyle(d).display === 'none') continue;
        const text = (d.textContent || '').trim();
        if (!text.includes('未保存') && !text.includes('还没保存') && !text.includes('保存修改') &&
            !text.includes('确认离开') && !text.includes('放弃修改')) continue;
        const btns = Array.from(d.querySelectorAll('button')).filter(b => b.offsetParent !== null);
        const priority = ['确认离开', '离开', '放弃修改', '放弃', '确定', 'OK'];
        for (const p of priority) {
          for (const b of btns) {
            if ((b.textContent || '').trim() === p) {
              const r = b.getBoundingClientRect();
              return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), btnText: p };
            }
          }
        }
        if (btns.length >= 2) {
          const b = btns[btns.length - 1];
          const r = b.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), btnText: (b.textContent || '').trim() };
        }
      }
      return null;
    });
    if (!warning) break;
    console.log('[上品] 检测到"未保存修改"警告, 点击:', warning.btnText);
    await page.mouse.click(warning.x, warning.y);
    await sleep(2000);
  }
}

// ── 键盘清空再输入（约定1：真实鼠标+键盘） ─────────────────
async function clearAndType(page, x, y, value) {
  await page.mouse.click(x, y);
  await sleep(300);
  await page.keyboard.press('Control+A').catch(() => {});
  await page.keyboard.press('Meta+A').catch(() => {});
  await page.keyboard.press('Delete').catch(() => {});
  await sleep(200);
  await page.keyboard.type(String(value), { delay: 50 });
  await sleep(300);
  await page.keyboard.press('Tab').catch(() => {});
  await sleep(300);
}

// ── 国家编辑弹窗内找"批量"按钮 ──────────────────────────
async function findBatchBtnInCountryDialog(page, columnKeyword, excludeKeyword) {
  return page.evaluate((args) => {
    const { col, excl } = args;
    for (const d of document.querySelectorAll('.jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (!d.querySelector('.jx-tree')) continue;
      const body = d.querySelector('.jx-dialog__body');
      if (!body) continue;
      for (const h of body.querySelectorAll('.pro-virtual-table__header-cell')) {
        const hText = (h.textContent || '').trim();
        if (!hText.includes(col)) continue;
        if (excl && hText.includes(excl) && !hText.startsWith(col)) continue;
        if (excl === '仓库') {
          if (hText.includes('仓库')) continue;
        }
        for (const btn of h.querySelectorAll('button')) {
          if ((btn.textContent || '').trim() !== '批量') continue;
          const r = btn.getBoundingClientRect();
          if (r.y < 0 || r.x < 0) continue;
          return {
            x: Math.round(r.x + r.width / 2),
            y: Math.round(r.y + r.height / 2),
            headerText: hText.slice(0, 30)
          };
        }
      }
      return { error: 'column-not-found', column: col };
    }
    return { error: 'country-dialog-not-found' };
  }, { col: columnKeyword, excl: excludeKeyword });
}

// ── 关闭国家编辑弹窗 ────────────────────────────────────
async function closeCountryDialogCancel(page) {
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('.jx-dialog')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (!d.querySelector('.jx-tree')) continue;
      const footer = d.querySelector('.jx-dialog__footer');
      if (!footer) continue;
      for (const b of footer.querySelectorAll('button')) {
        if ((b.textContent || '').trim() === '取消') { b.click(); return; }
      }
    }
  });
  await sleep(2000);
}

// ── 滚动虚拟列表，让目标行渲染到DOM中 ─────────────────────
// vue-recycle-scroller 使用 page-mode（自己不滚动），真正的滚动容器是 #appScrollContainer
// 必须滚动 #appScrollContainer 的 scrollTop，触发虚拟滚动重新渲染
async function scrollToProduct(page, productIndex) {
  const scrollResult = await page.evaluate((idx) => {
    const container = document.querySelector('#appScrollContainer');
    if (!container) return { error: 'no-appScrollContainer' };
    const items = document.querySelectorAll('.vue-recycle-scroller__item-view');
    if (items.length === 0) return { error: 'no-items' };
    // 估算每行高度
    const rowHeight = items[0].getBoundingClientRect().height || 80;
    const viewportHeight = container.clientHeight;
    // 滚动到目标行在视口 1/3 处（偏上），避免被右下角浮动按钮遮挡
    const targetTop = Math.max(0, idx * rowHeight - viewportHeight / 3);
    container.scrollTop = targetTop;

    // 隐藏右下角浮动按钮（新手指南入口等），防止遮挡编辑按钮点击
    for (const el of document.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      if (style.position !== 'fixed') continue;
      const rect = el.getBoundingClientRect();
      if (rect.x > window.innerWidth * 0.7 && rect.y > window.innerHeight * 0.6) {
        el.style.display = 'none';
      }
    }

    return { ok: true, scrollTop: container.scrollTop, rowHeight, targetTop };
  }, productIndex);
  console.log('[上品] scrollToProduct:', JSON.stringify(scrollResult));
  // 等待虚拟滚动重新渲染
  await sleep(1000);
}

// ── 滚动编辑面板到多国家售卖区域底部，确保所有国家行可见 ──
// 多次滚动到底部以触发懒加载，直到国家行数量稳定
async function scrollToMultiCountryBottom(page) {
  // 1. 先滚动到"多国家售卖"标签位置
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('.scroll-menu-pane__label, h3, h4, label, span, div')) {
      if ((el.textContent || '').trim() === '多国家售卖' && el.children.length < 3) {
        el.scrollIntoView({ block: 'start', behavior: 'instant' });
        break;
      }
    }
  });
  await sleep(800);

  // 2. 反复滚动到底部，直到国家行数量不再增加
  let prevCount = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.evaluate(() => {
      const scrollContainers = [
        document.querySelector('.collect-box-editor .jx-scrollbar__wrap'),
        document.querySelector('.collect-box-editor-right .jx-scrollbar__wrap'),
        document.querySelector('.collect-box-editor-right'),
        document.querySelector('.collect-box-editor .el-scrollbar__wrap'),
      ];
      for (const c of scrollContainers) {
        if (c && c.scrollHeight > c.clientHeight) {
          c.scrollTop = c.scrollHeight;
          return;
        }
      }
      window.scrollTo(0, document.body.scrollHeight);
    });
    await sleep(1000);

    const curCount = await page.evaluate(() => {
      for (const t of document.querySelectorAll('.jx-table')) {
        if (!(t.textContent || '').includes('店铺名称')) continue;
        return t.querySelectorAll('.jx-table__row').length;
      }
      return 0;
    });
    console.log(`[上品] scrollToMultiCountryBottom: 第${attempt + 1}次滚动, 国家行数=${curCount}`);
    if (curCount > 0 && curCount === prevCount) break; // 数量稳定，所有行已渲染
    prevCount = curCount;
  }
}

// ── 关闭浏览器恢复提示条（异常关闭后出现的"要恢复页面吗"） ──
// 浏览器原生 UI 不在 DOM 中，用 Escape 键尝试关闭
async function dismissBrowserBars(page) {
  await page.keyboard.press('Escape').catch(() => {});
  await sleep(300);
  // 再按一次以防第一次没生效
  await page.keyboard.press('Escape').catch(() => {});
  await sleep(300);
}

// ── 关闭"新手指南"弹窗（浏览器异常关闭后可能出现） ────────
// DOM: .jx-overlay > .jx-overlay-dialog[aria-label="新手指南"] > .jx-dialog.novice-guide-dialog
// 点击关闭按钮不可靠（坐标可能被遮挡），直接从 DOM 中移除整个遮罩层
async function closeGuidePopup(page) {
  const removed = await page.evaluate(() => {
    const dialog = document.querySelector('.novice-guide-dialog');
    if (!dialog) return false;
    // 移除最外层 .jx-overlay（包含遮罩和弹窗）
    const overlay = dialog.closest('.jx-overlay') || dialog.closest('.jx-overlay-dialog');
    if (overlay) { overlay.remove(); return true; }
    // 兜底：直接移除弹窗本身
    dialog.remove();
    return true;
  });
  if (removed) {
    console.log('[上品] 新手指南弹窗已从DOM移除');
    await sleep(500);
  }
}

// ── 点击前遮挡检测 + 安全点击 ─────────────────────────────
// 用 elementFromPoint 检查坐标上最顶层元素是否包含预期文字
// 如果被遮挡：隐藏遮挡元素 → 重新点击
async function safeClick(page, x, y, expectedText) {
  const check = await page.evaluate((args) => {
    const { x, y, expected } = args;
    const el = document.elementFromPoint(x, y);
    if (!el) return { clear: false, error: 'no-element-at-point' };
    const topText = (el.textContent || '').trim().slice(0, 60);
    if (expected && topText.includes(expected)) {
      return { clear: true };
    }
    // 向上找5层看看有没有包含预期文字的祖先（按钮内部可能有 span/icon）
    let ancestor = el;
    for (let i = 0; i < 5 && ancestor; i++) {
      if (expected && (ancestor.textContent || '').trim().includes(expected)) {
        return { clear: true };
      }
      ancestor = ancestor.parentElement;
    }
    // 被遮挡了 — 收集遮挡元素信息
    const rect = el.getBoundingClientRect();
    return {
      clear: false,
      blocker: {
        tag: el.tagName,
        cls: (el.className || '').toString().slice(0, 80),
        text: topText,
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
        position: getComputedStyle(el).position
      }
    };
  }, { x, y, expected: expectedText });

  if (check.clear) {
    await page.mouse.click(x, y);
    return true;
  }

  // 被遮挡 — 尝试隐藏遮挡元素后重新点击
  console.log('[上品] safeClick: 坐标(' + x + ',' + y + ') 被遮挡:', JSON.stringify(check.blocker));
  await page.evaluate((args) => {
    const el = document.elementFromPoint(args.x, args.y);
    if (!el) return;
    // 向上找到 fixed/absolute 定位的遮挡容器，隐藏它
    let target = el;
    for (let i = 0; i < 10 && target; i++) {
      const pos = getComputedStyle(target).position;
      if (pos === 'fixed' || pos === 'absolute') {
        target.style.display = 'none';
        return;
      }
      target = target.parentElement;
    }
    // 兜底：直接隐藏最顶层元素
    el.style.display = 'none';
  }, { x, y });
  await sleep(300);

  // 隐藏后重新点击
  await page.mouse.click(x, y);
  console.log('[上品] safeClick: 已隐藏遮挡元素并重新点击(' + x + ',' + y + ')');
  return false; // 返回 false 表示发生过遮挡
}

module.exports = {
  sleep,
  progress,
  CATEGORY_SPECS,
  getSpecsByTitle,
  cleanShopNameFromText,
  clickTab,
  closeAllDialogs,
  dismissSuccessDialogs,
  checkForError,
  softCheckError,
  checkForSuccess,
  handleUnsavedWarning,
  clearAndType,
  findBatchBtnInCountryDialog,
  closeCountryDialogCancel,
  scrollToProduct,
  scrollToMultiCountryBottom,
  dismissBrowserBars,
  closeGuidePopup,
  safeClick
};
