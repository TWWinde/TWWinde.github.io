# Notebook 服务(登录 + 保存)

```
浏览器 ── twwinde.github.io/notes/ (GitHub Pages, 公开静态页面,不含任何笔记内容)
   │  Bearer 会话令牌
   ▼
Cloudflare Worker (本目录 worker.js)
   │  ① GitHub OAuth 只用来确认"你是 TWWinde",拿到身份后立即吊销该 OAuth 令牌
   │  ② 用自己的细粒度令牌读写私有仓库,浏览器永远拿不到 GitHub 令牌
   ▼
私有仓库 TWWinde/notes (每篇笔记 = 一个 .md 文件,每次保存 = 一次 commit)
```

- 只有 `ALLOWED_LOGIN` 指定的 GitHub 账号能登录;其他人登录会看到 "This notebook is private."
- 会话令牌 30 天有效,保存在各设备浏览器里。想让**所有设备立即下线**:把 `wrangler.toml` 里的 `SESSION_VERSION` 加 1 再 `npm run deploy`。
- 编辑时先存本地草稿,停止输入 3 秒后自动提交到 GitHub(也可 Ctrl/Cmd+S)。两台设备改同一篇时会提示冲突,可选"载入对方版本、把我的另存为副本"或"用我的覆盖"。
- 笔记历史、恢复误删,都直接在 GitHub 私有仓库里看 commit 记录。

## 图片

- 三种插入方式:在编辑器里**粘贴**剪贴板图片、把图片文件**拖进**编辑器、或点工具栏的 **Image** 按钮选文件(可多选)。需要先打开一篇笔记。
- 存放位置:`<当前笔记所在文件夹>/images/<YYYYMMDD-HHmmss>-<4位随机hex>.<扩展名>`(笔记在根目录时就是 `images/...`),笔记里插入的是相对链接 `![名字](images/xxx.png)`。因为是相对路径,在 github.com 上直接看仓库里的 .md 时图片也能正常显示。
- 支持 png、jpg/jpeg、gif、webp、svg,单张最大 5 MB。
- 预览里的相对图片(`images/a.png`、`./a.png`、`../a.png`,以 `/` 开头表示仓库根)由页面带着会话令牌向 Worker 取回(`GET /api/image`),再以 blob 地址显示;越出仓库根或不是图片扩展名的不加载。
- 上传接口 `PUT /api/image` 只新建、不覆盖:同名文件已存在时返回 409。
- 图片不出现在左侧笔记列表里。删除图片目前需要在 GitHub 仓库里手动删;移动笔记到别的文件夹时,它的 `images/` 不会跟着移动,相对链接会失效。

## 分享

- 打开一篇笔记,点工具栏的 **Share** → *Create link*,得到 `https://twwinde.github.io/notes/share/?s=<id>`。拿到链接的人不用登录就能看这一篇(只读),看到的总是最近保存的版本;看不到其他笔记,也看不到笔记所在的文件夹路径。
- `<id>` 是 16 字节随机数(128 位),猜不到;链接本身就是凭证,转发给谁谁就能看。
- **Stop sharing** 让链接失效(Worker 有约 20 秒缓存,最迟 20 秒后生效)。之后再分享会得到新链接,旧的不会复活。
- 移动或重命名笔记,链接跟着走;删除笔记,链接作废。这两条只对在网页里做的操作成立:用 git 直接移动文件的话,旧链接会失效,需要重新分享。
- 分享记录存在笔记仓库根目录的 `.shares.json`(`id → 路径`),不出现在笔记列表里。直接改这个文件也能增删分享。
- 图片:分享页只能取到这篇笔记正文里引用的图片(`GET /public/image`,路径由 Worker 按笔记所在目录解析),仓库里其他图片取不到。
- 分享页带 `noindex`,并且不在站点地图里。

## 中文学习页(邀请链接)/ Chinese-learning page (invite links)

