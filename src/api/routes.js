/**
 * API 路由定义
 *
 * 端点：
 * - GET  /api/health                 - 健康检查
 * - GET  /api/products/search        - 搜索1688商品（带AI评分）
 * - GET  /api/products/:id           - 商品详情
 * - POST /api/products/image-search  - 图片搜索
 * - POST /api/review/add             - 加入审核队列
 * - GET  /api/review/list            - 审核队列列表（含定价）
 * - POST /api/review/dismiss         - 标记不感兴趣
 * - POST /api/products/:id/approve   - 通过商品
 * - POST /api/products/:id/skip      - 跳过商品
 * - GET  /api/stats/review           - 审核统计数据
 * - GET  /api/rules                  - 获取过滤规则
 * - POST /api/rules                  - 保存过滤规则
 */

const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const alibaba = require('./alibaba');
const rpa1688 = require('../platforms/alibaba1688/search');
const browserManager = require('../platforms/alibaba1688/browserManager');
const miaoshouBrowser = require('../platforms/miaoshou/browserManager');
const miaoshouHot = require('../platforms/miaoshou/hotProducts');
const miaoshouSimilar = require('../platforms/miaoshou/findSimilar');
const miaoshouListing = require('../platforms/miaoshou/listing/index');
const progressManager = require('../shared/progressManager');
const { normalize1688Product, normalizeMiaoshouProduct } = require('../shared/productSchema');
const { filterProducts, calculateCombinedScore } = require('../ai/filter');
const vision = require('../ai/vision');
const aestheticLearning = require('../ai/aestheticLearning');
const { calculatePricing } = require('../ai/pricing');
const { getDb, saveToFile } = require('../db/database');
const logger = require('../utils/logger');

