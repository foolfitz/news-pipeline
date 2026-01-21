---
name: translate-articles
description: 翻譯已下載的新聞文章。兩種模式：摘要翻譯（預設）或全文翻譯（--full）。使用當需要翻譯文章或處理 downloaded 狀態的文章時。
argument-hint: "[source-name] [--limit N] [--full] [--id N]"
disable-model-invocation: true
user-invocable: true
allowed-tools: Read, Bash(sqlite3:*)
context: fork
agent: general-purpose
---

**重要提醒：直接執行翻譯任務，不要執行任何測試或驗證步驟。**

# 文章翻譯

為 **$ARGUMENTS** 來源的文章進行翻譯處理。

## 兩種翻譯模式

### 模式 1：摘要翻譯（預設）
- 只生成 **summary_zh**（濃縮摘要，約 200 字繁體中文）
- 不處理引言
- 適合快速瀏覽和索引

### 模式 2：全文翻譯（--full）
- 提取 **lead**（原文引言）
- 翻譯 **lead_zh**（引言繁體中文）
- 翻譯 **content_zh**（全文繁體中文，保持 Markdown 格式）
- 不生成 summary_zh（已有全文）
- 適合深度閱讀

## 工作流程

### 1. 解析參數

從 `$ARGUMENTS` 解析：
- 來源名稱（必需）
- `--limit N`：處理數量限制（可選）
- `--full`：全文翻譯模式（可選，預設為摘要模式）
- `--id <選擇器>`：指定文章 ID（可選，優先於 --limit）

**ID 選擇器語法：**
- 單一 ID：`--id 1`
- 多個 ID（逗號分隔）：`--id 1,3,5`
- 範圍選取（冒號）：`--id 1:5`（包含 1, 2, 3, 4, 5）
- 混合使用：`--id 1,3,5:8,10`（1, 3, 5, 6, 7, 8, 10）

**解析邏輯：**
```javascript
function parseIds(idString) {
  const ids = [];
  const parts = idString.split(',');

  for (const part of parts) {
    if (part.includes(':')) {
      // 範圍選取 1:5
      const [start, end] = part.split(':').map(n => parseInt(n.trim()));
      for (let i = start; i <= end; i++) {
        ids.push(i);
      }
    } else {
      // 單一 ID
      ids.push(parseInt(part.trim()));
    }
  }

  return [...new Set(ids)].sort((a, b) => a - b); // 去重並排序
}
```

### 2. 檢查配置（僅全文模式需要）

**如果是全文翻譯模式（--full）**，讀取 `configs/[source].json`，確認：
- `extract.lead.enabled` 是否為 true
- `extract.lead.prompt` 是否已設定

如果未配置，提示用戶先執行：
```bash
/setup-lead-extraction [source]
```

**如果是摘要模式**，跳過此步驟。

### 3. 取得待翻譯文章

根據參數構建 SQL 查詢：

**如果有 --id 參數**（優先）：

```bash
# 解析 ID 選擇器後，構建 IN 子句
# 例如 --id 1,3,5:7 解析為 [1, 3, 5, 6, 7]
sqlite3 data/pipeline.db "SELECT id, title, url, content_md FROM articles WHERE source='[source]' AND id IN ([id_list]);"

# 範例：
# --id 1 → WHERE id IN (1)
# --id 1,3,5 → WHERE id IN (1, 3, 5)
# --id 1:3 → WHERE id IN (1, 2, 3)
```

**如果沒有 --id，查詢 status='downloaded'**：

```bash
# 不限數量
sqlite3 data/pipeline.db "SELECT id, title, url, content_md FROM articles WHERE source='[source]' AND status='downloaded';"

# 使用 --limit
sqlite3 data/pipeline.db "SELECT id, title, url, content_md FROM articles WHERE source='[source]' AND status='downloaded' LIMIT [N];"
```

**重要**：使用 `--id` 時，不限制文章狀態，可以重新翻譯已翻譯過的文章。

如果沒有找到文章，顯示訊息並結束。

### 4. 對每篇文章執行翻譯

根據翻譯模式執行不同的處理：

#### 模式 A：摘要翻譯（預設）

**步驟：**

1. 生成中文摘要（約 200 字）：

```
請為以下文章撰寫繁體中文摘要（約 200 字）。
摘要應該：
1. 濃縮文章核心重點
2. 包含新聞的 5W1H 要素（Who, What, When, Where, Why, How）
3. 客觀中立

文章內容：
[content_md]

只返回摘要文字。
```

儲存為 `summary_zh`。

2. 更新資料庫：

```bash
sqlite3 data/pipeline.db "UPDATE articles SET
  summary_zh='[escaped summary_zh]',
  status='translated',
  translated_at='[ISO timestamp]'
WHERE id=[article_id];"
```

#### 模式 B：全文翻譯（--full）

**步驟：**

1. 提取引言

根據 `configs/[source].json` 中的 `extract.lead.prompt`，從 `content_md` 中提取引言：

```
根據以下指示從文章中提取引言：

[extract.lead.prompt 的內容]

文章內容：
[content_md]

只返回引言文字，不要包含其他說明。
```

儲存為 `lead`（原文）。

2. 翻譯引言

```
請將以下引言翻譯成繁體中文（台灣用語）。
保持原文的語氣和風格。
只返回翻譯結果。

[lead]
```

