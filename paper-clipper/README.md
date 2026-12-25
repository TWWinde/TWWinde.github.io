# 文献库助手(Chrome 扩展)

在论文页面上一键把论文保存到个人文献库(`https://twwinde.github.io/papers/`):可以选择分类、设置阅读状态,
并可让文献库用大模型自动生成中文总结。

## 功能

- **工具栏按钮**:在任何网页上点击扩展图标,弹出面板。面板读取当前页面的论文信息(标题、作者、摘要、年份、
  会议/期刊、PDF 链接、DOI、arXiv 编号),查询这篇论文是否已在文献库中。
  - 未保存:可修改标题,多选分类(可直接新建分类),选择阅读状态,勾选「生成中文总结」(仅当文献库配置了 AI 时显示;
    勾选状态会被记住),然后「保存到文献库」(在标题框按 Enter 也可保存)。
  - 已保存:显示「已在文献库」、分类(可直接增删)、阅读状态(可修改)和一句话总结;总结生成期间每 3 秒刷新一次,
    最多等 90 秒。「在文献库中查看」打开文献库中这篇论文的详情。
  - Chrome 自带的 PDF 阅读器、扩展商店等页面无法读取内容时,只保存网址;arXiv 的 PDF 链接也能正确保存
    (文献库会根据网址自动补全 arXiv 信息)。`chrome://`、新标签页等浏览器内部页面不能保存。
- **悬浮按钮**:在常见论文网站(arXiv、alphaXiv、OpenReview、ACL Anthology、PMLR、CVF、NeurIPS、Hugging Face Papers、
  Semantic Scholar、ACM DL、IEEE Xplore、Springer、Nature、ScienceDirect、bioRxiv)的**单篇论文页**右下角显示一个小按钮,
  点击后在页面上打开同一个面板;点面板外部或按 Esc 关闭。列表页、搜索页、首页不显示。按钮左上角的「×」可在本次浏览中隐藏它;
  面板底部的「在论文页显示悬浮按钮」可全局关闭。

## 安装

1. 打开 `chrome://extensions`,打开右上角的「开发者模式」。
2. 点击「加载已解压的扩展程序」,选择本文件夹 `paper-clipper/`。
3. (可选)点工具栏的拼图图标,把「文献库助手」固定到工具栏。

更新代码后,在 `chrome://extensions` 中点该扩展的刷新按钮即可。

## 连接文献库

在浏览器中打开文献库页面 `https://twwinde.github.io/papers/` 并登录。页面检测到扩展后会自动为它申请一个
只能访问文献库的令牌(有效期 180 天)并交给扩展,页面上会显示「浏览器插件:已连接」。退出登录时扩展里的令牌会被删除。
令牌失效时面板会提示重新连接:再打开一次文献库页面即可。

**生产 / 本地开发后端切换**:扩展使用**最后一次完成握手的页面**所对应的后端。打开 `https://twwinde.github.io/papers/`
即连到线上 Worker;打开本地站点 `http://localhost:4001/papers/`(其后端为 `http://localhost:8788`)即连到本地开发后端,
面板底部会显示「本地开发后端」。扩展只接受这两个后端地址,其它地址的握手会被拒绝。

## 权限说明

| 权限 | 用途 |
|---|---|
| `storage` | 在本机保存连接信息(后端地址、令牌、过期时间)和两项设置(是否生成总结、是否显示悬浮按钮)。 |
| `activeTab` | 只有在你点击工具栏按钮时,临时获得当前标签页的访问权,用于读取论文信息、网址和标题。 |
| `scripting` | 配合 `activeTab`,在你点击按钮时把 `extract.js` 注入当前页面读取论文信息。 |
| 主机权限:`https://twwinde-notebook.twwinde-notebook.workers.dev/*`、`http://localhost:8788/*` | 访问文献库后端(线上 / 本地开发)。 |
| 内容脚本:文献库页面 | 与文献库页面完成上面的连接握手。 |
| 内容脚本:上述论文网站 | 显示悬浮按钮,并在你打开面板时读取该页的论文信息。 |

扩展不需要 `tabs`、`<all_urls>` 等宽泛权限,也不会在后台读取你的浏览记录。

## 数据去向

- 只有在你点击「保存」或修改分类/状态时,当前论文的元数据(网址、标题、作者、摘要、年份、会议/期刊、PDF 链接、DOI、
  arXiv 编号)以及你选的分类和状态,才会发送到**你自己的**文献库 Worker(上述两个地址之一),并保存在你的私有 GitHub
  仓库中。打开面板时会把当前论文的网址发给同一个 Worker,查询它是否已保存。
- 令牌只保存在扩展的本地存储中,只放在发往 Worker 的 `Authorization` 请求头里,不会出现在网址中,也不会交给任何网页。
- 中文总结由 Worker 调用大模型 API 生成;扩展本身不连接任何其它服务,不加载远程代码。

## 文件

| 文件 | 作用 |
|---|---|
| `manifest.json` | 扩展清单(Manifest V3)。 |
| `lib.js` | 纯逻辑:握手消息校验、网址判断(能否保存、是否单篇论文页)、文本清理、错误提示文案。 |
| `connect.js` | 文献库页面上的握手内容脚本。 |
| `extract.js` | 从页面读取论文元数据(`citation_*`、Dublin Core、Open Graph、JSON-LD,以及各网站的专门规则)。 |
| `fab.js` | 论文页上的悬浮按钮和面板 iframe。 |
| `background.js` | Service worker:把嵌入面板的请求转发给所在标签页的内容脚本。 |
| `panel.html` / `panel.js` / `panel.css` | 面板界面(工具栏弹窗与悬浮按钮共用)。 |
| `icons/`、`tools/make-icons.mjs` | 图标及其生成脚本(`node tools/make-icons.mjs`,无依赖)。 |
| `test/` | 测试,见下。 |

## 测试

```sh
cd paper-clipper
node --test test/*.test.mjs
```

- `lib.test.mjs`:纯逻辑单元测试,并检查 `manifest.json` 中引用的文件都存在。
- `extract.chrome.test.mjs`:用无头 Chrome(临时配置目录)在 `test/fixtures/` 中的真实页面精简副本上运行 `extract.js`
  (OpenReview 的样例是按其页面结构手写的,因为该站拒绝了脚本抓取)。
- `panel.chrome.test.mjs`:用假的 `chrome` 对象和假的后端(`test/fake-chrome.js`)加载真实的 `panel.html`/`panel.js`,
  逐个检查各种状态;设置环境变量 `SHOTS=<目录>` 可同时保存每个状态的截图。

没有安装 Chrome 时,后两项会被跳过。