// 健康检查
router.get('/health', async (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 搜索进度
router.get('/search/progress', (req, res) => {
  const platform = req.query.platform || null;
  res.json(progressManager.getProgress(platform));
});

// 浏览器状态
router.get('/browser/status', (req, res) => {
  res.json(browserManager.getStatus());
});

// 启动1688浏览器（防重复，先关闭妙手）
router.post('/browser/launch', async (req, res) => {
  try {
    const status = browserManager.getStatus();
    if (status.connected) {
      return res.json({ success: true, message: '浏览器已在运行' });
    }
    // 先关闭妙手浏览器，避免两个浏览器同时运行
    await miaoshouBrowser.closeBrowser();
    await browserManager.launch();
    res.json({ success: true });
  } catch (err) {
    logger.error('启动浏览器失败', err);
    res.status(500).json({ error: '启动浏览器失败: ' + err.message });
  }
});

// ===== 妙手平台 API =====

// 启动妙手浏览器（先关闭1688）
router.post('/miaoshou/launch', async (req, res) => {
  try {
    const status = miaoshouBrowser.getStatus();
    if (status.connected) {
      return res.json({ success: true, message: '妙手浏览器已在运行' });
    }
    await browserManager.close();
    await miaoshouBrowser.launch();
    res.json({ success: true });
  } catch (err) {
    logger.error('启动妙手浏览器失败', err);
    res.status(500).json({ error: '启动妙手浏览器失败: ' + err.message });
  }
});

// 妙手浏览器状态
router.get('/miaoshou/status', (req, res) => {
  res.json(miaoshouBrowser.getStatus());
});

// 临时：关闭新手指南弹窗
router.post('/recon/close-guide', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ error: '妙手浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ error: '未找到妙手页面' });

    // 1. 截图当前状态
    await page.screenshot({ path: 'debug-guide-now.png' });

    // 2. 定位关闭按钮
    const info = await page.evaluate(() => {
      const dialog = document.querySelector('.novice-guide-dialog');
      if (!dialog) return { error: 'no novice-guide-dialog', allClasses: Array.from(document.querySelectorAll('[class*="novice"], [class*="guide"], [class*="Guide"]')).map(e => e.className.toString().slice(0,60)) };
      const closeBtn = dialog.querySelector('.jx-dialog__headerbtn');
      if (!closeBtn) return { error: 'no close btn in dialog' };
      const rect = closeBtn.getBoundingClientRect();
      return { found: true, x: Math.round(rect.x + rect.width/2), y: Math.round(rect.y + rect.height/2), width: rect.width, height: rect.height };
    });

    let clicked = false;
    if (info.found) {
      // 3. 点击关闭
      await page.mouse.click(info.x, info.y);
      clicked = true;
      // 4. 等2秒
      await new Promise(r => setTimeout(r, 2000));
    }

    await page.screenshot({ path: 'debug-guide-after.png' });

    // 5. 检查弹窗是否消失
    const stillThere = await page.evaluate(() => !!document.querySelector('.novice-guide-dialog'));

    res.json({ locate: info, clicked, stillVisible: stillThere });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 临时：诊断TinyMCE描述内容
router.get('/recon/tinymce-diag', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ error: '妙手浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ error: '未找到妙手页面' });

    // 方式1：从主页面 evaluate 查找 iframe
    const fromPage = await page.evaluate(() => {
      const iframes = document.querySelectorAll('iframe');
      for (const iframe of iframes) {
        if (iframe.id.includes('tinymce') || iframe.className.includes('tox') || iframe.parentElement?.className.includes('tox')) {
          try {
            const body = iframe.contentDocument?.body;
            if (body) {
              return {
                found: true, method: 'tinymce-match',
                innerHTML: body.innerHTML.slice(0, 500),
                textContent: body.textContent.trim().slice(0, 200),
                textLength: body.textContent.trim().length,
                childCount: body.children.length,
                iframeId: iframe.id, iframeClass: iframe.className.toString().slice(0, 60)
              };
            }
          } catch(e) { return { found: true, crossOrigin: true, iframeId: iframe.id }; }
        }
      }
      for (const iframe of iframes) {
        try {
          const body = iframe.contentDocument?.body;
          if (body && body.innerHTML.length > 10) {
            return {
              found: true, method: 'fallback',
              innerHTML: body.innerHTML.slice(0, 500),
              textContent: body.textContent.trim().slice(0, 200),
              textLength: body.textContent.trim().length,
              iframeId: iframe.id, iframeClass: iframe.className.toString().slice(0, 60),
              parentClass: iframe.parentElement?.className.toString().slice(0, 60)
            };
          }
        } catch(e) {}
      }
      return { found: false, totalIframes: iframes.length };
    });

    // 方式2：通过 page.frames() 查找
    const frameResults = [];
    for (const f of page.frames()) {
      try {
        const info = await f.evaluate(() => {
          const isEditor = document.body?.id?.includes('tinymce') || document.body?.contentEditable === 'true';
          return {
            isEditor,
            innerHTML: document.body?.innerHTML?.slice(0, 500) || '',
            textContent: (document.body?.textContent || '').trim().slice(0, 200),
            textLength: (document.body?.textContent || '').trim().length,
            bodyId: document.body?.id || '',
            contentEditable: document.body?.contentEditable
          };
        }).catch(() => null);
        if (info && (info.isEditor || info.textLength > 0)) frameResults.push(info);
      } catch {}
    }

    res.json({ fromPage, frames: frameResults });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 临时：诊断步骤10库存弹窗现场
router.get('/recon/stock-dialog-now', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ error: '妙手浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ error: '未找到妙手页面' });

    await page.screenshot({ path: 'debug-step10-stock-fail.png' });

    const dialogs = await page.evaluate(() => {
      const results = [];
      for (const d of document.querySelectorAll('.el-dialog, .jx-dialog')) {
        const style = getComputedStyle(d);
        if (style.display === 'none') continue;
        const rect = d.getBoundingClientRect();
        if (rect.height < 50) continue;
        const text = (d.textContent || '').slice(0, 100);
        const radios = Array.from(d.querySelectorAll('label.jx-radio, .jx-radio')).map(r => ({
          text: (r.textContent || '').trim().slice(0, 30),
          checked: r.classList.contains('is-checked'),
          x: Math.round(r.getBoundingClientRect().x),
          y: Math.round(r.getBoundingClientRect().y)
        }));
        const inputs = Array.from(d.querySelectorAll('input[type="text"], input[type="number"]')).map(i => ({
          value: i.value,
          disabled: i.disabled,
          x: Math.round(i.getBoundingClientRect().x),
          y: Math.round(i.getBoundingClientRect().y),
          width: Math.round(i.getBoundingClientRect().width),
          class: i.className.toString().slice(0, 40)
        }));
        results.push({
          class: d.className.toString().slice(0, 60),
          title: text.slice(0, 50),
          hasJxTree: !!d.querySelector('.jx-tree'),
          rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
          radios,
          inputs
        });
      }
      return results;
    });

    res.json({ dialogs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 临时：诊断步骤5 定价弹窗
router.get('/recon/step5-diag', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ error: '妙手浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ error: '未找到妙手页面' });

    // 1. 当前Tab
    const tabs = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return { error: 'no editor' };
      return Array.from(editor.querySelectorAll('.scroll-menu-nav__item')).map(t => ({
        text: t.textContent.trim().slice(0, 20),
        active: t.classList.contains('is-active')
      }));
    });

    // 2. 截图当前状态
    await page.screenshot({ path: 'debug-step5-diag.png' });

    // 3. 找并点击"本地展示价"批量按钮
    const batchBtn = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return null;
      for (const c of editor.querySelectorAll('.pro-virtual-table__header-cell')) {
        if (!(c.textContent || '').includes('本地展示价')) continue;
        for (const btn of c.querySelectorAll('button')) {
          if ((btn.textContent || '').trim() !== '批量') continue;
          const r = btn.getBoundingClientRect();
          if (r.y < 0 || r.x < 0) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
      }
      return null;
    });

    let popupInfo = null;
    if (batchBtn) {
      await page.mouse.click(batchBtn.x, batchBtn.y);
      await new Promise(r => setTimeout(r, 2500));
      await page.screenshot({ path: 'debug-step5-popup.png' });

      // 4. 诊断弹窗内容
      popupInfo = await page.evaluate(() => {
        const dialogs = document.querySelectorAll('.el-dialog, .jx-dialog');
        for (const d of dialogs) {
          if (getComputedStyle(d).display === 'none') continue;
          const text = d.textContent || '';
          if (!text.includes('本地展示价') && !text.includes('批量修改')) continue;
          const radios = d.querySelectorAll('input[type="radio"], label.jx-radio, .jx-radio-group label, .el-radio');
          const inputs = d.querySelectorAll('input[type="text"], input[type="number"]');
          return {
            dialogClass: d.className.toString().slice(0, 80),
            dialogText: text.slice(0, 200),
            radios: Array.from(radios).map(r => {
              const rect = r.getBoundingClientRect();
              return {
                tag: r.tagName,
                text: (r.textContent || '').trim().slice(0, 30),
                class: r.className.toString().slice(0, 60),
                checked: r.classList?.contains('is-checked') || r.checked || false,
                y: Math.round(rect.y), x: Math.round(rect.x), w: Math.round(rect.width), h: Math.round(rect.height)
              };
            }),
            inputs: Array.from(inputs).map(i => {
              const rect = i.getBoundingClientRect();
              return {
                value: i.value,
                placeholder: (i.placeholder || '').slice(0, 30),
                disabled: i.disabled,
                class: i.className.toString().slice(0, 60),
                y: Math.round(rect.y), x: Math.round(rect.x), w: Math.round(rect.width)
              };
            }),
            formItems: Array.from(d.querySelectorAll('.jx-form-item, .el-form-item')).map(fi => ({
              label: (fi.querySelector('.jx-form-item__label, .el-form-item__label, label')?.textContent || '').trim().slice(0, 30),
              html: fi.innerHTML.slice(0, 200)
            }))
          };
        }
        return { error: 'no matching dialog found' };
      });
    }

    res.json({ tabs, batchBtn, popupInfo });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 临时：诊断步骤3 Tab和标题
router.get('/recon/step3-diag', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ error: '妙手浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ error: '未找到妙手页面' });

    // 1. 当前Tab状态
    const tabs = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return { error: 'no editor panel' };
      const tabEls = editor.querySelectorAll('.scroll-menu-nav__item, [class*="tab"], [role="tab"]');
      return Array.from(tabEls).map(t => ({
        text: t.textContent.trim().slice(0, 20),
        active: t.classList.contains('is-active') || t.classList.contains('active') || t.getAttribute('aria-selected') === 'true',
        class: t.className.toString().slice(0, 60)
      }));
    });

    // 2. 编辑面板内的input
    const inputs = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor, .jx-dialog');
      if (!editor) return { error: 'no editor panel' };
      const inps = editor.querySelectorAll('input[type="text"], input:not([type])');
      return Array.from(inps).slice(0, 10).map(inp => ({
        value: inp.value.slice(0, 50),
        placeholder: (inp.placeholder || '').slice(0, 30),
        class: inp.className.toString().slice(0, 60),
        parentText: inp.closest('.jx-form-item')?.textContent.trim().slice(0, 30) || 'no form-item',
        id: inp.id,
        visible: inp.offsetParent !== null
      }));
    });

    // 3. 找所有含"标题"的form-item
    const titleItems = await page.evaluate(() => {
      const results = [];
      for (const fi of document.querySelectorAll('.jx-form-item')) {
        const label = fi.querySelector('.jx-form-item__label');
        if (!label) continue;
        const lt = (label.textContent || '').trim();
        if (lt.includes('标题') || lt.includes('产品')) {
          const input = fi.querySelector('input');
          results.push({
            label: lt.slice(0, 30),
            hasInput: !!input,
            inputValue: input ? input.value.slice(0, 50) : null,
            inputClass: input ? input.className.toString().slice(0, 60) : null,
            visible: fi.offsetParent !== null
          });
        }
      }
      return results;
    });

    await page.screenshot({ path: 'debug-step3-diag.png' });
    res.json({ tabs, inputs, titleItems });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 临时：诊断新手指南弹窗
router.get('/recon/guide-diag', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ error: '妙手浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('collect_box') || p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ error: '未找到妙手页面' });

    const results = await page.evaluate(() => {
      const all = document.querySelectorAll('div, section, aside');
      const results = [];
      for (const el of all) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 400 || rect.height < 300) continue;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const text = el.textContent.slice(0, 100);
        if (text.includes('新手指南') || text.includes('授权店铺') || text.includes('选择平台') || text.includes('Shopee') || text.includes('TikTok Shop')) {
          const closeBtns = [];
          for (const b of el.querySelectorAll('button, [class*="close"], [class*="Close"], .el-dialog__headerbtn, .jx-dialog__headerbtn')) {
            const br = b.getBoundingClientRect();
            if (br.width > 0) closeBtns.push({ tag: b.tagName, class: b.className.toString().slice(0, 60), text: b.textContent.trim().slice(0, 20), x: Math.round(br.x + br.width/2), y: Math.round(br.y + br.height/2) });
          }
          results.push({
            tag: el.tagName,
            class: el.className.toString().slice(0, 80),
            size: Math.round(rect.width) + 'x' + Math.round(rect.height),
            text: text,
            closeBtns
          });
        }
      }
      return results;
    });

    await page.screenshot({ path: 'debug-guide-popup.png' });
    res.json({ popups: results, screenshot: 'debug-guide-popup.png' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 临时：诊断虚拟滚动容器
router.get('/recon/scroll-diag', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ error: '妙手浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('collect_box') || p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ error: '未找到妙手页面' });

    // 1. 诊断所有候选容器
    const info = await page.evaluate(() => {
      const candidates = ['.vue-recycle-scroller','.pro-virtual-table','.pro-virtual-table__body','#appScrollContainer','.collect-box-content','[class*="scroll"]','[class*="virtual"]'];
      return candidates.map(sel => {
        const el = document.querySelector(sel);
        if (!el) return { sel, found: false };
        return { sel, found: true, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, scrollTop: el.scrollTop, overflow: getComputedStyle(el).overflow, overflowY: getComputedStyle(el).overflowY, cls: el.className.toString().slice(0, 80), tag: el.tagName };
      });
    });

    // 2. 尝试滚动 .vue-recycle-scroller
    const scroll1 = await page.evaluate(() => {
      const el = document.querySelector('.vue-recycle-scroller');
      if (!el) return { target: '.vue-recycle-scroller', error: 'not found' };
      const before = el.scrollTop;
      el.scrollTop = 800;
      return { target: '.vue-recycle-scroller', before, after: el.scrollTop, changed: el.scrollTop !== before };
    });

    await new Promise(r => setTimeout(r, 1000));

    // 3. 如果没变，试 #appScrollContainer
    let scroll2 = null;
    if (!scroll1.changed) {
      scroll2 = await page.evaluate(() => {
        const el = document.querySelector('#appScrollContainer');
        if (!el) return { target: '#appScrollContainer', error: 'not found' };
        const before = el.scrollTop;
        el.scrollTop = 800;
        return { target: '#appScrollContainer', before, after: el.scrollTop, changed: el.scrollTop !== before };
      });
      await new Promise(r => setTimeout(r, 1000));
    }

    // 4. 如果还没变，遍历所有能滚动的元素
    let scroll3 = null;
    if (!scroll1.changed && (!scroll2 || !scroll2.changed)) {
      scroll3 = await page.evaluate(() => {
        const results = [];
        for (const el of document.querySelectorAll('*')) {
          if (el.scrollHeight > el.clientHeight + 50 && el.clientHeight > 100) {
            const before = el.scrollTop;
            el.scrollTop = 800;
            if (el.scrollTop !== before) {
              results.push({ tag: el.tagName, cls: el.className.toString().slice(0, 80), id: el.id, before, after: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight });
              el.scrollTop = before; // 恢复
              if (results.length >= 5) break;
            }
          }
        }
        return results;
      });
    }

    await page.screenshot({ path: 'debug-scroll-test.png' });

    res.json({ containers: info, scroll1, scroll2, scrollableElements: scroll3 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 临时：侦察上品流程DOM结构
router.get('/recon/listing', async (req, res) => {
  const logs = [];
  const log = (...args) => { const line = args.join(' '); console.log(line); logs.push(line); };
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ error: '妙手浏览器未连接' });
    const allPages = ctx.pages().filter(p => !p.isClosed());
    let page = allPages.find(p => p.url().includes('91miaoshou')) || allPages[0];
    if (!page) page = await ctx.newPage();

    const SDIR = path.join(__dirname, '../../');
    const shot = async (pg, name, opts={}) => { await pg.screenshot({ path: path.join(SDIR, name), ...opts }); log('📸 ' + name); };

    // === 步骤0：悬停"产品"菜单，收集所有子链接 ===
    log('\n===== 步骤0：探索产品菜单 =====');
    await page.goto('https://erp.91miaoshou.com/welcome', { timeout: 20000, waitUntil: 'domcontentloaded' }).catch(()=>{});
    await page.waitForTimeout(2000);

    const goodsNav = await page.$('li#goods');
    if (goodsNav) {
      await goodsNav.hover();
      await page.waitForTimeout(2000);
      await shot(page, 'debug-listing-step0-products-menu.png');
      // 获取所有可见链接（包括弹出的下拉菜单）
      const allVisLinks = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('a[href]'))
          .filter(a => a.offsetParent !== null)
          .map(a => ({ text: (a.textContent||'').trim().slice(0,60), href: a.href||'' }))
          .filter(a => a.text);
      });
      log('"产品"悬停后所有可见链接:');
      allVisLinks.forEach((s,i) => log(`  [${i}] "${s.text}" → ${s.href}`));
    }

    // === 步骤1：导航到TK采集箱（TikTok上品流程入口） ===
    log('\n===== 步骤1：导航到TK采集箱 =====');
    await page.goto('https://erp.91miaoshou.com/tiktok/collect_box/items', {
      timeout: 30000, waitUntil: 'networkidle'
    }).catch(()=>{});
    await page.waitForTimeout(5000);
    // 等待虚拟表格渲染
    await page.waitForSelector('.pro-virtual-table, .vue-recycle-scroller', { timeout: 15000 }).catch(()=>{});
    await page.waitForTimeout(3000);

    log('当前URL:', page.url());
    await shot(page, 'debug-listing-step1-collection.png');

    // 打印页面文字内容找线索
    const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 3000));
    log('\n--- 页面文字(前3000字) ---');
    log(bodyText);

    // 打印所有可见按钮和链接
    log('\n--- 可见按钮 ---');
    const btns = await page.$$('button');
    for (const b of btns) {
      const vis = await b.isVisible().catch(()=>false);
      if (!vis) continue;
      const txt = await b.evaluate(el => (el.textContent||'').trim().slice(0,60));
      const cls = await b.evaluate(el => el.className?.toString().slice(0,80)||'');
      if (txt) log(`  "${txt}" class="${cls}"`);
    }

    log('\n--- 可见链接 ---');
    const aLinks = await page.$$('a[href]');
    for (const a of aLinks) {
      const vis = await a.isVisible().catch(()=>false);
      if (!vis) continue;
      const txt = await a.evaluate(el => (el.textContent||'').trim().slice(0,60));
      const href = await a.evaluate(el => el.href);
      if (txt) log(`  "${txt}" → ${href}`);
    }

    // 查找表格/列表
    const hasTable = await page.$('.jx-table, .el-table, table, [class*="table"], [class*="list"]');
    log('\n有表格/列表:', !!hasTable);

    // 查找编辑按钮
    let editBtn = null;
    const allVisBtns = await page.$$('button, a');
    for (const el of allVisBtns) {
      const vis = await el.isVisible().catch(()=>false);
      if (!vis) continue;
      const txt = await el.evaluate(e => (e.textContent||'').trim());
      if (txt === '编辑' || txt.includes('编辑商品')) { editBtn = el; break; }
    }
    log('找到编辑按钮:', !!editBtn);

    // 查找复选框
    const checkboxes = await page.$$('.jx-checkbox, .el-checkbox, input[type="checkbox"]');
    log('复选框数量:', checkboxes.length);

    // 如果没找到编辑按钮，打印整个DOM的class结构
    if (!editBtn) {
      log('\n--- 顶层DOM class结构 ---');
      const domTree = await page.evaluate(() => {
        function walk(el, depth=0, maxDepth=5) {
          if (depth > maxDepth) return '';
          const tag = el.tagName?.toLowerCase();
          if (!tag || ['script','style','link','meta'].includes(tag)) return '';
          const cls = el.className?.toString().slice(0,60)||'';
          const id = el.id ? '#'+el.id : '';
          const kids = Array.from(el.children||[]);
          let r = '  '.repeat(depth) + `<${tag}${id}${cls?' .'+cls.split(' ')[0]:''}> (${kids.length})\n`;
          for (const c of kids.slice(0,8)) r += walk(c, depth+1, maxDepth);
          if (kids.length > 8) r += '  '.repeat(depth+1) + `... +${kids.length-8} more\n`;
          return r;
        }
        return walk(document.body, 0, 5);
      });
      log(domTree.slice(0, 4000));

      log('\n⚠️ 未找到编辑按钮，需要进一步导航。');
      res.json({ success: true, logs, needsManualNav: true });
      return;
    }

    // === 步骤2：点击编辑进入编辑页 ===
    log('\n===== 步骤2：进入编辑页 =====');
    const pgBefore = ctx.pages().length;
    await editBtn.click();
    await page.waitForTimeout(5000);

    const pgAfter = ctx.pages().filter(p => !p.isClosed());
    let editPage = page;
    if (pgAfter.length > pgBefore) {
      editPage = pgAfter[pgAfter.length - 1];
      log('编辑在新标签打开:', editPage.url());
    } else {
      log('编辑在当前页面:', editPage.url());
    }
    await editPage.waitForTimeout(2000);
    await shot(editPage, 'debug-listing-step2-edit-full.png', { fullPage: true });

    // 编辑页所有标签/板块
    log('\n--- 编辑页板块标签 ---');
    const labels = await editPage.evaluate(() => {
      const els = document.querySelectorAll('h1,h2,h3,h4,label,.el-form-item__label,.jx-form-item__label,[class*="title"],[class*="label"]');
      return Array.from(els).slice(0,80).map(e => ({ tag: e.tagName.toLowerCase(), cls: e.className?.toString().slice(0,50)||'', text: (e.textContent||'').trim().slice(0,80) }));
    });
    labels.forEach((l,i) => log(`  [${i}] <${l.tag} .${l.cls.split(' ')[0]}> "${l.text}"`));

    // 所有 input/textarea
    log('\n--- 所有input/textarea ---');
    const allInputs = await editPage.evaluate(() => {
      return Array.from(document.querySelectorAll('input,textarea')).slice(0,50).map(inp => {
        const p = inp.closest('.el-form-item,.jx-form-item,.form-item');
        const label = p ? (p.querySelector('label,.el-form-item__label,.jx-form-item__label')?.textContent||'').trim().slice(0,40) : '';
        return { tag: inp.tagName.toLowerCase(), type: inp.type||'', placeholder: inp.placeholder||'', value: (inp.value||'').slice(0,80), label, cls: inp.className?.toString().slice(0,60)||'' };
      });
    });
    allInputs.forEach((inp,i) => log(`  [${i}] <${inp.tag}> type="${inp.type}" label="${inp.label}" placeholder="${inp.placeholder}" value="${inp.value}"`));

    // 逐区域截图
    const areas = [
      { name: 'step3-title', keywords: ['产品名称','产品标题','标题'] },
      { name: 'step4-sku', keywords: ['销售属性','规格','SKU','颜色','尺寸'] },
      { name: 'step5-pricing', keywords: ['sku列表','SKU列表','展示价','售价','价格'] },
      { name: 'step6-images', keywords: ['产品图片','商品图片','主图'] },
      { name: 'step7-logistics', keywords: ['物流信息','包裹重量','物流'] },
      { name: 'step8-countries', keywords: ['多国家','国家售卖'] },
    ];

    for (const area of areas) {
      log(`\n===== ${area.name} =====`);
      const found = await editPage.evaluate((kws) => kws.filter(k => document.body.innerText.includes(k)), area.keywords);
      log('关键字:', found.join(', ') || '未找到');
      // 尝试滚动到该区域
      for (const kw of area.keywords) {
        const el = await editPage.$(`:text("${kw}")`).catch(()=>null);
        if (el) { await el.scrollIntoViewIfNeeded().catch(()=>{}); await editPage.waitForTimeout(500); break; }
      }
      await shot(editPage, `debug-listing-${area.name}.png`);
    }

    // 底部按钮
    log('\n===== step9-bottom =====');
    await editPage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await editPage.waitForTimeout(1000);
    const bottomBtns2 = await editPage.evaluate(() => {
      return Array.from(document.querySelectorAll('button')).filter(b => b.offsetParent!==null && (b.textContent||'').trim())
        .slice(-20).map(b => ({ cls: b.className?.toString().slice(0,80)||'', text: (b.textContent||'').trim().slice(0,60), disabled: b.disabled }));
    });
    bottomBtns2.forEach((b,i) => log(`  [${i}] "${b.text}" cls="${b.cls}" disabled=${b.disabled}`));
    await shot(editPage, 'debug-listing-step9-bottom.png');

    // 店铺选择
    log('\n===== step10-shops =====');
    await editPage.evaluate(() => window.scrollTo(0, 0));
    await editPage.waitForTimeout(500);
    const shopInfo2 = await editPage.evaluate(() => {
      const text = document.body.innerText;
      return ['店铺','选择店铺','shop','店铺模式'].filter(k => text.toLowerCase().includes(k));
    });
    log('店铺关键字:', shopInfo2.join(', '));
    await shot(editPage, 'debug-listing-step10-shops.png');

    // 开关控件
    log('\n--- 开关控件 ---');
    const switchInfo = await editPage.evaluate(() => {
      const sws = document.querySelectorAll('.el-switch,.jx-switch,[class*="switch"]');
      return Array.from(sws).slice(0,15).map(sw => {
        const p = sw.closest('.el-form-item,.jx-form-item,div');
        return { cls: sw.className?.toString().slice(0,60)||'', checked: sw.classList?.contains('is-checked')||false, label: p?(p.textContent||'').trim().slice(0,60):'' };
      });
    });
    switchInfo.forEach((s,i) => log(`  [${i}] cls="${s.cls}" checked=${s.checked} label="${s.label}"`));

    // 消除水印按钮
    log('\n--- 消除水印 ---');
    const wmBtns = await editPage.$$('button:has-text("消除水印"), button:has-text("水印")');
    log('消除水印按钮数量:', wmBtns.length);
    for (const wb of wmBtns) {
      const t = await wb.evaluate(el => (el.textContent||'').trim().slice(0,40));
      const c = await wb.evaluate(el => el.className?.toString().slice(0,60)||'');
      log(`  "${t}" cls="${c}"`);
    }

    // 批量按钮
    log('\n--- 批量按钮 ---');
    const batchBtns = await editPage.$$('button:has-text("批量")');
    for (const bb of batchBtns) {
      const t = await bb.evaluate(el => (el.textContent||'').trim().slice(0,40));
      const c = await bb.evaluate(el => el.className?.toString().slice(0,60)||'');
      log(`  "${t}" cls="${c}"`);
    }

    // 图片信息
    log('\n--- 产品图片 ---');
    const imgData = await editPage.evaluate(() => {
      const imgs = document.querySelectorAll('img');
      const prodImgs = [];
      imgs.forEach(img => {
        const src = img.src||'';
        if (src.includes('http') && (src.includes('alicdn')||src.includes('miaoshou')||src.includes('oss')||src.includes('tiktok'))) {
          const par = img.closest('[class*="img"],[class*="image"],[class*="upload"]');
          prodImgs.push({ src: src.slice(0,120), w: img.width, h: img.height, cls: img.className?.toString().slice(0,40)||'', parCls: par?.className?.toString().slice(0,40)||'' });
        }
      });
      return { total: imgs.length, products: prodImgs.slice(0,15) };
    });
    log(`总图片: ${imgData.total}, 产品图: ${imgData.products.length}`);
    imgData.products.forEach((img,i) => log(`  [${i}] ${img.w}x${img.h} cls="${img.cls}" parent="${img.parCls}" src="${img.src}"`));

    log('\n✅ 侦察完成！');
    res.json({ success: true, logs });
  } catch (err) {
    log('❌ 错误:', err.message);
    res.status(500).json({ error: err.message, logs });
  }
});

