# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

News Pipeline is an automated content collection and processing system for downloading, cleaning, summarizing, and archiving articles from multiple sources (both paid and free websites). Built with Node.js (ESM), Playwright, and SQLite.

## Common Commands

### Installation
```bash
npm install
npx playwright install chromium
```

### Managing Sources

```bash
# Login to a source and save cookies
npm run login -- --source <source>

# Login using system Chrome (supports Google OAuth, requires closing all Chrome windows first)
npm run login -- --source <source> --connect

# Add URLs to download queue
npm run add-urls -- --source <source> --file data/sources/urls.txt
npm run add-urls -- --source <source> --url "https://example.com/article"

# Check processing status
npm run status -- --source <source>

# Retry failed articles
npm run retry -- --source <source>
```

### Running Pipeline Stages

```bash
# Run entire pipeline
npm run pipeline -- --source <source>

# Run individual stages
npm run download -- --source <source> [--limit <n>]
npm run clean -- --source <source>
npm run summarize -- --source <source>
npm run upload -- --source <source>
```

### Translation (Claude Code Skills)

**IMPORTANT**: Translation is handled via Claude Code skills (`.claude/skills/`), NOT npm scripts.

```bash
# Setup lead extraction for a new source (first time only)
/setup-lead-extraction <source>

# Translate articles - Summary mode (default, ~200 chars Chinese summary)
/translate-articles <source>
/translate-articles <source> --limit 5

# Translate articles - Full mode (extract lead + translate lead + full content)
/translate-articles <source> --full
/translate-articles <source> --id 1 --full
/translate-articles <source> --id 1:5 --full       # Range: IDs 1-5
/translate-articles <source> --id 1,3,5 --full     # Multiple IDs
/translate-articles <source> --id 1,3,5:8 --full   # Mixed: 1,3,5,6,7,8
```

### MCP Server

```bash
# Run MCP server locally
npm run mcp

# Add to Claude Code CLI
claude mcp add news-pipeline -- node mcp-server/index.js
```

## Architecture

### Data Flow & State Machine

The pipeline uses **SQLite (`data/pipeline.db`) as the single source of truth** for all article metadata and content. Markdown files in `data/output/` are auxiliary outputs for human readability.

**State Machine:**
```
pending → downloaded → translated → cleaned → summarized → done
   ↓         ↓            ↓           ↓           ↓
   └─────────┴────────────┴───────────┴───────────┴─────→ error
```

Each stage updates the article status and timestamps in SQLite. Failed articles can be retried with `npm run retry`.

**Note**: `translated` is an optional stage handled by Claude Code skills, not the main pipeline.

### Source Configuration

Each source requires a config file in `configs/{source}.json`:

```json
{
  "name": "source-id",
  "displayName": "Human-readable name",
  "baseUrl": "https://example.com",
  "auth": {
    "type": "cookies",
    "cookieFile": "./cookies/source-id.json",
    "loginUrl": "https://example.com/login"
  },
  "extract": {
    "method": "readability",
    "waitFor": 2000,

    "lead": {
      "enabled": true,
      "prompt": "Extract the first paragraph after the headline, typically marked with specific formatting (e.g., full-width space indentation). The lead usually consists of 1-3 sentences summarizing the article."
    }
  },
  "output": {
    "filenameFrom": "title",
    "removeEmoji": true,
    "frontmatter": true
  }
}
```

**Extract methods:**
- `readability`: Uses Mozilla Readability (default, works for most articles)
- `selector`: Extract specific DOM element via CSS selector
- `full`: Full page body

**Lead extraction** (`extract.lead`):
- Used by `/translate-articles --full` to extract article lead (lede paragraph)
- `enabled`: Set to true to enable lead extraction
- `prompt`: Natural language description of how to identify the lead in articles from this source
- Use `/setup-lead-extraction <source>` to auto-generate this configuration by analyzing sample articles

### Database Schema (SQLite)

**Key tables:**
- `sources`: Source metadata (id, display_name, base_url)
- `articles`: Article content and processing status

**Article fields:**
- Identification: `source`, `url` (unique together)
- Content (original): `title`, `author`, `published_at`, `content_html`, `content_md`
- Content (translated): `lead` (extracted lead), `lead_zh` (Chinese lead), `summary_zh` (Chinese summary), `content_zh` (full Chinese translation)
- Tracking: `status`, `error`, `filename`
- Timestamps: `downloaded_at`, `cleaned_at`, `summarized_at`, `uploaded_at`, `translated_at`

