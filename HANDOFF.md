# TK Autopilot — 交接文档

本文档用于 Claude 交接。新会话读完这个文件后就能理解**项目状态**、**当前正在调试的功能**、**踩过的坑和约定**。

---

## 1. 项目概览

**TK Autopilot** 是一个本地 Node.js 工具，自动化从 1688 选品到 TikTok 小店上品的流程。

### 技术栈
- **后端**：Express + Node.js
- **浏览器自动化**：Playwright (playwright-extra + puppeteer-extra-plugin-stealth)
- **AI**：Qwen-VL（视觉评分 + 视觉检查 + 店铺名清理）
- **前端**：原生 JS SPA + GitHub-flavored tabs
- **数据库**：SQLite (better-sqlite3)
- **代理**：所有流量走 `http://127.0.0.1:7897`

### 项目结构（关键文件）
```
tk-autopilot/
├── server.js                          # 入口，启动 Express 服务
├── config/default.json                # 配置：代理端口、Qwen API key
├── src/
│   ├── api/routes.js                  # 所有 API 路由（1348 行）
│   ├── ai/
│   │   ├── vision.js                  # Qwen-VL 商品图评分
│   │   ├── filter.js                  # 规则过滤
│   │   ├── pricing.js                 # 定价计算
│   │   └── aestheticLearning.js       # 审美画像学习
│   ├── platforms/
│   │   ├── alibaba1688/               # 1688 平台（浏览器+搜索+采集）
│   │   └── miaoshou/                  # 妙手 ERP 平台
│   │       ├── browserManager.js      # 持久化浏览器上下文
│   │       ├── hotProducts.js         # 热销榜抓取
│   │       ├── findSimilar.js         # 找同款
│   │       ├── collect.js             # 采集到妙手
│   │       ├── listing.js             # ★ 上品自动化（2445 行，当前重点）
│   │       └── verifyHelpers.js       # ★ 验证工具 + Qwen-VL 视觉检查
│   ├── shared/progressManager.js      # 进度管理器（内存）
│   └── db/database.js                 # SQLite 初始化
├── public/
│   ├── index.html
│   └── js/app.js                      # 前端 SPA（2069 行）
└── HANDOFF.md                         # 本文件
```

### 启动方式
```bash
cd ~/Desktop/tk-autopilot
node server.js
# 打开 http://localhost:3000
```

**妙手浏览器用户数据目录**：`~/.tk-autopilot-miaoshou-data`（持久化，保留登录 cookies）

---

## 2. 当前正在调试的功能：妙手自动上品

### 功能目标

用户在采集箱中选中一个已采集的商品，点"开始上品"按钮，后端用 Playwright 驱动浏览器**完整走完 12 个步骤**，把商品上架到所有店铺并发布。

### 完整流程（基于用户手动操作文档 + 代码实现）