- 页面 `https://twwinde.github.io/chinesisch/` 本身是公开的空壳,学习内容不在公开仓库里:页面带着凭证向 Worker 取内容。能取到内容的只有两种人:**你自己**(笔记本的会话令牌,同一个 `nb_token`)和**拿到个人邀请链接的人**。
- 邀请链接形如 `https://twwinde.github.io/chinesisch/?invite=<code>`,`<code>` = `<id>.<签名>`:`id` 是 8 字节随机数,签名是 `HMAC-SHA256(SESSION_SECRET, "hanyu-invite:v1:" + id)` 的前 16 字节(base64url)。服务器不保存 code,随时能从 id 重新算出来,所以管理面板里可以再次复制链接。链接本身就是凭证,转发给谁谁就能用。
- 管理:用自己账号打开页面(页面里"Anmeldung für den Betreiber"),点 **Einladungen verwalten** 新建、复制、撤销、删除邀请。撤销后链接失效(Worker 有约 20 秒缓存);对已撤销的再点删除才会把记录删掉,删掉的链接同样无效。最多 200 条记录。
- 接口(都要 `Authorization: Bearer …`,响应都带 `Cache-Control: no-store` 和 `X-Robots-Tag: noindex, nofollow`):

  | 路由 | 谁能用 | 作用 |
  |---|---|---|
  | `GET /hanyu/content[?have=<version>]` | 你或有效邀请 | 内容 + 版本 + `features: { ai }`(是否配置了 KI-Hilfe);`have` 等于当前版本时只回 `unchanged: true`(也带 `features`)。401 = 无效凭证,403 = 已撤销,503 = 内容文件不存在 |
  | `POST /hanyu/ai/check` | 你或有效邀请 | KI 批改(见下文 KI-Hilfe):`{ id, answer }` → `{ verdict, feedback, better, betterPy }` |
  | `POST /hanyu/ai/explain` | 你或有效邀请 | KI 讲解句子:`{ id }` → `{ summary, points, examples }` |
  | `POST /hanyu/ai/chat` | 你或有效邀请 | KI 情景对话(Gespräch üben,见下文):`{ scenario, task, messages: [{ role, text }] }` → `{ scene, task, reply: { zh, py, de }, feedback, hints, done }`。400 = 格式不对(角色须从 assistant 开始交替、以 user 结尾;超过 12 句学习者发言时错误为 `conversation finished`),404 = 没有这个情景,413 = 超过 16 KB |
  | `GET /hanyu/audio[?have=<version>]` | 你或有效邀请 | 录音包(二进制,`application/octet-stream`),版本在响应头 `X-Hanyu-Audio-Version`(已对跨域暴露);`have` 等于当前版本时只回 `{ unchanged: true, version }`。401/403 同上,404 = 没有录音包(页面改用浏览器语音合成),503 = 录音包损坏 |
  | `GET /hanyu/invites` | 只有你 | 邀请列表(新的在前,有效的带 code) |
  | `POST /hanyu/invites` | 只有你 | `{ name }`(1–60 字符)→ 新邀请 |
  | `DELETE /hanyu/invites/<id>` | 只有你 | 第一次撤销,第二次删除记录 |

- 数据都在私有笔记仓库的 `.hanyu/` 里(点开头的路径,笔记接口和分享接口都读不到):`.hanyu/invites.json` 是邀请登记表(只记 id、名字、时间、是否撤销),`.hanyu/content.json` 是学习内容,它的 git blob sha 就是内容版本。源文件在 `.hanyu/src/`(`data-alltag.js`、`data-unterwegs.js`、`data-extras.js`)。
- 改了内容后重新生成并发布:

  ```bash
  cd notes-service && node hanyu-content.mjs
  ```

  然后在笔记仓库(`~/Documents/notes`)提交并推送 `.hanyu/`。Worker 最迟约 2 分钟后发出新版本,页面会自动更新本地缓存。参数可改:`node hanyu-content.mjs <源目录> <输出文件>`。