儲存為 `lead_zh`。

3. 翻譯全文

```
請將以下文章完整翻譯成繁體中文（台灣用語）。
保持原文結構和格式（Markdown）。

[content_md]
```

儲存為 `content_zh`。

4. 更新資料庫：

```bash
sqlite3 data/pipeline.db "UPDATE articles SET
  lead='[escaped lead]',
  lead_zh='[escaped lead_zh]',
  content_zh='[escaped content_zh]',
  status='translated',
  translated_at='[ISO timestamp]'
WHERE id=[article_id];"
```

**重要**：SQL 中的單引號需要跳脫（替換 `'` 為 `''`）。

### 5. 進度顯示

根據模式顯示不同的進度：

**摘要模式：**
```
處理: [文章標題]
  ✓ 生成摘要
  ✓ 更新資料庫

[1/5] 完成
```

**全文模式：**
```
處理: [文章標題]
  ✓ 提取引言
  ✓ 翻譯引言
  ✓ 翻譯全文
  ✓ 更新資料庫

[1/5] 完成
```

### 6. 錯誤處理

如果某篇文章翻譯失敗：
- 記錄錯誤訊息
- 更新為 error 狀態
- 繼續處理下一篇

```bash
sqlite3 data/pipeline.db "UPDATE articles SET
  status='error',
  error='翻譯失敗: [錯誤訊息]'
WHERE id=[article_id];"
```

### 7. 最終報告

根據模式顯示不同的報告：

```
========================================
翻譯完成！

來源：[source]
模式：[摘要翻譯 / 全文翻譯]
處理：5 篇
成功：4 篇
失敗：1 篇

失敗文章：
- ID 3: [錯誤訊息]

已翻譯的文章狀態已更新為 'translated'。
```

## 範例使用

### 批次翻譯（依 status）

```bash
# 摘要翻譯所有 downloaded 文章
/translate-articles mainichi

# 摘要翻譯前 5 篇 downloaded 文章
/translate-articles mainichi --limit 5

# 全文翻譯所有 downloaded 文章
/translate-articles mainichi --full

# 全文翻譯前 3 篇 downloaded 文章
/translate-articles mainichi --limit 3 --full
```

### 指定 ID 翻譯（可重新翻譯）

```bash
# 單篇文章摘要翻譯
/translate-articles mainichi --id 1

# 單篇文章全文翻譯
/translate-articles mainichi --id 1 --full

# 多篇文章（逗號分隔）
/translate-articles mainichi --id 1,3,5 --full

# 範圍選取
/translate-articles mainichi --id 1:5 --full

# 混合使用
/translate-articles mainichi --id 1,3,5:8,10 --full
```

### 常見使用場景

```bash
# 場景 1：先做摘要翻譯，之後補全文翻譯
/translate-articles mainichi --limit 10        # 摘要翻譯 10 篇
/translate-articles mainichi --id 1:10 --full  # 對同樣的 10 篇做全文翻譯

# 場景 2：只翻譯特定幾篇全文
/translate-articles mainichi --id 1,5,8 --full

# 場景 3：重新翻譯某篇文章（覆蓋舊的）
/translate-articles mainichi --id 3 --full
```

## 查看翻譯結果

```bash
# 查看所有已翻譯文章列表
sqlite3 data/pipeline.db "SELECT id, title, CASE WHEN content_zh IS NOT NULL THEN '全文' ELSE '摘要' END as 類型 FROM articles WHERE source='mainichi' AND status='translated';" -column -header

# 查看特定文章的摘要翻譯
sqlite3 data/pipeline.db "SELECT id, title, summary_zh FROM articles WHERE id=1;"

# 查看特定文章的全文翻譯
sqlite3 data/pipeline.db "SELECT id, title, lead_zh, content_zh FROM articles WHERE id=1 AND content_zh IS NOT NULL;"

# 查看所有摘要翻譯（不含全文）
sqlite3 data/pipeline.db "SELECT id, title, summary_zh FROM articles WHERE source='mainichi' AND summary_zh IS NOT NULL AND content_zh IS NULL;"

# 查看所有全文翻譯
sqlite3 data/pipeline.db "SELECT id, title, lead_zh FROM articles WHERE source='mainichi' AND content_zh IS NOT NULL;" -column -header
```

## 注意事項

### 翻譯模式

- **摘要翻譯**（預設）：快速、省 tokens，適合大量文章索引
- **全文翻譯**（--full）：完整、耗 tokens，建議先用 `--limit` 或 `--id` 測試
- 兩種模式不衝突，可以先摘要翻譯，之後再用 `--id` + `--full` 補全文翻譯

### ID 選擇器

- 使用 `--id` 參數時，**不限制文章狀態**，可以重新翻譯已翻譯的文章
- ID 選擇器支援靈活組合：單一、多個、範圍、混合
- 範圍選取包含起始和結束 ID（`1:3` = 1, 2, 3）
- `--id` 優先於 `--limit`，兩者同時出現時 `--limit` 會被忽略

### 其他

- 翻譯後的文章可以用 `npm run status -- --source [source]` 檢查統計
- 失敗的文章可以用 `npm run retry -- --source [source]` 重試
- 使用 `--id` 重新翻譯會**覆蓋**原有的翻譯內容