| 步骤 | 操作 | 状态 |
|------|------|------|
| 1 | **选择店铺**（采集箱列表页）—— 选中商品 → 点顶部"选择店铺" → 弹窗里点"全选" checkbox → 确定 → 处理"未保存修改"警告（点"关闭"或"确认离开"） → 等待预发布类目自动填充（"系统自动匹配中" → 具体类目，马/MY 由红变绿） | 已修多次 |
| 2 | **打开编辑** —— 点"编辑"按钮 → 等待编辑面板（jx-dialog）渲染完成 → **关闭广告弹窗**（如果右上角有广告弹窗，点"×"关闭） | 工作 |
| 3 | **清理标题/描述** —— 基本信息 Tab → 读取标题 → Qwen AI 清理店铺名 → 重填 → TinyMCE iframe 里清理描述文字 | 工作（被动跳过如果 AI 说不需要清理） |
| 4 | **销售属性 Tab — 检查 SKU 文字** —— 检查各规格项文字是否超过 50 字符，超过需删减（妙手采集的一般没问题） | 未实现（低优先级） |
| 5a | **销售属性 Tab — 定价** —— 点"本地展示价"列头"批量"按钮 → 弹窗里点"使用公式"左边圆圈(radio) → 在"本地展示价"右边第一个框填 1.8 → 点"保留 2 位小数"左边圆圈(radio) → 确定 | 5a 刚修（radio 模式） |
| 5b | **销售属性 Tab — 库存** —— 点"库存"列头"批量" → 弹窗里在"统一将库存设置为"右边框填 99 → 确定 | 已知工作 |
| 6 | **产品图片 Logo 消除**（第二期）—— 详见下方"Logo 消除完整流程" | 跳过 |
| 7 | **物流信息** —— 重量单位必须是 **g**（点单位切换选 G）→ 填重量数值 → 填长宽高 → **检查 COD（货到付款）开关必须是绿色开启状态** | 刚修，COD 检查待实现 |
| 8 | **多国家售卖 Tab**（当前店铺）—— 开启所有"是否开启售卖"按钮(1-3个) → 每行国家点"编辑" → 弹窗内：检查仓库列(空则批量设仓库) → 批量设库存 99 → 确认 → 关闭成功提示 | 已修 |
| 9 | **保存并同步到其他店铺** —— 点按钮 → 同步产品信息弹窗 → 确认两个"全选"checkbox 都勾选 → 确定 | 已修 |
| 10 | **切换其他店铺设多国家售卖** —— 按顺序点击每个店铺 → 滑到最下方 → 做与步骤 8 相同的多国家售卖操作 → 点"保存修改"（不是"保存并同步"） → 所有店铺完成后点"×"关闭编辑面板 | 已修 |
| 11 | **关闭编辑面板** —— 点右上角"×"或 footer 的"取消" → 处理"未保存修改"警告 → 自动跳回 TK 采集箱 | 已修 |
| 12 | **批量发布** —— 选中已编辑商品 → 点"批量发布" → 弹窗点"**确认发布**" → 结果提示点"关闭" → Qwen-VL 视觉检查 | 已修 |

### Logo 消除完整流程（第二期，当前跳过）

流程文档中详细记录了三处需要检查 logo 的地方：

**A. 产品描述图片**
1. 滑到产品描述区域 → 点"批量翻译/处理图片" → 弹窗显示所有图片
2. 先点"全选"取消所有选中 → 再逐个选中有 logo 的图片
3. 点"消除水印" → 弹窗中勾选"去除 logo" → 点"开始消除 1积分/张"
4. ⚠️ 检查积分余额，如果为 0 需要提醒用户"妙手图片积分已用完"
5. 等待处理 → "消除结果预览"弹窗 → 检查是否成功消除
6. 成功：点"确认并保存" → 回到批量弹窗 → 点"保存"
7. 失败：下载有 logo 图片 → AI 自动检测 logo 位置并裁切消除 → 删除原图 → 上传干净图片

**B. SKU 图片**（销售属性区域）
- 同 A 的消除水印流程

**C. 产品主图**
1. 先点"选中前 9 张"左边的绿色方框取消全选 → 再选中有 logo 的图片
2. 点图片上方的"消除水印" → 同上流程
3. 完成后：鼠标悬停"选中前 9 张"出现浮窗 → 点"全选"重新选中所有图片

### 入口 API
- `POST /api/miaoshou/launch` — 启动妙手浏览器（如未启动）
- `POST /api/miaoshou/navigate-to-collection` — 导航到 TK 采集箱页面
- `POST /api/miaoshou/list-product` `{productIndex}` — 启动上品流程（异步，立即返回）
- `GET /api/listing/progress` — 查询当前进度 `{step, status, message}`

进度状态由 `progressManager.setProgress('listing', step, status, message)` 管理。前端每 **700ms** 轮询一次。

---

## 3. 踩过的坑和核心技术约定 ★★★

这部分非常重要。妙手 ERP 用 Vue + 一套自定义组件库（class 前缀 `jx-*`），和 Element UI (`el-*`) 混用。自动化过程中遇到大量坑，得出以下**硬性约定**，**违反就会出各种隐蔽 bug**：

### 约定 1：所有表单输入/提交必须用真实鼠标 + 键盘事件

**禁止**：
- `element.click()` 在 `evaluate()` 里（JS 级点击，Vue 事件处理器可能不响应）
- `setter.call(input, 'value') + dispatchEvent('input')`（可能不触发 Vue v-model）