// 保存热销榜页面引用，供找同款复用
let miaoshouHotPage = null;
// 找同款全局锁。模块加载（= 服务启动）即重置为 false
let isFindingSimilar = false;
console.log('[找同款] 服务启动，isFindingSimilar 重置为 false');

// 妙手热销商品抓取
router.post('/miaoshou/hot-products', async (req, res) => {
  try {
    console.log('[妙手API] 收到参数:', JSON.stringify(req.body));
    const { country, category, rankType, timeRange, maxItems } = req.body || {};
    // 关闭之前的热销页（如果有）
    if (miaoshouHotPage) { await miaoshouHotPage.close().catch(() => {}); miaoshouHotPage = null; }
    const result = await miaoshouHot.fetchHotProducts({ country, category, rankType, timeRange, maxItems });
    // 保存页面引用给找同款用
    miaoshouHotPage = result.page || null;
    const items = (result.items || []).map(raw => normalizeMiaoshouProduct(raw));
    res.json({ success: true, total: items.length, items });
  } catch (err) {
    logger.error('妙手热销抓取失败', err);
    if (err.needBrowser) {
      return res.json({ error: true, message: '请先启动妙手浏览器并完成登录', needBrowser: true });
    }
    res.json({ error: true, message: '抓取失败: ' + err.message });
  }
});

