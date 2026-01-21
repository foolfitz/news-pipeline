# SQLite 查詢指令說明

本文件說明如何使用 `sqlite3` 命令列工具查詢 `data/pipeline.db` 資料庫中的文章內容。

## 安裝 sqlite3

```bash
# Ubuntu/Debian
sudo apt-get install sqlite3

# macOS
brew install sqlite3
```

## 基本查詢指令

### 1. 查看所有文章列表

```bash
sqlite3 data/pipeline.db "SELECT id, title, status, downloaded_at FROM articles ORDER BY id;"
```

### 2. 查看特定來源的文章

```bash
sqlite3 data/pipeline.db "SELECT id, title, status FROM articles WHERE source='mainichi';"
```

### 3. 查看文章的完整 Markdown 內容

```bash
# 直接輸出到終端機
sqlite3 data/pipeline.db "SELECT content_md FROM articles WHERE id=1;"

# 輸出到檔案
sqlite3 data/pipeline.db "SELECT content_md FROM articles WHERE id=1;" > article.md

# 查看前 30 行
sqlite3 data/pipeline.db "SELECT content_md FROM articles WHERE id=1;" | head -30
```

### 4. 查看文章的詳細資訊

```bash
sqlite3 data/pipeline.db "SELECT id, title, url, author, published_at, status FROM articles WHERE id=1;"
```

### 5. 查看文章的 HTML 原始內容

```bash
sqlite3 data/pipeline.db "SELECT content_html FROM articles WHERE id=1;"
```

### 6. 查看所有欄位資訊

```bash
sqlite3 data/pipeline.db "SELECT * FROM articles WHERE id=1;"
```

## 進入互動模式

### 啟動互動模式

```bash
sqlite3 data/pipeline.db
```

### 常用互動命令

```sql
-- 查看所有表
.tables

-- 查看 articles 表結構
.schema articles

-- 設定欄位顯示模式（更易讀）
.mode column

-- 顯示欄位名稱
.headers on

-- 設定輸出寬度
.width 5 50 15 25

-- 離開
.quit
```

### 互動模式下的查詢範例

```sql
-- 設定顯示格式
.mode column
.headers on

-- 查看第一筆文章的所有欄位
SELECT * FROM articles LIMIT 1;

-- 查看文章內容（分頁顯示）
.mode list
SELECT content_md FROM articles WHERE id=1;

-- 查看統計
.mode column
SELECT source, status, COUNT(*) as count
FROM articles
GROUP BY source, status;

-- 搜尋標題
SELECT id, title
FROM articles
WHERE title LIKE '%ベネズエラ%';

-- 查看特定來源的文章
SELECT id, title, status, downloaded_at
FROM articles
WHERE source='mainichi'
ORDER BY downloaded_at DESC;
```

## 實用查詢指令

### 處理統計

```bash
# 查看各來源的處理統計
sqlite3 data/pipeline.db "SELECT source, status, COUNT(*) as count FROM articles GROUP BY source, status;"

# 查看總統計
sqlite3 data/pipeline.db "SELECT status, COUNT(*) as count FROM articles GROUP BY status;"
```

### 最近的文章

```bash
# 查看最近下載的 5 篇文章
sqlite3 data/pipeline.db "SELECT id, title, downloaded_at FROM articles ORDER BY downloaded_at DESC LIMIT 5;"

# 查看最近新增的 URL
sqlite3 data/pipeline.db "SELECT id, title, created_at, status FROM articles ORDER BY created_at DESC LIMIT 5;"
```

### 錯誤處理

```bash
# 查看失敗的文章
sqlite3 data/pipeline.db "SELECT id, title, error FROM articles WHERE status='error';"

# 查看失敗文章的 URL
sqlite3 data/pipeline.db "SELECT id, url, error FROM articles WHERE status='error';"
```

### 搜尋功能

```bash
# 根據標題搜尋
sqlite3 data/pipeline.db "SELECT id, title FROM articles WHERE title LIKE '%關鍵字%';"

# 根據內容搜尋
sqlite3 data/pipeline.db "SELECT id, title FROM articles WHERE content_md LIKE '%關鍵字%';"

# 根據 URL 搜尋
sqlite3 data/pipeline.db "SELECT id, title, url FROM articles WHERE url LIKE '%domain.com%';"
```

### 匯出資料

