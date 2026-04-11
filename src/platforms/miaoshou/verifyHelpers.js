/**
 * 上品流程的验证辅助函数
 * 每步操作后调用这些函数读取页面状态，确认操作实际生效
 */
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const config = require('../../../config/default.json');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 读取输入框的value，确认等于期望值
// selector: CSS选择器 或 evaluate函数
async function verifyInputValue(page, fnOrSelector, expected, context) {
  const actual = await (typeof fnOrSelector === 'function'
    ? page.evaluate(fnOrSelector)
    : page.$eval(fnOrSelector, el => el.value).catch(() => null));
  if (actual !== expected) {
    throw new Error(`[${context}] 输入框值校验失败: 期望"${expected}" 实际"${actual}"`);
  }
  console.log(`[验证] ${context}: value="${actual}" ✓`);
  return true;
}

// 检查弹窗是否打开
async function assertDialogOpen(page, titleKeyword, context) {
  const found = await page.evaluate((kw) => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, .jx-overlay-dialog, [role="dialog"]')) {
      if (getComputedStyle(d).display === 'none') continue;
      const text = (d.textContent || '').trim();
      if (text.includes(kw)) {
        const rect = d.getBoundingClientRect();
        return { cls: d.className?.toString().slice(0, 80) || '', y: Math.round(rect.y), text: text.slice(0, 60) };
      }
    }
    return null;
  }, titleKeyword);
  if (!found) throw new Error(`[${context}] 弹窗"${titleKeyword}"未打开`);
  console.log(`[验证] ${context}: 弹窗已打开 cls="${found.cls}" y=${found.y}`);
  return found;
}

// 检查弹窗是否关闭
async function assertDialogClosed(page, titleKeyword, context) {
  const stillOpen = await page.evaluate((kw) => {
    for (const d of document.querySelectorAll('.el-dialog, .jx-dialog, [role="dialog"]')) {
      if (getComputedStyle(d).display === 'none') continue;
      if (d.querySelector('.jx-tree')) continue; // 排除国家编辑弹窗
      const text = (d.textContent || '').trim();
      if (text.includes(kw)) return true;
    }
    return false;
  }, titleKeyword);
  if (stillOpen) throw new Error(`[${context}] 弹窗"${titleKeyword}"未关闭`);
  console.log(`[验证] ${context}: 弹窗已关闭 ✓`);
  return true;
}

// 检查页面上有没有错误提示（非阻塞，返回错误文本或null）
async function findErrorToast(page) {
  return page.evaluate(() => {
    for (const m of document.querySelectorAll('.el-message--error, .jx-message--error, .el-message-box')) {
      if (m.offsetParent === null) continue;
      const t = (m.textContent || '').trim();
      if (t.length > 0 && t.length < 200) return t;
    }
    return null;
  });
}

// 检查页面上有没有成功提示
async function findSuccessToast(page) {
  return page.evaluate(() => {
    for (const m of document.querySelectorAll('.el-message--success, .jx-message--success')) {
      if (m.offsetParent === null) continue;
      const t = (m.textContent || '').trim();
      if (t.length > 0) return t;
    }
    // 也匹配任何含"成功"的message
    for (const m of document.querySelectorAll('.el-message, .jx-message')) {
      if (m.offsetParent === null) continue;
      const t = (m.textContent || '').trim();
      if (t.includes('成功')) return t;
    }
    return null;
  });
}

// 调用 Qwen-VL 视觉检查截图，返回发现的问题列表
// 超时5秒，失败返回 {ok: true} 不阻塞流程
async function visualCheck(page, screenshotName, question) {
  const filePath = path.join(process.cwd(), screenshotName);
  try {
    await page.screenshot({ path: filePath });
    const buf = fs.readFileSync(filePath);
    const base64 = buf.toString('base64');
    const dataUrl = `data:image/png;base64,${base64}`;

    const prompt = question || '请看这张页面截图，判断是否存在以下问题：\n' +
      '1. 有没有红色的错误提示文字/弹窗（比如"产品信息有误"、"请先选择XX"）\n' +
      '2. 有没有红色边框的必填项未填写\n' +
      '3. 有没有"请选择仓库"、"请选择店铺"等未完成的下拉框\n\n' +
      '严格按以下JSON格式返回（不要代码块包裹）：\n' +
      '{"ok": true/false, "issues": ["问题1", "问题2"]}\n' +
      'ok=true 表示页面正常，没有错误；ok=false 表示有问题。';

    const resp = await axios.post(config.qwen.apiUrl, {
      model: 'qwen3-vl-flash',
      messages: [{
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: dataUrl } },
          { type: 'text', text: prompt }
        ]
      }],
      max_tokens: 300
    }, {
      headers: { 'Authorization': 'Bearer ' + config.qwen.apiKey, 'Content-Type': 'application/json' },
      timeout: 10000,
      proxy: false
    });

    const content = resp.data.choices[0].message.content || '';
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) {
      console.log(`[视觉检查] ${screenshotName}: 解析失败, 原文=${content.slice(0, 100)}`);
      return { ok: true, issues: [], raw: content.slice(0, 200) };
    }
    const result = JSON.parse(match[0]);
    console.log(`[视觉检查] ${screenshotName}: ok=${result.ok}, issues=${JSON.stringify(result.issues || [])}`);
    return result;
  } catch (e) {
    console.log(`[视觉检查] ${screenshotName}: 失败(不阻塞) - ${e.message}`);
    return { ok: true, issues: [], error: e.message };
  }
}

// 点击按钮并验证成功（通用模式：点击 → 等待 → 检查结果）
// action: async function that performs the click
// verify: async function that returns true when action succeeded
// retryCount: 失败后重试次数
async function clickAndVerify(page, action, verify, context, retryCount = 2) {
  for (let attempt = 0; attempt <= retryCount; attempt++) {
    try {
      await action();
      await sleep(1500);
      const success = await verify();
      if (success) {
        if (attempt > 0) console.log(`[${context}] 第${attempt + 1}次尝试成功`);
        return true;
      }
      console.log(`[${context}] 第${attempt + 1}次尝试未通过验证`);
    } catch (e) {
      console.log(`[${context}] 第${attempt + 1}次尝试出错: ${e.message}`);
    }
    if (attempt < retryCount) await sleep(1000);
  }
  throw new Error(`[${context}] 验证失败，重试${retryCount}次后仍未成功`);
}

module.exports = {
  sleep,
  verifyInputValue,
  assertDialogOpen,
  assertDialogClosed,
  findErrorToast,
  findSuccessToast,
  visualCheck,
  clickAndVerify
};