**要求**：
- `evaluate()` 只返回**坐标**（`{x, y}`），不做点击
- 用 `page.mouse.click(x, y)` 点击
- 用 `page.keyboard.type(text, {delay: 50})` 输入
- 输入前 `page.mouse.click(inputPos)` 聚焦，再 `Ctrl+A → Delete → type`

**例外**（这些地方用 JS click 是安全的）：
- `closeAllDialogs` helper（只关提示弹窗）
- `clickTab` helper（只切 Tab）
- 简单的 checkbox 状态切换（商品选中/取消）

### 约定 2：所有坐标必须 `y > 0 && x > 0`（屏幕内）

妙手的**虚拟表格会把旧的 DOM 保留在屏幕外**（如 y=-900）。全文档 querySelector 会命中这些屏幕外元素。所以每次 `getBoundingClientRect()` 之后必须：

```javascript
if (rect.y < 0 || rect.x < 0 || rect.width < 10) continue;
```

### 约定 3：弹窗必须按独有特征识别，不能用"第一个 .el-dialog"

妙手页面里经常有 **10+ 个 `.el-dialog` 元素**同时存在（有的隐藏、有的显示）。必须用独有特征区分：

| 弹窗 | 识别方式 |
|------|---------|
| **主编辑面板** | `.jx-overlay-dialog` 内 `.jx-dialog` 且 `className` 含 `collect-box-editor-dialog-V2` 或 `base-item-edit-dialog`，尺寸 1360×860 |
| **国家编辑弹窗** | `.jx-dialog` 内部有 `.jx-tree`（店铺树）— 只有这个弹窗有 |
| **批量设置仓库弹窗** | `.jx-dialog`，`textContent.includes('批量设置仓库')`，尺寸 500×199 |
| **批量修改库存弹窗** | `.el-dialog` 或 `.jx-dialog`（通过 Vue teleport），`textContent.includes('批量修改库存')` |
| **选择店铺弹窗** | `.el-dialog` 或 `.jx-overlay-dialog`，`textContent.includes('选择店铺')`，**排除** `.collect-box-editor` 和 `.jx-tree` |

### 约定 4：`closeAllDialogs` 绝不能关主编辑面板

主编辑面板**本身是一个 `.jx-overlay-dialog`**，footer 有"取消"按钮。早期版本 `closeAllDialogs` 遍历所有 dialog 点"取消"，会把主编辑面板也关了，导致后续操作全崩。

`closeAllDialogs` 现在的跳过规则：
```javascript
// 跳过主编辑面板
if (cls.includes('collect-box-editor-dialog') || cls.includes('base-item-edit-dialog')) continue;
if (el.querySelector('.scroll-menu-nav') && el.querySelector('.collect-box-editor')) continue;
if (rect.width >= 1200 && rect.height >= 700) continue;
// 跳过国家编辑弹窗
if (el.classList.contains('jx-dialog') && el.querySelector('.jx-tree')) continue;
```

### 约定 5：radio input 在被选中前通常是 disabled

比如"批量修改库存"弹窗结构：

```
<label.jx-radio>
  <input type="radio" value="newValue">  <!-- 隐藏的真实 radio -->
  <span>统一将库存设置为</span>
  <input type="text" disabled>           <!-- 直到 radio 被选中才启用 -->
</label>
<label.jx-radio>
  <input type="radio" value="add">
  <span>增加</span>
  <input type="text" disabled>
</label>
```

**必须先 mouse.click radio 的 label**，才能聚焦相邻的 input，才能 `keyboard.type` 输入值。点 disabled 的 input → 聚焦失败 → 键盘输入落在空气里。

### 约定 6："全选" checkbox 识别必须严格

早期 bug：匹配 `text.includes('全选') || text.includes('全部')` 会错误命中 Tab 标签"全部 (0/4)"。

**正确做法**：读元素的 **own text node** 并严格相等：

```javascript
const ownText = Array.from(el.childNodes)
  .filter(n => n.nodeType === 3)    // 只要文字节点
  .map(n => n.textContent.trim())
  .join('').trim();
if (ownText !== '全选') continue;    // 严格等于
```