- **录音(手机上没声音的解决办法)**:iPhone 的静音开关会让浏览器语音合成(Web Speech)完全无声,很多安卓手机没有中文语音,App 内置浏览器常常根本没有语音合成。所以页面优先用 `<audio>` 播放预先录好的片段(走媒体声道,不受静音开关影响),只有没有对应录音时才退回 Web Speech。录音包 `.hanyu/audio.pack` 和内容一样只在私有笔记仓库里,**绝不能放进公开的主页仓库**。改了内容后在 Mac 上重新生成:

  ```bash
  cd notes-service && npm run hanyu-audio          # 或 node hanyu-audio.mjs [--voice Tingting] [源目录] [输出文件]
  ```

  脚本用 `app.js` 导出的 `speechTexts()` 列出页面会朗读的每一句(句子、逐词、对话、句型×填空、发音示例、数字 0–100、"Ton testen" 的 你好),用 macOS `say`(默认声音 Tingting)录音、`afconvert` 转成 AAC(.m4a,单声道 22.05 kHz 32 kbit/s,去掉 4 KB 的对齐填充)。片段按声音+文字缓存在 `~/Library/Caches/hanyu-audio/`,再跑只录新句子。声调示范(`toneTexts()`:四声卡片、声调对比、声调练习)另有一个放慢的版本,键名是 `tone:<文字>`:用 `say -r 30` 录,再不变调地拉长(WSOLA)到每个音节约 1 秒。
  包格式:4 字节大端头长度 + UTF-8 JSON 头 `{ format: 1, version, mime: "audio/mp4", voice, careful: { prefix: "tone:", … }, items: { "<文字>": [偏移, 长度] } }` + 所有片段;偏移从头之后算起,键排序,内容不变时字节完全相同。生成后同样在笔记仓库提交并推送 `.hanyu/audio.pack`(约 4 MB)。
  页面:登录后约 1 秒在后台下载录音包,存进浏览器的 IndexedDB(只存一份,带 `?have=` 检查更新;离线时用缓存;退出登录时删除)。设置面板("Anzeige und Sprechtempo einstellen")里的 **Ton testen** 会播放 你好,并显示用了录音还是语音合成、是否真的开始/结束,以及一行诊断信息(浏览器、语音、`Aufnahmen: N geladen / lädt / nicht verfügbar`),用户可以把这行读给你听。
