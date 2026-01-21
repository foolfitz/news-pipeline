---
name: setup-lead-extraction
description: 為新聞來源配置引言提取規則。分析已下載的樣本文章，識別引言模式，生成配置建議。使用當需要為新的 source 設定引言特徵時。
argument-hint: "[source-name]"
disable-model-invocation: true
user-invocable: true
allowed-tools: Read, Bash(sqlite3:*, node:*), mcp__news-pipeline__apply_lead_config
context: fork
agent: general-purpose
---

# 引言提取配置設定

為 **$ARGUMENTS** 來源配置引言提取規則。

## 工作流程

### 1. 檢查配置狀態

讀取 `configs/$ARGUMENTS.json`，檢查是否已有 `extract.lead.prompt` 配置。

如果已配置，顯示當前提示詞並詢問是否要更新。

### 2. 取得樣本文章

使用 SQLite 查詢已下載的文章（status='downloaded'），限制 3 篇：

```bash
sqlite3 data/pipeline.db "SELECT id, title, content_md FROM articles WHERE source='$ARGUMENTS' AND status='downloaded' LIMIT 3;"
```

如果沒有樣本文章，提示用戶先執行：
```bash
npm run download -- --source $ARGUMENTS
```

### 3. 分析引言模式

對於每篇樣本文章，分析以下特徵：

1. **位置**：引言在文章的哪裡？（標題後第一段？）
2. **格式特徵**：
   - 是否有特殊縮排？（如全形空格　）
   - 是否有特殊符號或標記？
   - 字體是否不同？（粗體、斜體）
3. **長度**：通常幾句話？幾個字？
4. **風格**：濃縮型摘要 vs 引導性開頭
5. **區隔**：如何與正文區分？

### 4. 提取引言範例

從每篇文章中提取你認為的引言，並列出：

```
文章 1：
引言：[提取的引言文字]

文章 2：
引言：[提取的引言文字]

文章 3：
引言：[提取的引言文字]
```

### 5. 生成提示詞

根據分析結果，撰寫一個清晰的提示詞，用於指導後續的 AI 從新文章中提取引言。

提示詞格式範例：
- 日文報紙：「提取文章開頭使用全形空格（　）縮排的第一段作為引言。引言通常是 1-3 句話，濃縮全文重點。」
- 英文報紙：「Extract the first paragraph after the headline, typically in bold or italic, that summarizes the key points of the article.」
- 部落格：「提取文章標題後的第一段落作為引言。通常直接開始，沒有特殊格式。」

### 6. 套用配置

使用 MCP tool `apply_lead_config` 將提示詞寫入配置檔：

```javascript
mcp__news-pipeline__apply_lead_config({
  source: "$ARGUMENTS",
  prompt: "[你生成的提示詞]"
})
```

### 7. 驗證

讀取更新後的 `configs/$ARGUMENTS.json`，確認配置已正確寫入。

## 輸出格式

最後提供一個總結：

```
✅ 引言配置設定完成！

來源：$ARGUMENTS
樣本數：3 篇
引言特徵：[簡述]

生成的提示詞：
「[提示詞內容]」

已寫入：configs/$ARGUMENTS.json

現在可以使用 /translate-articles 來翻譯文章。
```

## 注意事項

- 如果樣本文章太少（<2 篇），建議先下載更多
- 不同類型的媒體（報紙、雜誌、部落格）引言特徵可能差異很大
- 提示詞要足夠具體，但不要過度依賴特定文章的內容