### 约定 7：Vue dirty check 问题

如果 input 原值就是目标值（比如库存原本就是 99），Vue 的 v-model 可能检测不到变化，"确定"按钮的 handler 可能直接 return 不保存不关弹窗。

**修法**：先输入中间值再改目标值。
```javascript
if (currentVal === '99') {
  await keyboard.type('98');
  await clear;
  await keyboard.type('99');
} else {
  await keyboard.type('99');
}
```

### 约定 8：前端轮询必须间隔 < 1s 才能看到进度

早期设 2000ms 轮询，有些步骤 1-2 秒跑完，前端直接跳到 error 不显示中间步骤。现在 **700ms** 轮询。

### 约定 9：后端开始流程前必须同步重置 progress

早期 bug：前端点"开始上品" → POST 立刻返回 → 前端开始轮询 → 但后台 `listOneProduct` 还没执行到 `progress(1, ...)` → `progressManager` 残留上次运行的 `{step:12, status:'done'}` → 前端看到 `done` → 立刻显示"✅ 已发布"然后停止轮询。

**修法**：route handler 在 `res.json()` **之前**同步执行：
```javascript
progressManager.clearProgress('listing');
progressManager.setProgress('listing', 1, 'running', '启动中...');
res.json(...);
listing.listOneProduct(page, idx).then(...);
```

### 约定 10：必须验证操作生效，不能 fire-and-forget

每个操作后必须读回状态确认生效，失败就抛错（或软记录）。对应的 helpers 在 `verifyHelpers.js`：

- `verifyInputValue(page, fnOrSelector, expected, context)` — 读回 input 的 value
- `assertDialogOpen(page, titleKeyword, context)` — 验证弹窗已打开
- `assertDialogClosed(page, titleKeyword, context)` — 验证弹窗已关闭
- `findErrorToast(page)` — 读 `.el-message--error` 错误提示
- `findSuccessToast(page)` — 读 `.el-message--success` 成功提示
- `visualCheck(page, screenshotPath, question)` — Qwen-VL 看截图回答 `{ok, issues}`
- `clickAndVerify(action, verify, retryCount)` — action → verify → 失败重试

### 约定 11：动态字段必须"每次用之前重新定位"

妙手的弹窗经常在 radio 切换后 DOM 重新渲染（新字段出现、旧字段消失）。之前算的坐标会过期。**每次操作前都要重新 evaluate 获取最新坐标**。

示例（步骤 5a 点"使用公式"radio 后必须重新定位"倍数"输入框）：
```javascript
await page.mouse.click(formulaRadioPos.x, formulaRadioPos.y);
await sleep(500);
// 这里不能用之前缓存的 priceForm.multiInputPos！
const multiAfter = await page.evaluate(() => { ... });  // 重新定位
await page.mouse.click(multiAfter.x, multiAfter.y);
```

### 约定 12：等待异步状态必须用"稳定性检查"

妙手后台处理经常是异步的（选店铺后自动匹配类目要几秒，保存后要刷新表格等）。**不能固定 sleep**，必须轮询 + 判断稳定：

示例（步骤 1.6 等待"预发布类目"加载完成）：
```javascript
// 条件必须全满足，且连续 2 次轮询一致才算就绪：
//   A. 行文字不含加载关键词（加载中/处理中/匹配中/...）
//   B. 行文字与上次轮询一致（稳定 = 不再更新）
//   C. "编辑"按钮可见且未禁用
//   D. 无 loading 图标
// 最多等 60s
```

### 约定 13：处理"还没保存修改"警告

选完店铺点确定后，系统会弹**二次确认警告**："还没保存修改，离开后将不会保存修改"。必须检测并点"**确认离开**"。

处理代码在步骤 1.4.1（循环 3 次处理嵌套警告）：
```javascript
const priority = ['确认离开', '离开', '放弃修改', '放弃', '确定', 'OK'];
// 按优先级找按钮坐标点击
```

---

## 4. 当前已知问题 / 待验证的地方

按优先级：

1. **步骤 5a 本地展示价**（最新修复）
   - ⚠️ 用户最新反馈：这步没有实际操作 → 我刚改成 **radio 模式**（之前错写成下拉）
   - 待验证：真实跑一次看是否生效