// 妙手批量找同款（长超时，全局锁防并发）
// 所有退出路径（正常完成/异常/客户端断开/超时）都必须释放锁：用 try/finally + req.on('close')
router.post('/miaoshou/batch-find-similar', async (req, res) => {
  if (isFindingSimilar) {
    return res.json({ error: true, message: '找同款正在进行中，请等待完成' });
  }
  isFindingSimilar = true;
  req.setTimeout(600000);

  // 客户端断开（abort/超时/窗口关闭）时释放锁，防止服务端长任务继续持锁
  const releaseOnClose = () => {
    if (isFindingSimilar) {
      console.log('[找同款] 连接关闭，释放锁');
      isFindingSimilar = false;
    }
  };
  req.on('close', releaseOnClose);

  try {
    const { products } = req.body || {};
    if (!products || products.length === 0) {
      return res.json({ success: true, results: [] });
    }
    if (!miaoshouHotPage) {
      return res.json({ error: true, message: '请先抓取热销榜' });
    }

    const results = await miaoshouSimilar.batchFindSimilar(products, miaoshouHotPage);
    // 不关闭hotPage——后续采集动作需要复用
    if (!res.headersSent) res.json({ success: true, results });
  } catch (err) {
    logger.error('批量找同款失败', err);
    if (!res.headersSent) res.json({ error: true, message: '找同款失败: ' + err.message });
  } finally {
    isFindingSimilar = false;
    req.off('close', releaseOnClose);
    console.log('[找同款] 锁已释放');
  }
});

// 手动重置找同款锁（兜底，用于异常情况下前端恢复）
router.post('/reset-find-lock', (req, res) => {
  const prev = isFindingSimilar;
  isFindingSimilar = false;
  console.log('[找同款] 手动重置锁, 之前状态:', prev);
  res.json({ success: true, previousState: prev });
});

// 妙手进度
router.get('/miaoshou/progress', (req, res) => {
  res.json(progressManager.getProgress('miaoshou'));
});

// 妙手热销榜内一键采集
const miaoshouCollect = require('../platforms/miaoshou/collect');
router.post('/miaoshou/collect-hot', async (req, res) => {
  try {
    const { rowOnPage, product } = req.body || {};
    if (rowOnPage == null) return res.json({ success: false, message: '缺少rowOnPage' });
    if (!miaoshouHotPage || miaoshouHotPage.isClosed()) {
      return res.json({ success: false, message: '热销榜页面已关闭，请重新抓取' });
    }
    const result = await miaoshouCollect.collectFromHotList(miaoshouHotPage, product || {}, rowOnPage);
    res.json(result);
  } catch (err) {
    logger.error('热销榜采集失败', err);
    res.json({ success: false, message: err.message });
  }
});

// 妙手批量采集
router.post('/miaoshou/batch-collect', async (req, res) => {
  try {
    const { items } = req.body || {};
    if (!items || items.length === 0) return res.json({ success: true, results: [], summary: { total: 0, success: 0, failed: 0 } });
    if (!miaoshouHotPage || miaoshouHotPage.isClosed()) {
      return res.json({ success: false, message: '热销榜页面已关闭，请重新抓取' });
    }
    req.setTimeout(items.length * 15000 + 30000); // 每项15秒+缓冲

    const results = [];
    let success = 0, failed = 0;
    for (let i = 0; i < items.length; i++) {
      const { rowOnPage, product } = items[i] || {};
      const r = await miaoshouCollect.collectFromHotList(miaoshouHotPage, product || {}, rowOnPage);
      results.push(r);
      if (r.success) success++; else failed++;
      if (i < items.length - 1) await new Promise(rsv => setTimeout(rsv, 2000));
    }
    res.json({ success: true, results, summary: { total: items.length, success, failed } });
  } catch (err) {
    logger.error('批量采集失败', err);
    res.json({ success: false, message: err.message });
  }
});

// 描述区域"批量翻译/处理图片"按钮诊断（基本信息Tab打开时访问 /api/debug/desc-batch-btn）
router.get('/debug/desc-batch-btn', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.json({ error: '浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('erp.91miaoshou.com'));
    if (!page) return res.json({ error: '没有打开妙手页面' });

    // 先点"基本信息"Tab
    await page.evaluate(() => {
      for (const t of document.querySelectorAll('.scroll-menu-nav__item')) {
        if ((t.textContent || '').trim().includes('基本信息')) { t.click(); return; }
      }
    });
    await new Promise(r => setTimeout(r, 2000));

    const result = await page.evaluate(() => {
      // 方法1：找所有包含"批量翻译"或"处理图片"文字的按钮
      const buttons = document.querySelectorAll('button');
      const allMatchingButtons = [];
      for (const b of buttons) {
        const text = (b.textContent || '').trim();
        if (text.includes('批量翻译') || text.includes('处理图片')) {
          const r = b.getBoundingClientRect();
          allMatchingButtons.push({
            text: text.slice(0, 40),
            class: b.className.toString().slice(0, 60),
            x: Math.round(r.x + r.width / 2),
            y: Math.round(r.y + r.height / 2),
            w: Math.round(r.width),
            visible: r.width > 0 && r.y > 0,
            disabled: b.disabled
          });
        }
      }

      // 方法2：找产品描述label附近的操作按钮
      const labels = document.querySelectorAll('.jx-form-item__label, label');
      const descriptionArea = [];
      for (const l of labels) {
        if ((l.textContent || '').includes('产品描述')) {
          const r = l.getBoundingClientRect();
          const formItem = l.closest('.jx-form-item');
          const btns = formItem ? formItem.querySelectorAll('button') : [];
          descriptionArea.push({
            labelText: (l.textContent || '').trim().slice(0, 30),
            labelY: Math.round(r.y),
            formItemClass: formItem ? formItem.className.toString().slice(0, 60) : null,
            buttons: Array.from(btns).map(b => ({
              text: (b.textContent || '').trim().slice(0, 30),
              class: b.className.toString().slice(0, 60),
              x: Math.round(b.getBoundingClientRect().x + b.getBoundingClientRect().width / 2),
              y: Math.round(b.getBoundingClientRect().y + b.getBoundingClientRect().height / 2),
              visible: b.getBoundingClientRect().width > 0
            }))
          });
        }
      }

      return { allMatchingButtons, descriptionArea };
    });

    await page.screenshot({ path: 'debug-desc-batch-btn.png' }).catch(() => {});
    res.json(result);
  } catch (err) {
    res.json({ error: err.message });
  }
});

// 主图区域全选checkbox诊断（产品图片Tab打开时访问 /api/debug/main-image-checkbox）
router.get('/debug/main-image-checkbox', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.json({ error: '浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('erp.91miaoshou.com'));
    if (!page) return res.json({ error: '没有打开妙手页面' });

    const result = await page.evaluate(() => {
      const headers = document.querySelectorAll('.product-pucture-header, .product-picture-header');
      const headerResults = [];
      for (const h of headers) {
        const r = h.getBoundingClientRect();
        if (r.width === 0) continue;
        const children = h.querySelectorAll('label, input, span, div, button');
        headerResults.push({
          headerClass: h.className.toString().slice(0, 60),
          y: Math.round(r.y),
          text: (h.textContent || '').trim().slice(0, 80),
          children: Array.from(children).filter(c => c.getBoundingClientRect().width > 0).map(c => ({
            tag: c.tagName,
            class: c.className.toString().slice(0, 60),
            text: (c.textContent || '').trim().slice(0, 30),
            x: Math.round(c.getBoundingClientRect().x),
            y: Math.round(c.getBoundingClientRect().y)
          }))
        });
      }

      const selectResults = [];
      for (const s of document.querySelectorAll('[class*="select"], [class*="check"]')) {
        const text = (s.textContent || '').trim();
        if (text.includes('选中') || text.includes('全选') || text.includes('前9张')) {
          const r = s.getBoundingClientRect();
          if (r.width > 0 && r.y > 0) {
            selectResults.push({
              tag: s.tagName,
              class: s.className.toString().slice(0, 60),
              text: text.slice(0, 30),
              x: Math.round(r.x),
              y: Math.round(r.y)
            });
          }
        }
      }

      return { headers: headerResults, selectElements: selectResults };
    });

    await page.screenshot({ path: 'debug-main-image-checkbox.png' }).catch(() => {});
    res.json(result);
  } catch (err) {
    res.json({ error: err.message });
  }
});

// 智能消除弹窗DOM诊断（弹窗打开时访问 /api/debug/smart-removal-dialog）
router.get('/debug/smart-removal-dialog', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.json({ error: '浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('erp.91miaoshou.com'));
    if (!page) return res.json({ error: '没有打开妙手页面' });

    const result = await page.evaluate(() => {
      const allElements = document.querySelectorAll('*');

      // 找所有包含"智能消除"直接文本的可见元素
      const smartRemovalTitle = [];
      for (const el of allElements) {
        const ownText = Array.from(el.childNodes)
          .filter(n => n.nodeType === 3)
          .map(n => n.textContent.trim())
          .join('');
        if (ownText.includes('智能消除')) {
          const r = el.getBoundingClientRect();
          if (r.width > 0) {
            smartRemovalTitle.push({
              tag: el.tagName, class: el.className.toString().slice(0, 80),
              ownText: ownText.slice(0, 30),
              x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
              parentTag: el.parentElement?.tagName,
              parentClass: el.parentElement?.className.toString().slice(0, 60),
              dialogAncestor: (() => {
                let p = el;
                for (let i = 0; i < 10; i++) {
                  p = p.parentElement;
                  if (!p) return null;
                  if (p.className.toString().includes('dialog') || p.className.toString().includes('modal') || p.className.toString().includes('overlay') || p.getAttribute('role') === 'dialog') {
                    return { tag: p.tagName, class: p.className.toString().slice(0, 80) };
                  }
                }
                return null;
              })()
            });
          }
        }
      }

      // 找"去除"相关 checkbox
      const checkboxes = [];
      for (const el of allElements) {
        const ownText = Array.from(el.childNodes)
          .filter(n => n.nodeType === 3)
          .map(n => n.textContent.trim())
          .join('');
        if (ownText.includes('去除')) {
          const r = el.getBoundingClientRect();
          if (r.width > 0) {
            const cb = el.closest('label.el-checkbox, label.jx-checkbox, .el-checkbox, .jx-checkbox');
            checkboxes.push({
              tag: el.tagName, class: el.className.toString().slice(0, 80),
              text: ownText.slice(0, 30),
              x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width),
              closestCheckbox: cb ? {
                tag: cb.tagName, class: cb.className.toString().slice(0, 60),
                checked: cb.classList.contains('is-checked'),
                x: Math.round(cb.getBoundingClientRect().x), y: Math.round(cb.getBoundingClientRect().y)
              } : null
            });
          }
        }
      }

      return { smartRemovalTitle, checkboxes };
    });

    await page.screenshot({ path: 'debug-smart-removal-dialog.png' }).catch(() => {});
    res.json(result);
  } catch (err) {
    res.json({ error: err.message });
  }
});