**Translation fields** (added by `/translate-articles`):
- `lead` (TEXT): Extracted lead paragraph from original article (used in full translation mode)
- `lead_zh` (TEXT): Traditional Chinese translation of lead (full translation mode only)
- `summary_zh` (TEXT): AI-generated ~200 char Traditional Chinese summary (summary translation mode)
- `content_zh` (TEXT): Full article translated to Traditional Chinese (full translation mode only)
- `translated_at` (TEXT): ISO timestamp when translation completed

**Database API** (`src/utils/db.js`):
- `addUrls(source, urls)` - Returns count of newly added URLs (deduplicates automatically)
- `getPendingArticles(source, status, limit)` - Get articles by status
- `updateArticle(id, updates)` - Update any article fields
- `getStats(source)` - Get status counts
- `retryErrors(source)` - Reset error → pending

### Authentication

**Cookie-based auth** (most common):
1. Run `npm run login -- --source <source>` to launch Playwright browser
2. Manually login on the site
3. Press Enter to save cookies to `cookies/{source}.json`

**System Chrome mode** (`--connect`):
- Launches your system Chrome with existing profile
- Required for Google OAuth protected sites
- Must close all Chrome windows before running

### Content Extraction

**Download flow** (`src/download.js`):
1. Launch Playwright with cookies
2. Navigate to URL and wait for content
3. Extract using Readability or CSS selector
4. Convert HTML → Markdown with Turndown
5. Save to SQLite + output Markdown file
6. Update status to `downloaded`

**Turndown customization:**
- Preserves code blocks with syntax highlighting
- Custom rules for fenced code blocks

### Adding a New Source

1. Create `configs/newsource.json` based on `configs/_template.json`
2. Run `npm run login -- --source newsource`
3. Add URLs: `npm run add-urls -- --source newsource --file urls.txt`
4. Download: `npm run download -- --source newsource`

### MCP Server Integration

The MCP server (`mcp-server/index.js`) exposes tools for Claude to:
- `list_sources` - List all configured sources
- `get_status` - Get processing statistics
- `add_urls` - Add URLs to download queue
- `run_download` - Execute download stage
- `retry_errors` - Retry failed articles
- `apply_lead_config` - Apply lead extraction configuration to source config file
- `detect_source_from_url` - Auto-detect source from URL
- `create_source_config` - Create new source configuration file
- `check_login_status` - Check login/cookie status for a source

Resources:
- `config://{source}` - Read source config
- `article://{source}/{filename}` - Read downloaded article

### Claude Code Skills

Located in `.claude/skills/`:

**`/setup-lead-extraction`** - Setup lead extraction for a new source
- Analyzes downloaded sample articles
- Identifies common lead paragraph patterns
- Generates `extract.lead.prompt` configuration
- Saves to `configs/{source}.json` via `apply_lead_config` MCP tool

**`/translate-articles`** - Translate articles to Traditional Chinese
- **Summary mode** (default): Generate ~200 char Chinese summary → `summary_zh`
- **Full mode** (`--full`): Extract lead + translate lead + full content → `lead`, `lead_zh`, `content_zh`
- Supports flexible ID selection: `--id 1`, `--id 1,3,5`, `--id 1:5`, `--id 1,3,5:8`
- Can re-translate already translated articles using `--id`

## Technical Stack

- **Runtime**: Node.js with ESM modules
- **Browser automation**: Playwright (Chromium)
- **Content extraction**: @mozilla/readability
- **HTML→Markdown**: Turndown
- **Database**: sql.js (SQLite compiled to WebAssembly, no native dependencies)
- **AI**: @anthropic-ai/sdk (for summarization)
- **MCP**: @modelcontextprotocol/sdk

## Key Implementation Details

- **sql.js** is pure JavaScript SQLite (no C compilation needed), but requires explicit `saveDB()` calls to persist to disk
- **Cookie management**: Playwright saves cookies as JSON; supports both embedded Chromium and system Chrome (`--connect`)
- **Filename sanitization** (`src/utils/filename.js`): Removes emoji, special chars, converts spaces to underscores
- **Error handling**: Failed downloads are marked with `status=error` and `error` message; use retry command to reset
- **Frontmatter**: Optional YAML frontmatter in output Markdown files with metadata
- **Translation via Skills**: Translation is handled by Claude Code skills (`.claude/skills/`), not npm scripts or MCP tools directly
  - Uses current Claude session's model (no separate API key needed)
  - Skills execute SQLite queries directly to update `lead`, `lead_zh`, `summary_zh`, `content_zh` fields
  - Lead extraction uses configurable prompts in `configs/{source}.json` → `extract.lead.prompt`
  - Two modes: summary (fast, ~200 chars) vs full (slow, complete translation)