```bash
# 匯出為 CSV
sqlite3 data/pipeline.db << EOF
.mode csv
.headers on
.output articles.csv
SELECT id, source, title, url, status, downloaded_at FROM articles;
.quit
EOF

# 匯出特定來源的文章列表
sqlite3 data/pipeline.db << EOF
.mode csv
.headers on
.output mainichi_articles.csv
SELECT id, title, url, status, downloaded_at FROM articles WHERE source='mainichi';
.quit
EOF
```

### 批次匯出文章內容

```bash
# 將所有文章內容匯出為個別檔案
sqlite3 data/pipeline.db "SELECT id, content_md FROM articles WHERE source='mainichi';" | \
while IFS='|' read -r id content; do
  echo "$content" > "article_${id}.md"
done
```

## 資料庫結構

### articles 表結構

| 欄位 | 類型 | 說明 |
|------|------|------|
| `id` | INTEGER | 主鍵，自動遞增 |
| `source` | TEXT | 來源 ID (如 'mainichi') |
| `url` | TEXT | 文章 URL |
| `title` | TEXT | 文章標題 |
| `author` | TEXT | 作者 |
| `published_at` | TEXT | 發布日期 (ISO 8601) |
| `summary` | TEXT | 摘要 |
| `content_html` | TEXT | 原始 HTML 內容 |
| `content_md` | TEXT | Markdown 格式內容 |
| `filename` | TEXT | 輸出檔案名稱 |
| `status` | TEXT | 處理狀態 |
| `error` | TEXT | 錯誤訊息 |
| `downloaded_at` | TEXT | 下載時間 |
| `cleaned_at` | TEXT | 清洗時間 |
| `summarized_at` | TEXT | 摘要時間 |
| `uploaded_at` | TEXT | 上傳時間 |
| `created_at` | TEXT | 建立時間 |

### 狀態值 (status)

- `pending` - 待下載
- `downloaded` - 已下載
- `cleaned` - 已清洗
- `summarized` - 已摘要
- `done` - 完成
- `error` - 錯誤

### sources 表結構

| 欄位 | 類型 | 說明 |
|------|------|------|
| `id` | TEXT | 來源 ID (主鍵) |
| `display_name` | TEXT | 顯示名稱 |
| `base_url` | TEXT | 網站根網址 |
| `created_at` | TEXT | 建立時間 |

## 進階查詢範例

### Join 查詢（含來源名稱）

```bash
# 查看文章及其來源名稱
sqlite3 data/pipeline.db "
SELECT a.id, a.title, s.display_name, a.status
FROM articles a
LEFT JOIN sources s ON a.source = s.id
ORDER BY a.downloaded_at DESC
LIMIT 10;
"
```

### 統計分析

```bash
# 每個來源的文章數量
sqlite3 data/pipeline.db "
SELECT s.display_name, COUNT(a.id) as article_count
FROM sources s
LEFT JOIN articles a ON s.id = a.source
GROUP BY s.id
ORDER BY article_count DESC;
"

# 每日下載統計
sqlite3 data/pipeline.db "
SELECT DATE(downloaded_at) as date, COUNT(*) as count
FROM articles
WHERE downloaded_at IS NOT NULL
GROUP BY date
ORDER BY date DESC;
"
```

### 條件過濾

```bash
# 查看今天下載的文章
sqlite3 data/pipeline.db "
SELECT id, title, downloaded_at
FROM articles
WHERE DATE(downloaded_at) = DATE('now')
ORDER BY downloaded_at DESC;
"

# 查看特定日期範圍的文章
sqlite3 data/pipeline.db "
SELECT id, title, downloaded_at
FROM articles
WHERE downloaded_at BETWEEN '2026-01-01' AND '2026-01-31'
ORDER BY downloaded_at DESC;
"
```

## 提示與技巧

1. **使用管道 (pipe)** 配合其他工具：
   ```bash
   sqlite3 data/pipeline.db "SELECT content_md FROM articles WHERE id=1;" | less
   sqlite3 data/pipeline.db "SELECT title FROM articles;" | grep "關鍵字"
   ```

2. **格式化輸出**：
   ```bash
   sqlite3 -column -header data/pipeline.db "SELECT id, title, status FROM articles LIMIT 5;"
   ```

3. **輸出為 JSON**（需要 sqlite3 3.33+）：
   ```bash
   sqlite3 data/pipeline.db "SELECT json_object('id', id, 'title', title, 'url', url) FROM articles WHERE id=1;"
   ```

4. **備份資料庫**：
   ```bash
   sqlite3 data/pipeline.db ".backup data/pipeline_backup.db"
   ```

5. **查看資料庫大小**：
   ```bash
   ls -lh data/pipeline.db
   ```