// Logo消除DOM诊断（编辑面板打开时访问 /api/debug/logo-dom）
router.get('/debug/logo-dom', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.json({ error: '浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('erp.91miaoshou.com'));
    if (!page) return res.json({ error: '没有打开妙手页面' });

    const sleep = ms => new Promise(r => setTimeout(r, ms));

    // 检查编辑面板是否打开
    const editorOpen = await page.evaluate(() => !!document.querySelector('.collect-box-editor'));
    if (!editorOpen) return res.json({ error: '编辑面板未打开，请先打开一个商品编辑' });

    const result = {};

    // ── 1. SKU图片区域（销售属性） ──
    // 先点"销售属性"Tab
    await page.evaluate(() => {
      for (const t of document.querySelectorAll('.scroll-menu-nav__item')) {
        if ((t.textContent || '').trim().includes('销售属性')) { t.click(); return; }
      }
    });
    await sleep(2000);
    await page.screenshot({ path: 'debug-logo-sku.png' }).catch(() => {});

    result.sku = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return { error: 'no-editor' };
      // 找所有包含"消除水印"/"消除"/"水印"文字的按钮
      const watermarkBtns = [];
      for (const b of editor.querySelectorAll('button, a, span, div')) {
        const text = (b.textContent || '').trim();
        if (!text.includes('消除') && !text.includes('水印') && !text.includes('去水印')) continue;
        const r = b.getBoundingClientRect();
        watermarkBtns.push({
          tag: b.tagName, class: b.className.toString().slice(0, 80),
          text: text.slice(0, 30),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
          visible: r.width > 0 && r.height > 0 && r.y > 0,
          parent: b.parentElement ? { tag: b.parentElement.tagName, class: b.parentElement.className.toString().slice(0, 60) } : null
        });
      }
      // 找SKU图片
      const skuImages = [];
      for (const img of editor.querySelectorAll('img')) {
        const src = img.src || '';
        const r = img.getBoundingClientRect();
        const parent = img.closest('[class*="sku"], [class*="variant"], [class*="spec"], [class*="sale"]');
        if (parent && r.width > 30) {
          skuImages.push({
            src: src.slice(0, 80), w: Math.round(r.width), h: Math.round(r.height),
            parentClass: parent.className.toString().slice(0, 60)
          });
        }
      }
      return { watermarkBtns, skuImages: skuImages.slice(0, 10) };
    });

    // ── 2. 主图区域（产品图片） ──
    await page.evaluate(() => {
      for (const t of document.querySelectorAll('.scroll-menu-nav__item')) {
        if ((t.textContent || '').trim().includes('产品图片')) { t.click(); return; }
      }
    });
    await sleep(2000);
    await page.screenshot({ path: 'debug-logo-main.png' }).catch(() => {});

    result.mainImage = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return { error: 'no-editor' };
      const btns = [];
      for (const b of editor.querySelectorAll('button, a, span, div')) {
        const text = (b.textContent || '').trim();
        if (!text.includes('消除') && !text.includes('水印') && !text.includes('去水印')
            && !text.includes('全选') && !text.includes('批量')) continue;
        const r = b.getBoundingClientRect();
        if (r.width < 5 || r.y < 0) continue;
        btns.push({
          tag: b.tagName, class: b.className.toString().slice(0, 80),
          text: text.slice(0, 40),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
          visible: r.width > 0 && r.height > 0
        });
      }
      // 图片列表
      const images = [];
      for (const img of editor.querySelectorAll('.product-images img, [class*="main-image"] img, [class*="product-img"] img, .jx-upload img, .upload-list img')) {
        const r = img.getBoundingClientRect();
        if (r.width > 30) {
          images.push({ src: (img.src || '').slice(0, 60), w: Math.round(r.width), h: Math.round(r.height) });
        }
      }
      return { buttons: btns, images: images.slice(0, 10) };
    });

    // ── 3. 描述区域（产品描述） ──
    await page.evaluate(() => {
      for (const t of document.querySelectorAll('.scroll-menu-nav__item')) {
        if ((t.textContent || '').trim().includes('产品描述')) { t.click(); return; }
      }
    });
    await sleep(2000);
    await page.screenshot({ path: 'debug-logo-desc.png' }).catch(() => {});

    result.description = await page.evaluate(() => {
      const editor = document.querySelector('.collect-box-editor');
      if (!editor) return { error: 'no-editor' };
      const btns = [];
      for (const b of editor.querySelectorAll('button, a, span, div')) {
        const text = (b.textContent || '').trim();
        if (!text.includes('翻译') && !text.includes('处理图片') && !text.includes('消除')
            && !text.includes('水印') && !text.includes('批量')) continue;
        const r = b.getBoundingClientRect();
        if (r.width < 5 || r.y < 0) continue;
        btns.push({
          tag: b.tagName, class: b.className.toString().slice(0, 80),
          text: text.slice(0, 40),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
          visible: r.width > 0 && r.height > 0
        });
      }
      return { buttons: btns };
    });

    // ── 4. 全局扫描：所有可见的Tab导航项 ──
    result.tabs = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('.scroll-menu-nav__item')).map(t => ({
        text: (t.textContent || '').trim().slice(0, 20),
        active: t.classList.contains('is-active')
      }));
    });

    res.json(result);
  } catch (err) {
    res.json({ error: err.message });
  }
});

// 路径1采集诊断（临时，可删除）
router.get('/debug/path1', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.json({ error: '浏览器未连接' });

    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const result = { steps: [] };
    const page = await ctx.newPage();

    await page.goto('https://erp.91miaoshou.com/welcome', { timeout: 30000, waitUntil: 'domcontentloaded' });
    await sleep(2000);
    await page.screenshot({ path: 'debug-path1-init.png' }).catch(() => {});

    // 步骤a: 找"产品"导航
    const navItems = await page.evaluate(() => {
      const items = document.querySelectorAll('li.nav-item, header li, nav li, .nav-menu li');
      return [...items].slice(0, 20).map(el => ({
        tag: el.tagName, cls: el.className.toString().slice(0, 80),
        text: el.textContent.trim().slice(0, 30)
      }));
    });
    result.steps.push({ step: 'a-nav-items', data: navItems });

    const productClicked = await page.evaluate(() => {
      // 优先用nav-item-goods class
      let target = document.querySelector('li.nav-item-goods');
      if (target) { target.click(); return 'nav-item-goods'; }
      // 备选: 找文本为"产品"的nav-item
      const items = document.querySelectorAll('li.nav-item, header li, nav li');
      for (const el of items) {
        if (el.textContent.trim() === '产品') { el.click(); return 'text-match'; }
      }
      return null;
    });
    result.steps.push({ step: 'a-clicked', data: productClicked });
    await sleep(2000);
    await page.screenshot({ path: 'debug-path1-step-a.png' }).catch(() => {});

    // 步骤b: hover/click后找下拉菜单中的"产品采集"
    const dropdownItems = await page.evaluate(() => {
      const els = document.querySelectorAll('a, span, li, div');
      return [...els]
        .filter(el => el.textContent.trim() === '产品采集' && el.children.length <= 2)
        .slice(0, 5)
        .map(el => ({
          tag: el.tagName, cls: el.className.toString().slice(0, 80),
          visible: el.offsetParent !== null,
          parent: el.parentElement?.className?.toString().slice(0, 60)
        }));
    });
    result.steps.push({ step: 'b-dropdown-items', data: dropdownItems });

    const collectClicked = await page.evaluate(() => {
      const els = document.querySelectorAll('a, span, li');
      for (const el of els) {
        if (el.textContent.trim() === '产品采集' && el.offsetParent !== null) {
          el.click();
          return el.tagName + '.' + el.className.toString().slice(0, 60);
        }
      }
      return null;
    });
    result.steps.push({ step: 'b-clicked', data: collectClicked });
    await sleep(4000);
    result.steps.push({ step: 'b-url', data: page.url() });
    await page.screenshot({ path: 'debug-path1-step-b.png' }).catch(() => {});

    // 步骤c: 找输入框
    const inputs = await page.evaluate(() => {
      const els = document.querySelectorAll('input, textarea');
      return [...els].map(el => ({
        tag: el.tagName, type: el.type || '', placeholder: el.placeholder || '',
        cls: el.className.toString().slice(0, 80),
        visible: el.offsetParent !== null
      }));
    });
    result.steps.push({ step: 'c-inputs', data: inputs });

    // 步骤e: 找按钮
    const buttons = await page.evaluate(() => {
      const els = document.querySelectorAll('button');
      return [...els].slice(0, 30).map(el => ({
        text: el.textContent.trim().slice(0, 30),
        cls: el.className.toString().slice(0, 80),
        visible: el.offsetParent !== null
      })).filter(b => b.text);
    });
    result.steps.push({ step: 'e-buttons', data: buttons });

    await page.screenshot({ path: 'debug-path1-step-c.png' }).catch(() => {});
    require('fs').writeFileSync('debug-path1-page.html', await page.content());

    await page.close();
    res.json(result);
  } catch (err) {
    res.json({ error: err.message });
  }
});

// 1688链接采集到妙手
router.post('/collect/from-1688', async (req, res) => {
  try {
    const { url } = req.body || {};
    console.log('[1688采集API] 收到URL:', url);
    if (!url) return res.json({ success: false, message: '缺少url' });
    if (!url.includes('1688.com')) {
      return res.json({ success: false, message: 'URL不是有效的1688链接: ' + url });
    }

    // 自动启动妙手浏览器（如未启动）
    const status = miaoshouBrowser.getStatus();
    if (!status.connected) {
      console.log('[采集] 妙手浏览器未启动，自动启动...');
      // 先关掉1688浏览器避免冲突
      try { await browserManager.close(); } catch {}
      try {
        await miaoshouBrowser.launch();
        await new Promise(r => setTimeout(r, 3000));
      } catch (e) {
        return res.json({ success: false, message: '启动妙手浏览器失败: ' + e.message });
      }
    }
    const result = await miaoshouCollect.collectFrom1688Link(url);
    res.json(result);
  } catch (err) {
    logger.error('1688链接采集失败', err);
    res.json({ success: false, message: err.message });
  }
});

