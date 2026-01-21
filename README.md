# News Pipeline

內容蒐集與處理的自動化管道，支援從多個來源下載文章、清洗、摘要並上傳。

## 功能概覽

```
URL 列表 → 下載 → 翻譯 → 清洗 → 摘要 → 上傳
              │      │      │      │      │
              ▼      ▼      ▼      ▼      ▼
           raw/   中文   cleaned/ with   目的地
                  翻譯           tags   (Notion/
                                       Obsidian)
```

## Pipeline 階段

| 階段 | 說明 | 輸入 | 輸出 |
|------|------|------|------|
| **Download** | 登入並抓取網頁內容 | URL + cookies | raw markdown + images |
| **Translate** | 翻譯成繁體中文（摘要或全文） | raw markdown | 中文摘要或全文翻譯 |
| **Clean** | 移除廣告、統一格式 | raw markdown | cleaned markdown |
| **Summarize** | AI 生成摘要與標籤 | cleaned markdown | markdown + metadata |
| **Upload** | 同步到筆記軟體 | final markdown | Notion/Obsidian |

## 專案結構

```
news_pipeline/
├── README.md
├── ARCHITECTURE.md       # 架構設計文件
├── package.json
├── configs/              # 各來源設定檔
│   ├── _template.json    # 設定範本
│   └── gaiconf.json      # 範例：GAI 課程
├── src/
│   ├── index.js          # CLI 入口
│   ├── pipeline.js       # 管道串接邏輯
│   ├── download.js       # 下載模組
│   ├── clean.js          # 清洗模組
│   ├── summarize.js      # 摘要模組
│   ├── upload.js         # 上傳模組
│   └── utils/
│       ├── csv.js        # CSV 讀寫
│       ├── filename.js   # 檔名處理
│       └── cookies.js    # Cookie 管理
├── mcp-server/           # MCP Server（供 Claude 呼叫）
│   └── index.js
├── data/
│   ├── sources/          # 各來源的 URL 列表
│   │   └── gaiconf.csv
│   ├── raw/              # 原始下載內容
│   ├── cleaned/          # 清洗後內容
│   └── output/           # 最終輸出
└── cookies/              # Cookie 檔案（gitignore）
    └── gaiconf.json
```

## 安裝

```bash
npm install
npx playwright install chromium
```

## 使用方式

### 1. 設定來源

建立設定檔 `configs/mysite.json`：

```json
{
  "name": "mysite",
  "baseUrl": "https://example.com",
  "auth": {
    "type": "cookies",
    "cookieFile": "./cookies/mysite.json"
  },
  "extract": {
    "method": "readability",
    "waitFor": 2000
  }
}
```

### 2. 取得 Cookies

```bash
# 使用 Playwright 內建 Chromium（預設）
npm run login -- --source mysite

# 使用系統 Chrome profile（支援 Google OAuth 登入，需先關閉所有 Chrome）
npm run login -- --source mysite --connect
```

`--connect` 選項會自動啟動你的系統 Chrome 並使用現有的 profile，適合需要 Google 帳號登入的網站。

### 3. 新增要下載的 URL

```bash
# 從檔案新增（每行一個 URL）
npm run add-urls -- --source mysite --file data/sources/mysite_urls.txt

# 直接新增單一 URL
npm run add-urls -- --source mysite --url "https://example.com/article-1"
```

URL 檔案格式（`data/sources/mysite_urls.txt`）：
```
https://example.com/article-1
https://example.com/article-2
# 這是註解，會被忽略
```

重複的 URL 會自動跳過，執行後會顯示實際新增的數量。

### 4. 查看狀態

```bash
npm run status -- --source mysite
```

### 5. 翻譯文章（使用 Claude Code Skills）

本專案提供兩個 Claude Code skills 來處理翻譯：

#### a) 設定引言提取規則（首次使用新來源時）

```bash
/setup-lead-extraction mysite
```

這會分析已下載的樣本文章，自動識別引言特徵並生成配置。

#### b) 翻譯文章

**摘要翻譯（預設）**：
```bash
# 翻譯所有已下載的文章（生成約 200 字中文摘要）
/translate-articles mysite

# 翻譯前 5 篇
/translate-articles mysite --limit 5
```

**全文翻譯**：
```bash
# 翻譯全文（提取引言、翻譯引言、翻譯全文）
/translate-articles mysite --full

# 翻譯特定文章
/translate-articles mysite --id 1 --full

# 翻譯多篇文章（範圍或多選）
/translate-articles mysite --id 1:5 --full      # ID 1-5
/translate-articles mysite --id 1,3,5 --full    # ID 1, 3, 5
/translate-articles mysite --id 1,3,5:8 --full  # 混合使用
```

**查看翻譯結果**：
```bash
# 查看摘要翻譯
sqlite3 data/pipeline.db "SELECT id, title, summary_zh FROM articles WHERE source='mysite' AND summary_zh IS NOT NULL;"

# 查看全文翻譯
sqlite3 data/pipeline.db "SELECT id, title, lead_zh FROM articles WHERE source='mysite' AND content_zh IS NOT NULL;"
```

### 6. 執行 Pipeline

```bash
# 完整流程
npm run pipeline -- --source mysite

# 單一階段
npm run download -- --source mysite
npm run clean -- --source mysite
npm run summarize -- --source mysite
npm run upload -- --source mysite
```

### 7. 重試失敗的文章

```bash
npm run retry -- --source mysite
```

## 常見問題

### Google OAuth 登入被封鎖

使用 `--connect` 選項，它會啟動你的系統 Chrome 並使用現有的 profile：

```bash
npm run login -- --source mysite --connect
```

注意：執行前需先關閉所有 Chrome 視窗。

### Cookies 過期

當下載出現登入錯誤時，重新執行 `npm run login` 取得新的 cookies 即可。

## MCP Server

MCP Server 讓 Claude Desktop 可以直接操作 pipeline。

### Claude Code 設定

在專案目錄執行：

```bash
cd /path/to/news_pipeline
claude mcp add news-pipeline -- node mcp-server/index.js
```

驗證安裝：

```bash
claude mcp list        # 查看已安裝的 MCP servers
claude mcp get news-pipeline  # 查看詳細資訊
```

設定完成後就可以直接請 Claude 操作 pipeline，例如：
- 「幫我查看 mainichi 的下載狀態」
- 「新增這些 URL 到 mainichi」
- 「執行 mainichi 的下載」

### Claude Desktop 設定

編輯 Claude Desktop 設定檔：
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "news-pipeline": {
      "command": "node",
      "args": ["/path/to/news_pipeline/mcp-server/index.js"]
    }
  }
}
```

記得將 `/path/to/news_pipeline` 替換成實際路徑。

### 可用 Tools

| Tool | 說明 |
|------|------|
| `list_sources` | 列出所有來源 |
| `get_status` | 查看處理狀態 |
| `add_urls` | 新增 URL 到下載列表 |
| `run_download` | 執行下載階段 |
| `retry_errors` | 重試失敗的文章 |
| `apply_lead_config` | 套用引言提取配置到來源設定檔 |

### Claude Code Skills

| Skill | 說明 |
|-------|------|
| `/setup-lead-extraction` | 分析樣本文章，自動識別引言模式並生成配置 |
| `/translate-articles` | 翻譯文章（支援摘要翻譯和全文翻譯兩種模式） |

### 可用 Resources

| URI | 說明 |
|-----|------|
| `config://{source}` | 讀取來源設定檔 |
| `article://{source}/{filename}` | 讀取已下載的文章 |

## 設定檔說明

詳見 [ARCHITECTURE.md](./ARCHITECTURE.md)

## License

MIT