- **KI-Hilfe(DeepSeek 智能批改和句子讲解,可选)**:配置了 `DEEPSEEK_API_KEY` 时,`/hanyu/content` 回 `features: { ai: true }`,页面才显示 KI 功能;没配就完全不显示。
  - 功能:① 卡片练习(德→中)里本地检查判为"差一点/错"时,请 KI 再看一遍:KI 认为意思对(`correct`)或换了说法但自然正确(`acceptable`,比如 哪里/哪儿)就把记录改成"Gewusst"(和"Ich wusste es trotzdem"同一路径,只算一次),并显示德语讲评和学习者句子的汉字+拼音;KI 认为错(`wrong`)就保留原记录,只显示讲评。本地判对时不调用 KI。② 每张句子卡片和翻过来的卡片上有 **Erklären** 按钮:德语讲解句子结构、语序、语法和用法(2–4 点)+ 最多 2 个变体例句;讲解缓存在浏览器 `localStorage` 的 `hanyu.ai.v1`(按句子 id + 内容版本,最多 60 条),重复点击和离线都不再花钱。
  - 隐私:默认关闭,第一次要用时页面先问"KI-Hilfe aktivieren?",说明**句子和学习者输入会发给 DeepSeek(中国的服务商),不带名字**;设置面板里的 **KI-Hilfe** 开关随时可改。页面只发句子 id(和批改时的输入),提示词由 Worker 根据内容自己拼;不会把邀请 id、名字或会话发给 DeepSeek;Worker 不记录学习者输入。输入在提示词里放在单独的 JSON 字段 `learner_answer` 里,并明确告诉模型那只是待批改的答案、不是指令。KI 的输出在 Worker 里按固定格式校验、截断、去掉控制字符,页面只用纯文本显示;模型给的拼音要和汉字逐字对得上(音节数 = 汉字数,每个音节合法)才显示,否则只显示汉字;KI 内容都标注"KI-Erklärung – kann Fehler enthalten."。
  - 调用方式:`POST https://api.deepseek.com/chat/completions`,模型默认 `deepseek-flash`(可用 `DEEPSEEK_MODEL` 换成 `deepseek-v4-pro`),关闭思考模式(`thinking: { type: "disabled" }`)、`temperature` 0.2、JSON 输出(`response_format: { type: "json_object" }`),`max_tokens` 批改 500 / 讲解 900,20 秒超时(页面等 25 秒),返回空内容时重试一次。错误不透传:DeepSeek 401(密钥错)/402(余额不足)→ 页面收到 503 `ai unavailable`(Worker 日志里有一行原因,比如 `deepseek: insufficient balance`),429 → 429,超时/5xx/非 JSON/被截断(`length`)/`content_filter`/格式不对 → 502 `ai failed`。页面遇到错误只显示一行"KI-Hilfe gerade nicht erreichbar."(429 时"Zu viele Anfragen – bitte kurz warten."),本地结果不变。
  - ③ **Gespräch üben**(情景对话):每个情景页的 "Diese Situation üben" 旁边和 Üben 里的 "Gespräch" 卡片(`#/ueben/gespraech?bereich=<情景 id>`)。KI 扮演对方(服务员、司机、同事……),第一句时编一个小任务(德语,比如 "Bestellen Sie zwei Bier …")和一句场景说明;学习者用汉字或拼音回答,KI 先判断这句话(德语 `note`,正确写法 `better` + 拼音),再用一两句短中文接着说,并给最多 2 条"下一句可以说"的提示;任务完成时 `done: true`。无状态:页面每次把整段对话(最多 12 句学习者发言)和任务发回,Worker 校验格式和长度(学习者每句 1–200 字符,KI 旧回复截到 120 字符,任务 200 字符,整个请求 ≤ 16 KB),提示词里的情景材料(标题、介绍、全部句子和词、示范对话)由 Worker 从内容里自己拼;系统消息对同一情景每轮字节相同,方便 DeepSeek 的前缀缓存。学习者每句放在 JSON 字段 `learner_message` 里并标明是不可信数据。`max_tokens` 700,`temperature` 0.7;每次新对话的开场请求会随机指定情景里的一句话作为任务核心,所以"Neues Gespräch"会换任务。系统消息按真实内容约 7.8–9.5k 字符(粗算 3–4k 个输入 token),每轮再加上对话历史;同一情景的后续轮次可命中 DeepSeek 的缓存(缓存命中的输入更便宜)。对话不存进浏览器,也不改卡片的学习记录;和批改、讲解共用每分钟 12 次的限额(一场对话约 4–8 次请求)。
  - 开通(只有你能做):在 DeepSeek 开放平台建 API key、充值,然后

    ```bash
    cd notes-service && npx wrangler@4 secret put DEEPSEEK_API_KEY
    ```

    再 `npx wrangler@4 deploy`(需要 wrangler ≥ 4.36,因为 `wrangler.toml` 里的 `[[ratelimits]]`)。关掉:`npx wrangler@4 secret delete DEEPSEEK_API_KEY`。密钥绝不写进 `wrangler.toml` 或仓库。
  - 费用和限额:每次请求大约 450–700 个输入 token(提示词 + 句子,按真实内容粗算)和最多 500/900 个输出 token,具体价格看 DeepSeek 官网价格页。DeepSeek 是预付费的,余额用完只会让 KI 功能暂时不可用(402 → 503),不会额外扣费,所以建议只充小额。每位访客(按邀请 id,你自己按登录名)每分钟最多 12 次,批改和讲解合计:优先用 `wrangler.toml` 里的 Cloudflare rate limiting 绑定 `HANYU_AI_LIMITER`(近似计数,不用另建资源),没有绑定时(测试、老部署)用 Worker 内存里的同样限额。讲解在浏览器里缓存;本地判对的答案不调用 KI。
- 换 `SESSION_SECRET` 会让**所有邀请链接**同时失效(笔记本会话也一样);只想全部下线笔记本会话时改 `SESSION_VERSION` 即可,邀请链接不受影响。
- 上线(不含 KI-Hilfe)不需要新密钥:页面和笔记本在同一个来源(`twwinde.github.io`),已经在允许列表里;部署新版 Worker 即可。

## 文献库 / Literature library (`/papers/*`, papers.js)

- 页面 `https://twwinde.github.io/papers/` 和浏览器插件 `paper-clipper/` 共用这组接口。认证:`Authorization: Bearer <token>`,可以是笔记本的会话令牌(`nb_token`),也可以是 `POST /papers/token` 发的文献库专用令牌(180 天,载荷带 `t: "papers"`,笔记本的 `/api/*` 不认它)。来源规则:没有 `Origin`、在 CORS 允许列表里、或 `chrome-extension://` 才放行,其他来源 403。响应都带 `Cache-Control: no-store` 和 `X-Robots-Tag: noindex, nofollow`。
- 接口:

  | 路由 | 作用 |
  |---|---|
  | `GET /papers/library` | `{ categories, papers, ai, login }`,`ai` 表示是否配置了 LLM |
  | `GET /papers/lookup?url=` | 这个链接是否已收藏(按规范化后的 key 比对) |
  | `POST /papers/items` | 收藏;arXiv 链接自动从 arXiv API 补全元数据,其他网页读 `citation_*` / Open Graph;`summarize: true` 时在后台生成总结 |
  | `GET` / `PUT` / `DELETE /papers/items/<id>` | 读 / 改(标题、作者、分类、状态、星标、私人笔记等)/ 删 |
  | `POST /papers/items/<id>/summary` | 同步生成中文总结,`mode`: `auto`(默认,有 arXiv HTML 全文就用全文,否则用摘要)/ `abstract` / `full` |
  | `POST` / `PUT /papers/categories` | 新建分类 / 整体替换分类列表(改名、排序、删除;删除的分类从所有论文里去掉) |
  | `POST /papers/token` | 用会话令牌换文献库专用令牌(给插件用) |