// 搜索商品（RPA有头浏览器，失败返回错误信息）
router.get('/products/search', async (req, res) => {
  req.setTimeout(900000); // 15分钟（最多30页）
  try {
    const { keyword, page = 1, source } = req.query;
    const searchKw = keyword || '饰品';

    let result;

    if (source === 'api') {
      result = await alibaba.searchProducts(searchKw, { page: Number(page) });
    } else if (source === 'mock') {
      result = alibaba.mockFallback(searchKw);
    } else {
      // 智能缓存策略：第一次搜索抓全量，刷新时切片
      browserManager.setProgress(1, 'running', '正在启动搜索引擎...');
      if (!global.__searchPool) global.__searchPool = {};
      const poolKey = `pool:${searchKw}`;
      const PAGE_SIZE = 50;
      const pageNum = Number(page);
      let pool = global.__searchPool[poolKey];

      // page=1 强制重新抓全量；其他情况优先用缓存
      if (pageNum === 1 || !pool) {
        console.log('[搜索] 全量抓取关键词:', searchKw);
        const r = await Promise.race([
          rpa1688.searchProducts(searchKw, { page: 1, maxPages: 15, noCache: true }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('RPA超时(900s)')), 900000))
        ]);
        pool = { items: r.items || [], offset: 0 };
        global.__searchPool[poolKey] = pool;
        console.log('[搜索] 全量抓取完成，共', pool.items.length, '条已缓存');
      } else {
        // 刷新：从缓存的池子里继续切下一批
        console.log('[搜索] 从缓存切片，pool总数:', pool.items.length, 'offset:', pool.offset);
      }

      // 从pool切片PAGE_SIZE个商品（已经过价格/已审核过滤）
      const batch = [];
      const batchPriceFiltered = []; // 调试用
      const earlyRules = loadRules(1);
      const earlyProcessed = getAllProcessedProducts();
      const earlyDismissed = getDismissedProductIds();

      while (batch.length < PAGE_SIZE && pool.offset < pool.items.length) {
        const it = pool.items[pool.offset++];
        // 应用过滤
        if (earlyRules.minPrice != null && it.price < earlyRules.minPrice) continue;
        if (earlyRules.maxPrice != null && it.price > earlyRules.maxPrice) continue;
        if (earlyRules.minSales != null && earlyRules.minSales > 0 && (it.sales || 0) < earlyRules.minSales) continue;
        if (earlyProcessed.ids.has(it.id) || earlyProcessed.titles.has(it.title)) continue;
        if (earlyDismissed.has(it.id)) continue;
        batch.push(it);
      }

      console.log('[搜索] 本次返回', batch.length, '条 (offset:', pool.offset, '/', pool.items.length, ')');

      if (batch.length === 0) {
        // 缓存耗尽，重置pool让下次重新抓
        delete global.__searchPool[poolKey];
        throw new Error('已浏览全部商品，请重新搜索');
      }

      result = { total: batch.length, items: batch, _source: 'rpa' };
    }

    // Step 5: AI评分
    browserManager.setProgress(5, 'running', 'AI正在评估商品...');

    const rules = loadRules(1);
    console.log('[筛选] 当前规则:', JSON.stringify(rules));

    // 硬性过滤：价格区间 + 最低销量
    let filtered = result.items || [];
    const beforeCount = filtered.length;
    if (rules.minPrice != null) filtered = filtered.filter(p => p.price >= rules.minPrice);
    if (rules.maxPrice != null) filtered = filtered.filter(p => p.price <= rules.maxPrice);
    if (rules.minSales != null && rules.minSales > 0) filtered = filtered.filter(p => (p.sales || 0) >= rules.minSales);
    console.log(`[筛选] 过滤前: ${beforeCount} 条, 过滤后: ${filtered.length} 条`);

    const scored = filterProducts(filtered, rules);
    const reviewedIds = getReviewedProductIds();
    const dismissedIds = getDismissedProductIds();
    const processedProducts = getAllProcessedProducts();

    const beforeDedup = scored.filter(p => !dismissedIds.has(p.id)).length;
    const items = scored
      .filter(p => !dismissedIds.has(p.id))
      .filter(p => {
        // 按ID过滤已审核
        if (processedProducts.ids.has(p.id)) return false;
        // 按标题过滤已审核
        if (processedProducts.titles.has(p.title)) return false;
        return true;
      })
      .map(p => ({ ...p, source: '1688', inReview: reviewedIds.has(p.id) }));

    console.log(`[过滤] 搜索到 ${beforeDedup} 条，过滤已审核 ${beforeDedup - items.length} 条，剩余 ${items.length} 条`);

    browserManager.setProgress(5, 'done', `找到 ${items.length} 个商品`);

    res.json({
      total: result.total || items.length,
      page: Number(page),
      source: result._source || 'unknown',
      items,
      stats: {
        total: items.length,
        recommended: items.filter(p => p.recommended).length,
      },
    });
  } catch (err) {
    browserManager.setProgress(0, 'error', '搜索失败: ' + err.message);
    logger.error('搜索商品失败', err);

    // 浏览器未启动
    if (err.needBrowser) {
      return res.json({
        error: true,
        message: '请先点击右上角"启动1688"按钮启动浏览器',
        needBrowser: true,
      });
    }
    // 验证码/拦截错误：返回明确提示
    if (err.needVerification || /验证|拦截|登录/.test(err.message)) {
      return res.json({
        error: true,
        message: '请在1688浏览器中完成验证，然后重新搜索',
        needVerification: true,
      });
    }
    // 其他错误
    res.json({ error: true, message: '搜索失败: ' + err.message });
  }
});

// 单个商品视觉评分
router.post('/vision-score', async (req, res) => {
  try {
    const { imageUrl, title, category } = req.body;
    if (!imageUrl) return res.json({ success: false, error: '缺少imageUrl' });
    const score = await vision.analyzeProductImage(imageUrl, title || '', category || '时尚配饰');
    if (score) {
      res.json({ success: true, score });
    } else {
      res.json({ success: false, error: '视觉评分失败' });
    }
  } catch (err) {
    logger.error('视觉评分失败', err);
    res.json({ success: false, error: err.message });
  }
});

// 批量视觉评分（串行，避免API限流）
router.post('/vision-score-batch', async (req, res) => {
  req.setTimeout(600000); // 10分钟超时
  try {
    const { items } = req.body;
    if (!items || !items.length) return res.json({ success: true, results: [] });

    const results = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      browserManager.setProgress(6, 'running', `AI视觉评估中... (${i + 1}/${items.length})`);
      const score = await vision.analyzeProductImage(
        item.imageUrl || '', item.title || '', item.category || '时尚配饰'
      );
      results.push({ id: item.id, score });
      if (i < items.length - 1) await new Promise(r => setTimeout(r, 500));
    }
    browserManager.setProgress(6, 'done', `视觉评估完成 (${results.length}个)`);
    res.json({ success: true, results });
  } catch (err) {
    logger.error('批量视觉评分失败', err);
    res.json({ success: false, error: err.message });
  }
});

// 首页推荐流（RPA）
router.get('/recommend', async (req, res) => {
  try {
    let result;
    try {
      const rpaP = rpa1688.getRecommendations();
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('推荐RPA超时(60s)')), 60000));
      result = await Promise.race([rpaP, timeout]);
      if (!result.items || result.items.length === 0) throw new Error('推荐空结果');
    } catch (err) {
      logger.warn(`RPA推荐失败: ${err.message}，使用Mock`);
      result = alibaba.mockFallback('');
    }

    const rules = loadRules(1);
    const scored = filterProducts(result.items || [], rules);

    res.json({
      total: scored.length,
      items: scored,
      stats: {
        total: scored.length,
        recommended: scored.filter(p => p.recommended).length,
      },
    });
  } catch (err) {
    logger.error('推荐获取失败', err);
    res.status(500).json({ error: '获取推荐失败' });
  }
});

// 商品详情
router.get('/products/:id', async (req, res) => {
  try {
    const product = await alibaba.getProductDetail(req.params.id);
    if (!product) return res.status(404).json({ error: '商品不存在' });
    res.json(product);
  } catch (err) {
    logger.error('获取详情失败', err);
    res.status(500).json({ error: '获取详情失败' });
  }
});

// 图片搜索
router.post('/products/image-search', async (req, res) => {
  try {
    const { imageUrl } = req.body;
    if (!imageUrl) return res.status(400).json({ error: '缺少 imageUrl' });
    const result = await alibaba.searchByImage(imageUrl);
    res.json(result);
  } catch (err) {
    logger.error('图片搜索失败', err);
    res.status(500).json({ error: '图片搜索失败' });
  }
});