2. **步骤 5b 库存**
   - 已加 radio-click + 读回验证，理论上可靠
   - 但 Vue v-model 响应不稳定，可能需要 setter 兜底（已加）

3. **步骤 10 其他店铺循环**
   - 这步会循环 N 个店铺，每个店铺内又走完整的国家设置流程
   - 一个店铺可能 20-30 秒 → 13 个店铺需要 5-6 分钟，不要误以为是"卡住"
   - 需要关注每次循环后是否正确保存

4. **前端进度同步**
   - 轮询 700ms，大部分步骤能捕捉到
   - 但步骤 3-6 如果真的很快（< 700ms），前端可能跳过中间步骤

5. **设置包裹信息时重量单位**（用户明确要求）
   - 必须先检查当前单位 —— 如果是 kg，切换到 g
   - 已实现，但要验证检测逻辑是否正确

6. **COD（货到付款）开关检查**（流程文档新发现）
   - 步骤 7 物流信息填完后，需检查 COD 开关是否为绿色开启状态
   - 如果未开启需要点击打开
   - 当前代码未实现此检查

7. **广告弹窗处理**（流程文档新发现）
   - 步骤 2 进入编辑页面后，右上角可能出现广告弹窗
   - 需要点"×"关闭，否则遮挡操作
   - 当前代码可能未处理此情况

8. **发布按钮文字确认**
   - 流程文档写的是"确认发布"，HANDOFF 之前写的是"提交发布"
   - 需要实际验证按钮真实文字

9. **步骤 10 关闭编辑面板**
   - 流程文档明确：所有店铺操作完后点右上角"×"关闭
   - 当前代码用的是 footer "取消"按钮，两者都可以但需确认行为一致

---

## 5. 会话历史中的关键洞察

以下是在调试过程中发现的**非显而易见**的知识点：

### 5.1 "为什么之前能输入，现在不能"的谜团
同一个弹窗在不同前置条件下 DOM 结构不一样：
- **简单情况**：弹窗只有 1 个普通 input，`mouse.click + keyboard.type` 能成功
- **复杂情况**：弹窗有 3 个 radio + 配对 input，input 默认 disabled，必须先点 radio 激活
- 早期代码只适配了简单情况

### 5.2 为什么每次跑上品都提示"还没保存修改"
两个可能原因：
1. 前一次运行的残留状态（妙手后台记住了"商品 X 有未保存的修改"）
2. 店铺选择本身改了商品关联，系统把它当"未保存修改"

不管哪种，都要点"确认离开"放弃。

### 5.3 "预发布类目"加载中状态
选完店铺后，商品行会先显示"加载中..."/"匹配中..."，几秒后才显示真实类目。在这之前点"编辑"会进入空白编辑面板，后续步骤全失败。必须等待。

### 5.4 closeAllDialogs 会意外关掉主面板
主编辑面板本身是一个 `jx-overlay-dialog > jx-dialog`，footer 也有"取消"按钮。原始 `closeAllDialogs` 遍历所有 dialog 点"取消"就会把主面板关了 → 后续步骤找不到面板内容 → 看起来像"跳出编辑页面"。

### 5.5 "批量修改库存"弹窗是 Vue teleport 到 body 的
不在"国家编辑弹窗"内部，而是独立的 `body > .el-dialog__wrapper > .el-dialog`。用 DOM 遍历时要按标题匹配找到它。

### 5.6 dialogs 被滚动到屏幕外
销售属性 Tab 切到多国家 Tab 后，销售属性 Tab 的 SKU 表格 DOM 仍在页面上，只是被 translate 到 `y=-900` 附近。全文档 querySelector 会找到这些元素，点击坐标是负数 → 点击空气。**必须加 `rect.y > 0` 过滤**。

### 5.7 店铺选择弹窗里不是 checkbox 是卡片
早期假设是一堆 checkbox，实际每个店铺是个可点击的卡片。**但用户明确要求**：只点一次顶部的"全选" checkbox（文字严格等于"全选"，不是 Tab 标签"全部 (N/M)"），不要逐个点。