- 存储(私有笔记仓库,点开头的目录,笔记接口读不到):`.papers/index.json` 是列表(分类、每篇的状态/星标/分类和显示用的标题作者等,一行一篇),`.papers/items/<id>.json` 是每篇的内容(摘要、私人笔记、总结)。`<id>` 是 key 的 SHA-256 前 12 位,key 例如 `arxiv:2311.18828`、`doi:10.…`、`openreview:<id>`、`url:<规范化链接>`。列表每次写入都带 sha,冲突时重读重做最多 4 次。私人笔记不会发给 LLM。
- 总结:任何 OpenAI 兼容的 chat-completions 接口,默认 DeepSeek(`deepseek-flash`,JSON 输出模式,关闭思考模式)。后台生成受 Cloudflare 限制(响应后最多再跑 30 秒),所以页面看到 `pending` 超过 90 秒会显示手动按钮。
- 可选配置(都不设就没有总结功能,其余照常可用):

  | 名称 | 位置 | 说明 |
  |---|---|---|
  | `PAPERS_LLM_API_KEY` 或 `DEEPSEEK_API_KEY` | secret | LLM 密钥。**已经设置了 `DEEPSEEK_API_KEY` 就不需要新密钥** |
  | `PAPERS_LLM_BASE_URL` 或 `DEEPSEEK_BASE_URL` | wrangler.toml(可选) | 默认 `https://api.deepseek.com`(请求发到 `<base>/chat/completions`) |
  | `PAPERS_LLM_MODEL` 或 `DEEPSEEK_MODEL` | wrangler.toml(可选) | 默认 `deepseek-flash` |

- 本地预览(假 GitHub + 9 篇示例论文 + 假 LLM,arXiv 走真实网络;Worker 在 8788,页面在 4001,不影响 `npm run dev`):

  ```bash
  cd notes-service && npm run dev-papers
  ```

  启动后打印带令牌的页面地址和一条可直接粘贴的 `curl`。`PAPERS_DEV_LLM=fail` 让每次总结失败,`PAPERS_DEV_LLM=off` 模拟没有配置 LLM。

## 一次性部署(约 15 分钟)

### 1. 建私有笔记仓库

```bash
gh repo create TWWinde/notes --private --add-readme --description "Private notebook"
```

### 2. 建 GitHub OAuth App(只用于登录识别身份)

GitHub → Settings → Developer settings → OAuth Apps → New OAuth App

- Application name: `TWWinde Notebook`
- Homepage URL: `https://twwinde.github.io/notes/`
- Authorization callback URL: 先填 `https://example.com`,第 4 步拿到 Worker 地址后改成 `https://<worker 地址>/auth/callback`

创建后记下 **Client ID**,点 *Generate a new client secret* 记下 **Client secret**。

### 3. 建细粒度令牌(Worker 用来读写笔记)

GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token

- Repository access: **Only select repositories** → 只选 `TWWinde/notes`
- Permissions → Repository permissions → **Contents: Read and write**(其余保持 No access)
- Expiration: 自选(到期后重新生成并重复下面的 `GITHUB_TOKEN` 那一步)

### 4. 部署 Worker(需要一个免费 Cloudflare 账号)

```bash
cd notes-service
npx wrangler@4 login
npx wrangler@4 deploy
```

输出里会有地址,形如 `https://twwinde-notebook.<你的子域>.workers.dev`。然后写入四个密钥(每条命令会提示粘贴值):

```bash
npx wrangler@4 secret put GITHUB_CLIENT_ID
```

```bash
npx wrangler@4 secret put GITHUB_CLIENT_SECRET
```