// 加入审核队列
router.post('/review/add', (req, res) => {
  try {
    const { product } = req.body;
    if (!product || !product.id) return res.status(400).json({ error: '缺少商品数据' });

    const db = getDb();
    const existing = db.exec('SELECT id FROM products WHERE source = ?', ['1688_' + product.id]);
    if (existing.length > 0 && existing[0].values.length > 0) {
      return res.json({ success: true, message: '商品已在审核队列中' });
    }

    db.run(
      `INSERT INTO products (source, source_url, title, image_url, cost_price, status, filter_score)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      ['1688_' + product.id, product.sourceUrl, product.title, product.imageUrl, product.price, product.filterScore || 0]
    );
    saveToFile();
    res.json({ success: true });
  } catch (err) {
    logger.error('加入审核队列失败', err);
    res.status(500).json({ error: '操作失败' });
  }
});

// 审核队列列表（含多市场定价）
router.get('/review/list', (req, res) => {
  try {
    const db = getDb();
    const result = db.exec("SELECT * FROM products WHERE status = 'pending' ORDER BY filter_score DESC");
    const items = sqlResultToArray(result);

    // 附加定价信息
    const withPricing = items.map(item => ({
      ...item,
      pricing: calculatePricing(item.cost_price || 0),
    }));

    res.json({ items: withPricing });
  } catch (err) {
    logger.error('获取审核列表失败', err);
    res.status(500).json({ error: '获取失败' });
  }
});

// 标记不感兴趣
router.post('/review/dismiss', (req, res) => {
  try {
    const { productId } = req.body;
    if (!productId) return res.status(400).json({ error: '缺少 productId' });

    const db = getDb();
    db.run("UPDATE products SET status = 'rejected' WHERE source LIKE ?", ['%' + productId + '%']);

    const existing = db.exec("SELECT id FROM products WHERE source LIKE ?", ['%' + productId + '%']);
    if (existing.length === 0 || existing[0].values.length === 0) {
      db.run(
        "INSERT INTO products (source, source_url, title, image_url, cost_price, status, filter_score) VALUES (?, '', 'dismissed', '', 0, 'rejected', 0)",
        ['dismissed_' + productId]
      );
    }
    saveToFile();
    res.json({ success: true });
  } catch (err) {
    logger.error('标记不感兴趣失败', err);
    res.status(500).json({ error: '操作失败' });
  }
});

// 通过商品
router.post('/products/:id/approve', async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const db = getDb();

    db.run("UPDATE products SET status = 'approved' WHERE id = ?", [productId]);
    saveToFile();

    // 记录审美学习
    const productData = req.body.productData || {};
    productData.id = productData.id || productId;
    await aestheticLearning.recordAction(productData, 'approve');

    res.json({ success: true });
  } catch (err) {
    logger.error('通过商品失败', err);
    res.status(500).json({ error: '操作失败' });
  }
});

// 跳过商品
router.post('/products/:id/skip', async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const db = getDb();

    db.run("UPDATE products SET status = 'skipped' WHERE id = ?", [productId]);
    saveToFile();

    // 记录审美学习
    const productData = req.body.productData || {};
    productData.id = productData.id || productId;
    await aestheticLearning.recordAction(productData, 'skip');

    res.json({ success: true });
  } catch (err) {
    logger.error('跳过商品失败', err);
    res.status(500).json({ error: '操作失败' });
  }
});

// 审核统计
router.get('/stats/review', (req, res) => {
  try {
    const db = getDb();
    const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD

    const pendingResult = db.exec("SELECT COUNT(*) as c FROM products WHERE status = 'pending'");
    const pending = pendingResult.length > 0 ? pendingResult[0].values[0][0] : 0;

    const approvedResult = db.exec(
      "SELECT COUNT(*) as c FROM products WHERE status = 'approved' AND date(created_at) = ?",
      [today]
    );
    const approved = approvedResult.length > 0 ? approvedResult[0].values[0][0] : 0;

    const skippedResult = db.exec(
      "SELECT COUNT(*) as c FROM products WHERE status = 'skipped' AND date(created_at) = ?",
      [today]
    );
    const skipped = skippedResult.length > 0 ? skippedResult[0].values[0][0] : 0;

    const total = approved + skipped;
    const passRate = total > 0 ? Math.round((approved / total) * 100) : 0;

    res.json({ pending, approved, skipped, passRate });
  } catch (err) {
    logger.error('获取审核统计失败', err);
    res.status(500).json({ error: '获取失败' });
  }
});

// 上品列表（approved + listing 状态的商品，含定价）
// 删除单个上品商品
router.post('/listing/delete', (req, res) => {
  try {
    const { id } = req.body || {};
    if (!id) return res.json({ success: false, message: '缺少id' });
    const db = getDb();
    db.run('DELETE FROM products WHERE id = ?', [Number(id)]);
    saveToFile();
    res.json({ success: true });
  } catch (err) {
    logger.error('删除商品失败', err);
    res.json({ success: false, message: err.message });
  }
});

// 清空所有上品商品（approved/listing/listed状态）
router.post('/listing/clear', (req, res) => {
  try {
    const db = getDb();
    db.run("DELETE FROM products WHERE status IN ('approved','listing','listed')");
    saveToFile();
    res.json({ success: true });
  } catch (err) {
    logger.error('清空上品失败', err);
    res.json({ success: false, message: err.message });
  }
});

router.get('/listing/list', (req, res) => {
  try {
    const db = getDb();
    const result = db.exec(
      "SELECT * FROM products WHERE status IN ('approved', 'listing', 'listed') ORDER BY id DESC"
    );
    const items = sqlResultToArray(result);
    const withPricing = items.map(item => ({
      ...item,
      pricing: calculatePricing(item.cost_price || 0),
    }));
    res.json({ items: withPricing });
  } catch (err) {
    logger.error('获取上品列表失败', err);
    res.status(500).json({ error: '获取失败' });
  }
});

// 一键上品：批量将 approved 改为 listing
router.post('/listing/start', (req, res) => {
  try {
    const { markets } = req.body; // e.g. ['MY','TH','SG']
    const db = getDb();

    // 获取所有 approved 商品
    const result = db.exec("SELECT id FROM products WHERE status = 'approved'");
    const ids = result.length > 0 ? result[0].values.map(r => r[0]) : [];

    if (ids.length === 0) {
      return res.json({ success: true, count: 0 });
    }

    // 批量更新状态为 listing
    const placeholders = ids.map(() => '?').join(',');
    db.run(`UPDATE products SET status = 'listing' WHERE id IN (${placeholders})`, ids);
    saveToFile();

    res.json({ success: true, count: ids.length, markets: markets || ['MY', 'TH', 'SG'] });
  } catch (err) {
    logger.error('一键上品失败', err);
    res.status(500).json({ error: '操作失败' });
  }
});

// 模拟上品完成（将 listing 改为 listed）
router.post('/listing/complete', (req, res) => {
  try {
    const db = getDb();
    db.run("UPDATE products SET status = 'listed' WHERE status = 'listing'");
    saveToFile();
    res.json({ success: true });
  } catch (err) {
    logger.error('上品完成更新失败', err);
    res.status(500).json({ error: '操作失败' });
  }
});

// ── 品类重量尺寸配置（文件存储）──────────────────────────
const { CATEGORY_SPECS_JSON, reloadCategoryConfig } = require('../platforms/miaoshou/listing/helpers');

router.get('/category-specs', (req, res) => {
  try {
    const raw = fs.readFileSync(CATEGORY_SPECS_JSON, 'utf-8');
    res.json(JSON.parse(raw));
  } catch (err) {
    res.status(500).json({ error: true, message: '读取失败: ' + err.message });
  }
});

router.post('/category-specs', (req, res) => {
  try {
    const body = req.body || {};
    if (!Array.isArray(body.categories)) {
      return res.status(400).json({ error: true, message: 'categories 字段必须是数组' });
    }
    // 简单字段校验：每行必须有 names（非空数组）、weight/length/width/height（数字 > 0）
    for (const [i, row] of body.categories.entries()) {
      if (!Array.isArray(row.names) || row.names.length === 0) {
        return res.status(400).json({ error: true, message: `第 ${i + 1} 行 names 必须为非空数组` });
      }
      for (const k of ['weight', 'length', 'width', 'height']) {
        if (typeof row[k] !== 'number' || row[k] <= 0) {
          return res.status(400).json({ error: true, message: `第 ${i + 1} 行 ${k} 必须是正数` });
        }
      }
      if (!Array.isArray(row.aliases)) row.aliases = [];
    }
    const json = {
      version: body.version || 1,
      updatedAt: new Date().toISOString().slice(0, 10),
      categories: body.categories
    };
    fs.writeFileSync(CATEGORY_SPECS_JSON, JSON.stringify(json, null, 2), 'utf-8');
    reloadCategoryConfig();
    res.json({ success: true, count: body.categories.length });
  } catch (err) {
    logger.error('保存品类配置失败', err);
    res.status(500).json({ error: true, message: '保存失败: ' + err.message });
  }
});

// 获取过滤规则
router.get('/rules', (req, res) => {
  try {
    const rules = loadRules(1);
    res.json(rules);
  } catch (err) {
    logger.error('获取规则失败', err);
    res.status(500).json({ error: '获取失败' });
  }
});

// 保存过滤规则
router.post('/rules', (req, res) => {
  try {
    const { ruleName, minPrice, maxPrice, minSales, categories, keywords, maxCompetitors, threshold } = req.body;
    const db = getDb();

    const existing = db.exec('SELECT id FROM filter_rules WHERE user_id = 1');
    // 先确保threshold列存在（兼容旧数据库）
    try { db.run('ALTER TABLE filter_rules ADD COLUMN threshold INTEGER DEFAULT 60'); } catch {}

    if (existing.length > 0 && existing[0].values.length > 0) {
      db.run(
        `UPDATE filter_rules SET
          rule_name = ?, min_price = ?, max_price = ?, min_sales = ?,
          categories = ?, keywords = ?, max_competitors = ?, threshold = ?
         WHERE user_id = 1`,
        [
          ruleName || '默认规则',
          minPrice ?? null, maxPrice ?? null, minSales ?? null,
          JSON.stringify(categories || []),
          JSON.stringify(keywords || []),
          maxCompetitors ?? 50,
          threshold ?? 60,
        ]
      );
    } else {
      const userExists = db.exec('SELECT id FROM users WHERE id = 1');
      if (userExists.length === 0 || userExists[0].values.length === 0) {
        db.run("INSERT INTO users (id, username, password_hash) VALUES (1, 'default', 'none')");
      }

      db.run(
        `INSERT INTO filter_rules (user_id, rule_name, min_price, max_price, min_sales, categories, keywords, max_competitors, threshold)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ruleName || '默认规则',
          minPrice ?? null, maxPrice ?? null, minSales ?? null,
          JSON.stringify(categories || []),
          JSON.stringify(keywords || []),
          maxCompetitors ?? 50,
          threshold ?? 60,
        ]
      );
    }
    saveToFile();

    const saved = loadRules(1);
    console.log('[规则] 已保存:', JSON.stringify(saved));
    res.json({ success: true, rules: saved });
  } catch (err) {
    logger.error('保存规则失败', err);
    res.status(500).json({ error: '保存失败' });
  }
});

// ===== 审美学习 API =====

// 审美统计
router.get('/aesthetic/stats', (req, res) => {
  try {
    const stats = aestheticLearning.getStats();
    res.json(stats);
  } catch (err) {
    logger.error('获取审美统计失败', err);
    res.status(500).json({ error: '获取失败' });
  }
});

// 审美画像
router.get('/aesthetic/profile', (req, res) => {
  try {
    const profile = aestheticLearning.getProfile();
    res.json({ profile });
  } catch (err) {
    logger.error('获取审美画像失败', err);
    res.status(500).json({ error: '获取失败' });
  }
});

// 手动刷新审美画像
router.post('/aesthetic/refresh', async (req, res) => {
  try {
    const profile = await aestheticLearning.updateProfile();
    res.json({ success: true, profile });
  } catch (err) {
    logger.error('刷新审美画像失败', err);
    res.status(500).json({ error: '刷新失败' });
  }
});