### 5.8 步骤 8 国家编辑弹窗的仓库检查逻辑
流程文档明确：进入国家编辑弹窗后，**先检查仓库列是否有内容**：
- **有内容** → 跳过仓库设置，直接设库存
- **无内容** → 点仓库右边的"批量" → 弹窗里下拉选择仓库 → 确认 → 回到编辑弹窗后再设库存
这意味着仓库设置不是每次都需要做，要根据当前状态判断。

### 5.9 步骤 5a 是 radio 不是下拉
**"修改方式"和"保留小数"都是 radio 按钮组**，不是下拉框。用户明确描述："点击使用公式前的圆圈 → 输入倍数 → 点保留小数第二个圆圈（2 位）→ 确定"。

### 5.10 步骤 10 结束后的关闭方式
流程文档明确：所有其他店铺操作完后，点编辑面板**右上角"×"**关闭 → 自动跳回 TK 采集箱。之前代码用 footer "取消"按钮也可以，但流程文档用的是"×"。

### 5.11 步骤 12 按钮文字是"确认发布"
流程文档写的是"确认发布"，不是之前 HANDOFF 里写的"提交发布"。需要验证实际 DOM 中的按钮文字。

---

## 6. 调试工具和日志

### 调试截图
每个关键步骤都会截图到项目根目录：
- `debug-listing-step1-1-before.png` ～ `step1-final.png`
- `debug-listing-step2-final.png`
- `debug-listing-step5a-1-price-popup.png` / `5a-2-price-filled.png`
- `debug-listing-step5b-1-stock-popup.png` / `5b-2-stock-filled.png`
- `debug-listing-step7.png` / `step8-final.png` / ...
- `debug-listing-country-0-0-open.png` ～ `country-0-6-saved.png`（国家编辑循环每步）
- `debug-listing-step12-2-result.png`

**.gitignore** 已忽略 `debug-*.png`，不入库。

### 日志约定
每个步骤都用 `[上品] N.M ...` 格式。关键点加 `✓` 或警告。

示例：
```
[上品] 步骤1: 选择店铺
[上品] 1.1 商品checkbox: {"ok":true}
[上品] 1.1 验证: 商品已选中 ✓
[上品] 1.2 选择店铺按钮定位: {x:360,y:267,disabled:false}
[验证] 步骤1-选择店铺弹窗: 弹窗已打开 cls="jx-overlay-dialog" y=0
[上品] 1.3 全选checkbox定位: {ok:true,pos:{x:...,y:...,checked:false}}
[上品] 1.3 已点击全选
[上品] 1.3 验证: {tabCounter:"全部 (4/4)",selectedNum:4}
[上品] 1.4 确定按钮: {x:1150,y:583}
[上品] 1.4.1 检测到"未保存修改"警告, 点击: 确认离开
[上品] 1.6 等待产品就绪（预发布类目加载完成）...
[上品] 1.6 [2s] 等待... loadingText=true stable=false btnOk=false
[上品] 1.6 [8s] 等待... loadingText=false stable=true btnOk=true noIcon=true
[上品] 1.6 产品已就绪: Gelang Tangan...项链...
[上品] 步骤1 ✓ 完成
```

### Qwen-VL 视觉检查
在关键步骤后截图发给 Qwen，问：
- 页面上是否有红色错误弹窗？
- 是否有未完成的必填项？
- 发布弹窗是否显示成功？

返回 `{ok: true/false, issues: [...]}`，**非阻塞**（失败不中断流程）。

---

## 7. 运行自检清单（交接时用）

执行 `cd ~/Desktop/tk-autopilot` 然后：

```bash
# 1. 确认最新 commit
git log --oneline -10

# 2. 检查服务器能启动
node server.js &
sleep 3 && curl -s http://localhost:3000/api/health

# 3. 检查关键 API
curl -s http://localhost:3000/api/listing/progress

# 4. 前端访问 http://localhost:3000 → 切到"上品中心" Tab → 看到"妙手上品"面板
# 5. 手动启动妙手浏览器：点"打开妙手采集箱" → 手动登录（首次）
```

---

## 8. 给下一个 Claude 的建议

