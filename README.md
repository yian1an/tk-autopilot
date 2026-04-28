# TK Autopilot — TikTok Shop 智能选品上品自动化系统

> ⚠️ **本项目为私有项目，仅供受邀协作者使用。** 详见 [LICENSE](./LICENSE)。
> 禁止再分发、商用或公开传播；仅授权给作者通过 GitHub 邀请的协作者本人使用。

> 给完全不懂编程的卖家用的"懒人选品上品工具"。装好之后，从 1688 找货、AI 打分、过审、消水印、上架到 TikTok Shop，能一条龙跑完。

![主界面四个 Tab 总览](docs/screenshots/01-overview.png)

---

## 📖 目录

- [TK Autopilot 是什么](#tk-autopilot-是什么)
- [你需要准备什么](#你需要准备什么)
- [安装步骤 — Mac 用户](#安装步骤--mac-用户)
- [安装步骤 — Windows 用户](#安装步骤--windows-用户)
- [使用教程](#使用教程)
- [常见问题](#常见问题)
- [高级配置](#高级配置)
- [反馈和支持](#反馈和支持)

---

## TK Autopilot 是什么

如果你是 TikTok Shop 卖家，每天可能要做这些事：
- 在 1688 上找好卖的货
- 一个个看商品图判断要不要进
- 把商品搬到妙手 ERP 后台
- 上架时手工填重量、尺寸、定价、库存、消水印……

**TK Autopilot 把以上全部自动化。** 你只需要：
1. 设好规则（价格区间 / 加价倍率 / 库存数量等）
2. 点"开始抓取"看 AI 推荐的商品
3. 点"通过"或"跳过"，AI 会越来越懂你的审美
4. 点"一键上品"，剩下的它自己跑

### 主要功能

| 功能 | 干啥的 |
|------|------|
| 🔍 **智能选品** | 从妙手热销榜或 1688 抓商品，AI 视觉打分推荐 |
| 🎨 **AI 审美学习** | 你点过 / 跳过的商品越多，AI 越懂你喜欢什么风格 |
| 📋 **审核面板** | 一张张刷商品卡，左划跳过、右划通过 |
| 🚀 **一键上品** | 12 个步骤全自动：选店 → 清标题 → 消水印 → 定价 → 库存 → 物流 → 多国家售卖 → 发布 |
| 🖼️ **消除水印** | 自动调用妙手智能消除（去 logo / 去文字 / 去水印） |
| 🌍 **多市场支持** | 16 个 TikTok Shop 国家（美 / 日 / 越 / 泰 / 菲 / 马 / 印尼 / 英 / 新 / 德 / 法 / 意 / 西 / 墨 / 巴 / 沙）|
| ⚙️ **可配置参数** | 价格倍率、库存、品类规格、水印选项全在前端调 |
| 🌓 **明暗主题** | 系统跟随 / 手动切换 |

![演示 GIF — 一键上品 12 步骤完整跑完](docs/screenshots/02-demo.gif)

---

## 你需要准备什么

开始之前，先确认你有这 5 样东西。

### 1️⃣ 一台电脑

- **Mac**：macOS 12 (Monterey) 或更新
- **Windows**：Windows 10 或 11

不需要很高配置，普通办公本就够。最好有 8GB 内存以上（开浏览器自动化时占内存）。

### 2️⃣ 妙手 ERP 账号

[妙手 ERP 官网](https://www.91miaoshou.com/) 注册账号，**且已经绑定了你的 TikTok Shop 店铺**。

特别提醒：
- 妙手有一项叫 **"智能消除积分"** 用来消水印 / logo，**1 张图扣 1 积分**。建议你账号里至少有 100 积分起步，免得跑到一半积分用完。
- 充值入口在妙手后台个人中心。

### 3️⃣ 1688 账号（采集货源用）

[1688 注册](https://login.1688.com/)，这个一般你都有。免费账号就够。

### 4️⃣ Qwen API Key（必填，免费申请）

Qwen 是阿里的大模型，TK Autopilot 用它来：
- 给商品图打分（视觉评估）
- 检测两张图是不是同一款（找同款）
- 清理商品标题里的店铺名

**申请链接**：https://bailian.console.aliyun.com/cn-beijing?tab=model#/api-key

申请流程见后面安装步骤的"配置 API Key"那一步。**完全免费**，新注册有几百万 token 额度，普通卖家用一两个月不会用完。

### 5️⃣ 网络代理（可选，看你在哪）

- **国内用户**：访问 1688 / 妙手不需要代理；但访问 TikTok Shop 后台 / 看 TikTok 视频可能需要。**如果你已经有"科学上网"工具**（Clash / V2Ray 等），把它打开，本工具会自动检测代理端口。
- **境外用户**：访问 1688 / 妙手反而可能需要"中国节点"代理。
- **不知道要不要代理？** 先不配，跑起来再说。如果浏览器里 1688 / 妙手打不开就回来配代理。

---

## 安装步骤 — Mac 用户

> 全程大概 20 分钟。每一步出问题先看 [常见问题](#常见问题)。

### 第 1 步：安装 Node.js

Node.js 是让本工具能跑的"运行环境"，你不需要懂它干啥，装好就行。

1. 打开浏览器访问 https://nodejs.org/
2. 点页面中间那个绿色的 **"LTS"** 按钮（不是右边那个 Current）下载安装包
3. 双击下载的 `.pkg` 文件，一路点"继续"→"同意"→"安装"
4. 安装完毕后，**打开终端**（Terminal）：
   - 按 `Cmd + 空格` 打开 Spotlight
   - 输入 `终端`（或 `Terminal`）回车
   - 黑色窗口弹出来就对了
5. 在终端里输入这行确认安装成功：
   ```bash
   node -v
   ```
   按回车。如果显示像 `v20.10.0` 这样的版本号就 OK。

![Mac 终端 node -v 显示版本号](docs/screenshots/03-mac-node-version.png)

> ❓ 如果提示 `command not found: node` —— 重启终端再试一次。

### 第 2 步：确认装了 Google Chrome

本工具需要 Chrome 浏览器（不是 Safari）来自动化操作 1688 / 妙手。

如果你电脑里已经有 Chrome，跳过这步。

否则去 https://www.google.cn/chrome/ 下载安装。

### 第 3 步：下载 TK Autopilot 代码

打开终端，**一行一行**输入下面的命令（每行回车后等它跑完再输下一行）：

```bash
cd ~/Desktop
```

```bash
git clone https://github.com/anzong/tk-autopilot.git
```

> ⚠️ 把上面的 `anzong/tk-autopilot` 替换成你拿到的实际仓库地址（开发者会告诉你）。

```bash
cd tk-autopilot
```

```bash
npm install
```

最后这条 `npm install` 会下载本工具用到的所有"零件"，**需要等 5-10 分钟**，期间会刷一大堆字，正常现象，等就好了。

![Mac 终端 npm install 跑完](docs/screenshots/04-mac-npm-install.png)

> ❓ 如果 `git clone` 提示 `command not found: git`，先安装 git：在终端运行 `xcode-select --install`，弹窗里点安装，等装完再回来跑 `git clone`。

### 第 4 步：申请 Qwen API Key

1. 浏览器打开 https://bailian.console.aliyun.com/cn-beijing?tab=model#/api-key
2. 用阿里云/淘宝账号登录（如果没有就注册一个）
3. 点 **"创建我的 API-KEY"** 按钮

![阿里云 DashScope 后台的"创建 API-KEY"按钮](docs/screenshots/05-qwen-create-key.png)

4. 弹窗里直接点"确认"
5. 创建完成后，列表里会出现一个新的 Key，**点"查看"展开，把那串以 `sk-` 开头的字符串复制下来**

![Key 创建完成后点查看展开 sk- 字符串](docs/screenshots/06-qwen-key-revealed.png)

> ⚠️ 这串 Key 只会完整展示一次，**复制好保存到一个安全的地方**（比如电脑备忘录）。丢了只能重新申请。

### 第 5 步：配置 .env 文件

在终端继续输入（确保你还在 `tk-autopilot` 文件夹里）：

```bash
cp .env.example .env
```

这把模板文件复制成了真正的配置文件 `.env`。

接着用文本编辑打开它：

```bash
open -e .env
```

会弹出一个文本编辑窗口，你会看到这样的内容：

```env
QWEN_API_KEY=sk-your-qwen-api-key-here
# HTTP_PROXY=http://127.0.0.1:7897
# HTTPS_PROXY=http://127.0.0.1:7897
```

要做的事：

#### ✏️ 把 `sk-your-qwen-api-key-here` 替换成你刚刚复制的真实 Key

改成（举例）：
```env
QWEN_API_KEY=sk-abc123def456...
```

#### ✏️ 如果需要代理，**删掉前两行的 `#`**

国内开了 Clash 之类的代理工具的用户：
```env
HTTP_PROXY=http://127.0.0.1:7897
HTTPS_PROXY=http://127.0.0.1:7897
```

> ⚠️ 端口号 `7897` 是 Clash 默认端口，如果你用别的代理软件，端口可能不一样。打开你的代理软件设置看实际端口（常见的有 7890 / 1087 / 8080 等），改一下。

#### 💾 保存

按 `Cmd + S` 保存，关掉编辑窗口。

![编辑后的 .env 文件内容](docs/screenshots/07-env-edited.png)

### 第 6 步：启动服务

回到终端（确保你在 `tk-autopilot` 文件夹里），输入：

```bash
node server.js
```

如果一切顺利，你会看到类似这样的输出：

```
[找同款] 服务启动，isFindingSimilar 重置为 false
[类目] 已从 JSON 加载 62 个品类名
TK Autopilot 服务已启动: http://localhost:3000
```

![终端启动成功的输出](docs/screenshots/08-server-started.png)

**保留这个终端窗口不要关闭**，关了服务就停了。

打开浏览器（Chrome / Safari 都行），地址栏输入：

```
http://localhost:3000
```

按回车，看到 TK Autopilot 主界面就大功告成了！

![浏览器打开 localhost:3000 看到的主界面](docs/screenshots/09-browser-loaded.png)

---

## 安装步骤 — Windows 用户

> 跟 Mac 差不多，命令稍有不同。全程大概 25 分钟。

### 第 1 步：安装 Node.js

1. 浏览器访问 https://nodejs.org/
2. 点 **"LTS"** 绿色大按钮下载 Windows 安装包（`.msi` 后缀）
3. 双击下载的文件，一路点 **"Next"** → 接受协议 → **"Install"**
4. 装完之后，**打开 PowerShell**：
   - 按 `Win + X`，选 **"Windows PowerShell"** 或 **"终端"**
   - 蓝色 / 黑色窗口弹出来就对
5. 在 PowerShell 里输入：
   ```powershell
   node -v
   ```
   显示像 `v20.10.0` 的版本号就 OK。

![Windows PowerShell node -v 输出](docs/screenshots/10-win-node-version.png)

### 第 2 步：确认装了 Google Chrome

如果没装，去 https://www.google.cn/chrome/ 下载装上。

**注意 Chrome 安装位置**：默认会装到 `C:\Program Files\Google\Chrome\Application\chrome.exe`，本工具会自动找。如果你装到了别的地方（比如 D 盘），后面 [常见问题](#常见问题) 有怎么处理。

### 第 3 步：下载 TK Autopilot 代码

PowerShell 里**一行一行**输入：

```powershell
cd $HOME\Desktop
```

```powershell
git clone https://github.com/anzong/tk-autopilot.git
```

> ⚠️ 同 Mac，把 `anzong/tk-autopilot` 替换成实际地址。

```powershell
cd tk-autopilot
```

```powershell
npm install
```

最后这条要等 5-10 分钟。

![Windows PowerShell 跑完 npm install](docs/screenshots/11-win-npm-install.png)

> ❓ 如果 `git clone` 提示 `git 不是内部或外部命令` —— 先去 https://git-scm.com/download/win 下载 Git for Windows，一路 Next 装好，**关掉 PowerShell 重新打开**再跑 `git clone`。

### 第 4 步：申请 Qwen API Key

跟 Mac 完全一样，看 [Mac 版第 4 步](#第-4-步申请-qwen-api-key)。

### 第 5 步：配置 .env 文件

PowerShell 里输入：

```powershell
copy .env.example .env
```

```powershell
notepad .env
```

记事本会弹出来，把 `QWEN_API_KEY=sk-your-qwen-api-key-here` 改成你的真实 Key。

如果需要代理，把 `#HTTP_PROXY=...` 和 `#HTTPS_PROXY=...` 前面的 `#` 删掉。

按 `Ctrl + S` 保存，关掉记事本。

![Windows 记事本编辑 .env](docs/screenshots/12-win-notepad-env.png)

### 第 6 步：启动服务

PowerShell 里输入：

```powershell
node server.js
```

看到 `TK Autopilot 服务已启动: http://localhost:3000` 就成功了。

打开 Chrome，访问 `http://localhost:3000`。

> ⚠️ Windows 用户可能会弹"防火墙"提示，点"允许访问"。

---

## 使用教程

> 启动服务后，浏览器访问 `http://localhost:3000`，按下面的步骤来。

### 第一次使用：登录妙手和 1688

打开界面右上角能看到三个圆点状态徽章：**视觉 AI / 1688 / 妙手**。

![右上角三个状态徽章（未连接红点）](docs/screenshots/13-status-badges-disconnected.png)

第一次用都是红点（未连接）。一个个点击：

1. **点击 "1688"** → 弹出一个 Chrome 窗口 → 在里面输入 1688 账号密码登录
2. **点击 "妙手"** → 弹出另一个 Chrome 窗口 → 登录妙手 ERP

登录后状态徽章变绿。**登录信息会保存在本地**，下次重启工具不用重登。

![登录后变绿的状态徽章](docs/screenshots/14-status-badges-connected.png)

> 这里弹出来的是真实 Chrome，不是工具内嵌的。你能正常输入验证码、看到滑块，妙手有时还会要求看短信验证码，照常处理就行。

---

### 智能选品 Tab — 找货

![智能选品 Tab 全貌](docs/screenshots/15-discover-tab.png)

#### 妙手热销 Mode（推荐新手）

1. 顶部切到 **"妙手热销"** Tab
2. 设置筛选条件：
   - **站点**：你卖货的国家（默认马来西亚）
   - **品类**：你的品类（默认时尚配件）
   - **榜单 / 时间 / 数量**：默认配置就行
3. 点底部悬浮的 **"开始抓取"** 按钮
4. 等 1-3 分钟，AI 会逐个商品打分

抓完之后下方列出商品，每张卡有 AI 评分（85+ 高分商品会有彩色标记）。

#### 1688 搜索 Mode

切到 **"1688 搜索"**，输入关键词（比如 "戒指"），点 **"采集"**。

工具会从 1688 抓商品列表 + AI 打分。

---

### 审核面板 Tab — 训练 AI 审美

![审核面板 Tab](docs/screenshots/16-review-tab.png)

抓回来的商品在审核面板里一张张展示。

- 点 **"通过"** = 我喜欢这款
- 点 **"跳过"** = 我不喜欢

> 💡 累计 10 条以上之后，AI 会给你生成一张 "审美画像"（比如"喜欢简约风、回避欧美夸张款"），后续抓商品时会优先推荐符合你审美的。

刷得越多 AI 越懂你。

---

### 上品中心 Tab — 一键上架

![上品中心 Tab 全貌](docs/screenshots/17-listing-tab.png)

通过审核的商品会自动堆到这里。

#### 设置上品参数

页面上方有一个折叠的 **"参数设置"**，点开：
- **价格倍率**：默认 1.8（成本 × 1.8 = 售价）。改成 2 或 2.5 更高利润
- **库存数量**：默认 99
- **消除水印选项**：勾选要去除的（去除水印 / 去除 logo / 去除文字）
- **产品描述默认文字**：商品描述空白时自动填入的英文模板

![上品中心参数设置面板展开](docs/screenshots/18-listing-params-expanded.png)

#### 启动上品

1. 选一个想上的商品（输入"商品行号"：1 = 第 1 个商品，2 = 第 2 个，依次类推）
2. 点单步按钮（步骤 1-12）一步步看效果，**或**勾选 "自动模式" 一键跑完
3. 工具会在妙手浏览器里自动操作：选店铺 → 编辑 → 清标题 → 定价 → 库存 → 物流 → 多国家售卖 → 保存同步 → 发布

整个流程大概 2-5 分钟（取决于店铺数量）。

> ⚠️ 上品过程中**不要关浏览器**，也不要切换浏览器窗口。让它自己跑完。

---

### 规则设置 Tab

![规则设置 Tab](docs/screenshots/19-rules-tab.png)

四个区块：

1. **选品规则配置**：价格区间、最低月销量、关键词过滤、AI 推荐阈值
2. **审美学习**：刷新审美画像 / 清除已学习数据
3. **品类重量尺寸配置**：60+ 品类的重量尺寸（已预填，物流计费用）
4. **API 配置**：当前 Key / 代理状态（只显示状态，不显示 Key 值）

---

## 常见问题

### ❌ 启动报错 "❌ 启动失败：缺少必需的环境变量 QWEN_API_KEY"

**原因**：你没配 `.env` 文件，或里面的 Key 还是 `sk-your-qwen-api-key-here` 占位符。

**怎么办**：
1. 在终端 / PowerShell 里检查：
   - Mac：`cat .env`
   - Windows：`type .env`
2. 看到 `QWEN_API_KEY=sk-...` 后面是不是真实的 Key（你从阿里云 DashScope 复制的那串）
3. 如果还是占位符，[回到第 5 步](#第-5-步配置-env-文件) 重新配
4. 改完保存，**重新跑 `node server.js`**

---

### ❌ 浏览器自动化打不开 / 报错 "Chromium not found"

**原因**：Playwright 没找到 Chrome。

**Mac 怎么办**：
1. 确认 Chrome 装在标准位置：`/Applications/Google Chrome.app/`
2. 如果不是，编辑 `.env` 加一行：
   ```env
   CHROME_PATH=/你的/Chrome.app/Contents/MacOS/Google Chrome
   ```

**Windows 怎么办**：
1. 默认路径：`C:\Program Files\Google\Chrome\Application\chrome.exe`
2. 如果你装在 D 盘，编辑 `.env` 加：
   ```env
   CHROME_PATH=D:\Chrome\Application\chrome.exe
   ```
3. **路径里有空格的话不要加引号**，直接写路径就行

改完重启服务（关掉终端 / PowerShell，重新跑 `node server.js`）。

---

### ❌ 妙手 / 1688 登录后又退出 / 反复登录

**原因 1**：浏览器用户数据目录被损坏了。

**怎么办**：
1. 关闭服务（终端按 `Ctrl + C`）
2. 删除登录缓存：
   - Mac：在终端跑 `rm -rf ~/.tk-autopilot-miaoshou-data ~/.tk-autopilot-1688-data`
   - Windows：PowerShell 跑 `Remove-Item -Recurse -Force $HOME\.tk-autopilot-miaoshou-data, $HOME\.tk-autopilot-1688-data`
3. 重启服务，重新登录

**原因 2**：妙手账号在别的地方登录了，被踢下线。

**怎么办**：检查你的妙手账号是不是在浏览器 / 别的电脑同时登着，关掉别的会话再回来。

---

### ❌ "找同款失败：找同款正在进行中..."

**原因**：上一次找同款异常中断，全局锁没释放。

**怎么办**：在浏览器里访问这个 URL（不是页面，直接调 API）：
```
http://localhost:3000/api/reset-find-lock
```

或者重启服务。

---

### ❌ 国内访问 Qwen API 报错 / 超时

Qwen 是阿里的服务，**国内用户应该直连即可**。如果你开了代理，反而访问不了。

**怎么办**：
1. 编辑 `.env`
2. 把 `HTTP_PROXY` 和 `HTTPS_PROXY` 两行**前面加上 `#`** 注释掉：
   ```env
   # HTTP_PROXY=http://127.0.0.1:7897
   # HTTPS_PROXY=http://127.0.0.1:7897
   ```
3. 保存，重启服务

---

### ❌ 境外访问妙手 / 1688 报错 / 登录不上

妙手 / 1688 在中国服务器，**境外用户需要走代理回中国**。

**怎么办**：用一个支持中国节点的代理软件，配上：
```env
HTTP_PROXY=http://127.0.0.1:你的端口
HTTPS_PROXY=http://127.0.0.1:你的端口
```

---

### ❌ "妙手图片积分已用完"

**原因**：消除水印是付费功能，**妙手扣积分**（1 张图 1 积分）。

**怎么办**：去妙手 ERP 后台个人中心充积分。

---

### ❌ 上品流程跑到一半卡住 / 报错

**怎么办**：
1. **看日志**：终端里会持续输出像 `[上品] 步骤 X.Y ...` 这样的日志，最后一行通常告诉你卡在哪
2. **看截图**：项目根目录会自动生成 `debug-listing-stepX-*.png`，是工具跑到那一步时妙手浏览器的截图，能看到具体哪个按钮没找到 / 哪个弹窗没关
3. **简单先试**：单步模式跑一遍（不要勾自动模式），看是哪一步出问题
4. **报告 bug**：把日志最后 30 行 + 报错那一步的 `debug-*.png` 发给开发者

---

### ❌ 端口 3000 被占用

**报错**：`Error: listen EADDRINUSE: address already in use :::3000`

**原因**：另一个程序占了 3000 端口。

**怎么办**：编辑 `.env` 加一行：
```env
PORT=3001
```

然后访问 `http://localhost:3001`。

---

## 高级配置

`.env` 文件里所有可选配置：

```env
# ─── 必需 ───────────────────────────────
QWEN_API_KEY=sk-...                    # 阿里 Qwen Key (必填)

# ─── 可选 ───────────────────────────────
# HTTP_PROXY=http://127.0.0.1:7897    # HTTP 代理（境外用户走中国节点 / 国内用户访问境外）
# HTTPS_PROXY=http://127.0.0.1:7897   # 同上
# PORT=3000                            # 服务端口，默认 3000
# CHROME_PATH=                         # Chrome 路径，自动检测失败时手动指定

# ─── 预留（暂不启用）───────────────────
# DEEPSEEK_API_KEY=sk-...             # 未来扩展用
# ALIBABA_APP_KEY=                     # 1688 OpenAPI 直连（当前用网页抓取，不需要）
# ALIBABA_APP_SECRET=
# ALIBABA_ACCESS_TOKEN=
```

### 自定义品类规格

进入"规则设置" Tab → 滚到底部 **"品类重量尺寸配置"** → 编辑 60+ 品类的重量、长宽高、多语言别名 → 点 **"保存配置"**。

变更会写到 `data/category-specs.json`，重启服务后生效。

### 切换 Qwen 模型

如果你想用别的 Qwen 模型（比如更便宜的 `qwen-vl-plus` 或更准确的 `qwen-vl-max`），编辑 `config/default.json`：

```json
"qwen": {
  "apiKey": "",
  "model": "qwen3-vl-flash",   ← 改这里
  ...
}
```

---

## 反馈和支持

- 🐛 **遇到 bug**：在 GitHub 仓库 [Issues](https://github.com/anzong/tk-autopilot/issues) 提 issue（请附终端日志 + `debug-*.png` 截图）
- 💡 **功能建议**：同上
- 💬 **使用交流**：[加微信群（待补）]
- 📧 **商业合作**：[邮箱（待补）]

---

## 致谢

本工具基于以下开源项目搭建，感谢：
- [Playwright](https://playwright.dev/) — 浏览器自动化
- [Qwen-VL](https://dashscope.console.aliyun.com/) — 阿里通义千问视觉模型
- [Express](https://expressjs.com/) — Web 服务框架

---

## 许可证

**专有许可（Proprietary License）** — 详见仓库根目录 [LICENSE](./LICENSE) 文件。

简要说明：
- 本软件**非开源**，仅授权给作者通过 GitHub 邀请的协作者本人使用
- 仅限**个人非商业使用**
- 禁止再分发、转售、转让给第三方
- 禁止修改后以自己名义发布
- 作者保留所有权利

---

**祝你卖爆 🚀**