// 清除审美数据
router.post('/aesthetic/clear', (req, res) => {
  try {
    const db = getDb();
    db.run('DELETE FROM user_preferences');
    db.run('DELETE FROM aesthetic_profile');
    saveToFile();
    res.json({ success: true });
  } catch (err) {
    logger.error('清除审美数据失败', err);
    res.status(500).json({ error: '清除失败' });
  }
});

// ===== 辅助函数 =====

function loadRules(userId) {
  try {
    const db = getDb();
    const result = db.exec('SELECT * FROM filter_rules WHERE user_id = ? LIMIT 1', [userId]);
    if (result.length === 0 || result[0].values.length === 0) return {};
    const row = sqlRowToObject(result[0]);
    return {
      minPrice: row.min_price,
      maxPrice: row.max_price,
      minSales: row.min_sales,
      categories: row.categories ? JSON.parse(row.categories) : [],
      keywords: row.keywords ? JSON.parse(row.keywords) : [],
      maxCompetitors: row.max_competitors,
      threshold: row.threshold ?? 60,
    };
  } catch {
    return {};
  }
}

function getReviewedProductIds() {
  try {
    const db = getDb();
    const result = db.exec("SELECT source FROM products WHERE status = 'pending'");
    const ids = new Set();
    if (result.length > 0) {
      result[0].values.forEach(row => {
        ids.add(row[0].replace('1688_', ''));
      });
    }
    return ids;
  } catch {
    return new Set();
  }
}

function getDismissedProductIds() {
  try {
    const db = getDb();
    const result = db.exec("SELECT source FROM products WHERE status IN ('rejected', 'skipped')");
    const ids = new Set();
    if (result.length > 0) {
      result[0].values.forEach(row => {
        ids.add(row[0].replace('1688_', '').replace('dismissed_', ''));
      });
    }
    return ids;
  } catch {
    return new Set();
  }
}

function getAllProcessedProducts() {
  const ids = new Set();
  const titles = new Set();
  try {
    const db = getDb();
    // 从 products 表获取所有状态的商品
    const productResult = db.exec("SELECT source, title FROM products");
    if (productResult.length > 0) {
      productResult[0].values.forEach(row => {
        const src = (row[0] || '').replace('1688_', '').replace('dismissed_', '');
        if (src) ids.add(src);
        if (row[1] && row[1] !== 'dismissed') titles.add(row[1]);
      });
    }
    // 从 user_preferences 表获取已审核商品
    const prefResult = db.exec("SELECT product_id, product_title FROM user_preferences");
    if (prefResult.length > 0) {
      prefResult[0].values.forEach(row => {
        if (row[0]) ids.add(row[0]);
        if (row[1]) titles.add(row[1]);
      });
    }
  } catch (e) { /* ignore */ }
  return { ids, titles };
}

function sqlResultToArray(result) {
  if (!result || result.length === 0) return [];
  const { columns, values } = result[0];
  return values.map(row => {
    const obj = {};
    columns.forEach((col, i) => { obj[col] = row[i]; });
    return obj;
  });
}

function sqlRowToObject(result) {
  const { columns, values } = result;
  if (values.length === 0) return null;
  const obj = {};
  columns.forEach((col, i) => { obj[col] = values[0][i]; });
  return obj;
}

// 图片代理（绕过防盗链）
router.get('/proxy-image', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.sendFile(path.join(__dirname, '../../public/images/placeholder.svg'));
  try {
    const resp = await fetch(url, {
      headers: {
        'Referer': 'https://www.1688.com/',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) throw new Error(resp.status);
    const ct = resp.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const buffer = await resp.arrayBuffer();
    res.send(Buffer.from(buffer));
  } catch {
    res.sendFile(path.join(__dirname, '../../public/images/placeholder.svg'));
  }
});

// 本地图片
router.get('/local-image/:productId', (req, res) => {
  const imgPath = path.join(__dirname, '../../public/images/products', req.params.productId + '.jpg');
  if (fs.existsSync(imgPath)) {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(imgPath);
  } else {
    res.sendFile(path.join(__dirname, '../../public/images/placeholder.svg'));
  }
});

// ===== 妙手上品 API =====

// 上品进度
router.get('/listing/progress', (req, res) => {
  res.json(progressManager.getProgress('listing'));
});

// 步骤顺序和名称（供前端获取）
router.get('/listing/steps', (req, res) => {
  res.json({
    order: miaoshouListing.STEP_ORDER,
    names: miaoshouListing.STEP_NAMES
  });
});

// 跨步骤共享状态（单用户，内存持久化）
let listingCtx = {};

// 重置共享状态
router.post('/listing/reset', (req, res) => {
  listingCtx = {};
  progressManager.clearProgress('listing');
  res.json({ success: true, message: '上品状态已重置' });
});

// 导航到TK采集箱
router.post('/miaoshou/navigate-to-collection', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ success: false, message: '妙手浏览器未连接，请先启动' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    let page = pages.find(p => p.url().includes('91miaoshou')) || pages[0];
    if (!page) page = await ctx.newPage();
    await page.goto('https://erp.91miaoshou.com/tiktok/collect_box/items', { timeout: 30000, waitUntil: 'domcontentloaded' }).catch(() => {});
    res.json({ success: true, message: '已导航到TK采集箱' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ── 断点式单步执行 ─────────────────────────────────────────
// POST /api/listing/step/:stepNum  { productIndex, params }
// params: { priceMultiplier, stock, watermarkOptions, defaultDesc }
router.post('/listing/step/:stepNum', async (req, res) => {
  try {
    const stepNum = parseInt(req.params.stepNum);
    if (!miaoshouListing.STEP_NAMES[stepNum]) {
      return res.status(400).json({ success: false, message: `未知步骤: ${stepNum}` });
    }
    const { productIndex = 0, params = {} } = req.body;

    const browserCtx = await miaoshouBrowser.getBrowser();
    if (!browserCtx) return res.status(400).json({ success: false, message: '妙手浏览器未连接' });
    const pages = browserCtx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('collect_box') || p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ success: false, message: '未找到妙手页面' });

    // 把 params 合并进 ctx，所有步骤函数从 ctx.params 读取
    listingCtx.params = Object.assign({}, listingCtx.params || {}, params);
    const result = await miaoshouListing.runStep(stepNum, page, productIndex, listingCtx);
    res.json(result);
  } catch (err) {
    console.error(`[上品API] step ${req.params.stepNum} 失败:`, err.message);
    res.json({ success: false, step: parseInt(req.params.stepNum), message: err.message });
  }
});

// ── 全自动上品（异步，兼容旧前端） ─────────────────────────
router.post('/miaoshou/list-product', async (req, res) => {
  try {
    const { productIndex = 0, params = {} } = req.body;
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ success: false, message: '妙手浏览器未连接' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    let page = pages.find(p => p.url().includes('collect_box') || p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ success: false, message: '未找到妙手页面' });

    // 关键：同步重置进度状态，避免前端轮询看到上一次的 done/error 残留状态
    listingCtx = { params };
    progressManager.clearProgress('listing');
    progressManager.setProgress('listing', 1, 'running', '启动中...');

    res.json({ success: true, message: '上品任务已启动' });

    miaoshouListing.listOneProduct(page, productIndex, params).then(result => {
      console.log('[上品API] 完成:', result.message);
    }).catch(err => {
      console.error('[上品API] 出错:', err.message);
      progressManager.setProgress('listing', 0, 'error', err.message);
    });
  } catch (err) {
    logger.error('上品启动失败', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ── 系统配置状态（仅展示用，不暴露 key 值）──────────────────
const { getStatus: getConfigStatus } = require('../utils/configLoader');
router.get('/system/config-status', (req, res) => {
  res.json(getConfigStatus());
});

// ── 一次性诊断：拉取妙手热销榜页面的真实国家/品类下拉项 ─────
// 用法：
//   1. 启动服务后，在前端点"打开妙手浏览器"+登录
//   2. 浏览器手动导航到 erp.91miaoshou.com 选品-热销榜页面
//   3. curl http://localhost:3000/api/miaoshou/list-options
// 返回：{ groups: { 站点:[...], 类目:[...] }, allOptions: [...] }
router.get('/miaoshou/list-options', async (req, res) => {
  try {
    const ctx = await miaoshouBrowser.getBrowser();
    if (!ctx) return res.status(400).json({ error: true, message: '妙手浏览器未启动' });
    const pages = ctx.pages().filter(p => !p.isClosed());
    const page = pages.find(p => p.url().includes('selecting_products') || p.url().includes('91miaoshou')) || pages[0];
    if (!page) return res.status(400).json({ error: true, message: '未找到妙手页面' });

    const data = await page.evaluate(() => {
      const items = document.querySelectorAll('div.option-item');
      const allOptions = [];
      const groups = {};

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        // 取 item 内所有 span 的文字
        const spans = Array.from(item.querySelectorAll('span'))
          .map(s => (s.textContent || '').trim())
          .filter(t => t && t.length < 60);
        const text = spans[0] || '';

        // 向上找最近的 row 容器，查它前面的 label
        // 妙手 DOM 经验：row 容器通常是 .filter-row / .option-row，
        // 内部有一个 label 元素标注 "站点" / "类目" / "榜单" / "时间" 等
        let parentLabel = '';
        let cursor = item.parentElement;
        for (let depth = 0; depth < 8 && cursor; depth++) {
          // 找当前层级的兄弟或子里有没有"标题"性质的文字（短、非 option-item 内）
          const candidates = cursor.querySelectorAll(':scope > *:not(.option-item):not(.option-list)');
          for (const c of candidates) {
            const t = (c.textContent || '').trim();
            // 通常 label 是单一短词："站点" / "类目" / "榜单" / "时间" / "数量" / "价格" / "销量"
            if (t && t.length <= 6 && !/[\d.%¥$]/.test(t) && !c.contains(item)) {
              parentLabel = t;
              break;
            }
          }
          if (parentLabel) break;
          cursor = cursor.parentElement;
        }

        allOptions.push({ index: i, text, spans, parentLabel });

        if (parentLabel) {
          if (!groups[parentLabel]) groups[parentLabel] = [];
          if (text && !groups[parentLabel].includes(text)) groups[parentLabel].push(text);
        }
      }

      return {
        url: location.href,
        title: document.title,
        totalOptions: items.length,
        groups,
        allOptions,
      };
    });

    res.json({ success: true, ...data });
  } catch (err) {
    logger.error('miaoshou list-options 失败', err);
    res.status(500).json({ error: true, message: err.message });
  }
});

module.exports = router;