### 最重要的几条

1. **所有点击/输入改动前**，先 `grep -n "setter.call\|\.click();" src/platforms/miaoshou/listing.js`，看看有没有残留的老模式
2. **改完别只跑单元测试**，必须在真实浏览器里跑一遍，看 `tail -f /tmp/tk-server.log | grep 上品` 的日志
3. **不要相信"之前能工作"**，每次都要读日志确认
4. **问用户之前先查日志**，用户的描述可能因为没看日志而不准确
5. **截图是最可靠的真相来源**，直接 `Read` debug-*.png 看实际页面状态

### 用户沟通风格

- 用户希望 Claude **直接修复问题而不是问**
- 用户会纠正不准确的分析，**欢迎被挑战**
- 当用户说"某步没做"时，**先查日志确认是真没做还是在做但没生效**
- 截图是最好的争议解决工具

### 常见误区

- ❌ "改个 setter 应该就行了"—— Vue v-model 问题可能需要 radio 激活 + keyboard.type
- ❌ "sleep 几秒就行"—— 必须用稳定性轮询
- ❌ "第一个 .el-dialog 就是要的那个"—— 10+ 个 dialog 同时存在，必须按特征识别
- ❌ "文字 includes 全选就行"—— 会命中 Tab 标签"全部"，必须 ownText 严格相等
- ❌ "evaluate 里 click 更方便"—— Vue 可能不响应，必须 mouse.click 坐标

---

## 9. 最近 30 个 commit 简要

```
eee5b1f fix: step 5a uses radio buttons, not dropdowns
e70c657 refactor: replace remaining el.click()/setter with real mouse/keyboard
776074e fix: step 7 logistics — verify unit is G before setting weight value
cf08dea fix: handle "还没保存修改" warning after shop select
e24f96a fix: step 1.3 click only the 全选 checkbox, not individual shop cards
86dd18e fix: step 5a/5b actually perform the required operations
279155b fix: click radio before filling stock input; verify read-back
d25fa06 fix: stricter readiness check for step 1.6 (category loading state)
63746b9 fix: wait for category auto-fill after shop selection + tolerant step 8
3cb51df fix: step 1.3 click shop cards individually instead of looking for checkbox
8892082 feat: fail-fast verification + visual AI checks at every critical step
a225940 fix: stock dialog stuck when value already equals 99
d02b6c1 fix: use real mouse/keyboard events for stock dialog to trigger Vue v-model
16d4e52 fix: reset progress state synchronously before starting listing task
5974f3f fix: closeAllDialogs must not close the main editing panel
f3a4fa9 fix: complete steps 9-12 flow (sync, other shops, close, publish)
21f95f7 fix: 3-step flow for country stock (warehouse → stock → save)
1c04e41 fix: scope country stock search to jx-dialog with jx-tree (plan B)
408e99e fix: find stock batch dialog via el-dialog__wrapper (Vue teleport)
129bc53 fix: robust country stock batch button detection
509a9d9 fix: country stock setting and error detection in listing flow
e256c88 fix: use correct row selector for virtual scroller in listing step 1
300984e feat: add miaoshou listing automation (single product full-auto listing flow)
```

---

## 10. 关键配置与规范表

### 品类重量尺寸对照表（写死在 `listing.js` `CATEGORY_SPECS`）

| 品类 | 重量 (g) | 长×宽×高 (cm) |
|------|---------|---------------|
| 手镯/手链/耳环/项链/戒指/钥匙扣 | 80 | 12×15×2 |
| 发饰 | 120 | 12×15×2 |
| 发箍 | 150 | 25×25×5 |
| 假发 | 200 | 15×15×5 |
| 帽子 | 200 | 25×30×15 |
| 手表 | 200 | 12×12×10 |
| 围巾 | 200 | 25×30×3 |
| default | 80 | 12×15×2 |

通过商品标题关键词匹配。

### 定价公式
- 本地展示价 = 基础价 × **1.8**，保留 **2 位小数**

### 库存
- 所有 SKU 统一库存 = **99**

---

**文档结束。**

下一次 Claude 读完这个文档应该能立刻接上工作，不需要用户重新解释项目背景。