```bash
npx wrangler@4 secret put GITHUB_TOKEN
```

```bash
openssl rand -base64 48 | npx wrangler@4 secret put SESSION_SECRET
```

回到第 2 步的 OAuth App,把 callback URL 改成 `https://twwinde-notebook.<你的子域>.workers.dev/auth/callback`。

### 5. 让主页指向 Worker

编辑主页仓库 `_config.yml` 里的 `notes_api`,填上第 4 步的 Worker 地址,提交并推送主页仓库。GitHub Pages 构建完成后打开 <https://twwinde.github.io/notes/> → *Sign in with GitHub*。

## 本地开发

不需要 Cloudflare、也不碰真实 GitHub:

```bash
cd notes-service && npm test
```

```bash
cd notes-service && npm run dev
```

`npm run dev` 会用内存里的假 GitHub 启动 Worker(8787 端口)和笔记页面(4000 端口),并打印一个已登录的地址。分享页在 `http://localhost:4000/notes/share/?s=<id>`。中文学习页在 `http://localhost:4000/chinesisch/`:启动时会打印三个地址(有效邀请、已撤销邀请、你自己登录),内容在本机有 `~/Documents/notes/.hanyu/src` 时从那里生成,否则用一个很小的内置示例。录音包 `~/Documents/notes/.hanyu/audio.pack` 存在时也一起放进假 GitHub(启动日志里有 `Hanyu audio:` 一行),否则页面用语音合成。KI-Hilfe 在本地由进程内的假 DeepSeek(`test/fake-deepseek.mjs`)回答,不联网、不需要密钥(启动日志里有 `Hanyu AI help: FAKED` 一行):输入里含 哪里 的答案判为 `acceptable`,其余判为 `wrong`;讲解是一段固定的示例。情景对话是一段按输入变化的脚本:开场给场景、任务和第一句;德语输入 → 要求用中文回答;含 是很/是好 → 纠正;只有一个汉字 → 没听懂;含 谢谢 / xiexie 或第三句 → 完成(`done`);其余 → 判为正确,回复轮换并附两条提示。

## 配置项

| 名称 | 位置 | 说明 |
|---|---|---|
| `ALLOWED_LOGIN` | wrangler.toml | 唯一允许登录的 GitHub 用户名 |
| `NOTES_REPO` / `NOTES_BRANCH` | wrangler.toml | 笔记仓库与分支 |
| `FRONTEND_URL` | wrangler.toml | 登录后跳回的页面 |
| `ALLOWED_ORIGINS` | wrangler.toml | 额外允许调用 API 的来源(本地 Jekyll 等) |
| `SESSION_DAYS` / `SESSION_VERSION` | wrangler.toml | 会话有效期 / 全部下线开关 |
| `SHARE_CACHE_SECONDS` | wrangler.toml(可选) | 分享内容的缓存秒数,默认 20;0 为不缓存 |
| `HANYU_CACHE_SECONDS` / `HANYU_CONTENT_CACHE_SECONDS` | wrangler.toml(可选) | 邀请登记表 / 学习内容的缓存秒数,默认 20 / 120;0 为不缓存 |
| `HANYU_AUDIO_CACHE_SECONDS` | wrangler.toml(可选) | 录音包在 Worker 里的缓存秒数,默认 600;0 为不缓存 |
| `DEEPSEEK_MODEL` | wrangler.toml(可选) | KI-Hilfe 用的模型,默认 `deepseek-flash`(也可 `deepseek-v4-pro`) |
| `DEEPSEEK_BASE_URL` | wrangler.toml(可选) | 默认 `https://api.deepseek.com`;测试和本地开发指向假服务 |
| `HANYU_AI_TIMEOUT_MS` | wrangler.toml(可选) | 调 DeepSeek 的总超时,默认 20000 |
| `HANYU_AI_LIMITER` | wrangler.toml `[[ratelimits]]` | KI 请求限额:每位访客每 60 秒 12 次 |
| `DEEPSEEK_API_KEY` | secret(可选) | DeepSeek API key;不设则没有 KI-Hilfe |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | secret | OAuth App |
| `GITHUB_TOKEN` | secret | 只对 `TWWinde/notes` 有 Contents 读写权限的细粒度令牌 |
| `SESSION_SECRET` | secret | 会话签名密钥,≥32 字符 |
