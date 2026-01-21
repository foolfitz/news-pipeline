import initSqlJs from 'sql.js';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '../../data/pipeline.db');

let db = null;

// 初始化資料庫
export async function initDB() {
  if (db) return db;

  const SQL = await initSqlJs();

  // 嘗試載入現有資料庫
  try {
    const buffer = await fs.readFile(DB_PATH);
    db = new SQL.Database(buffer);
    // 確保新表存在（migration）
    await migrateDB();
  } catch (e) {
    // 檔案不存在，建立新資料庫
    db = new SQL.Database();
    await createTables();
  }

  return db;
}

// 建立資料表
async function createTables() {
  // 來源表
  db.run(`
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      display_name TEXT,
      base_url TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 文章表
  db.run(`
    CREATE TABLE IF NOT EXISTS articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT,
      author TEXT,
      published_at TEXT,
      summary TEXT,
      content_html TEXT,
      content_md TEXT,
      filename TEXT,
      status TEXT DEFAULT 'pending',
      error TEXT,
      downloaded_at TEXT,
      cleaned_at TEXT,
      summarized_at TEXT,
      uploaded_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(source, url),
      FOREIGN KEY (source) REFERENCES sources(id)
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_articles_source ON articles(source)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_articles_status ON articles(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_articles_source_status ON articles(source, status)`);

  await saveDB();
}

// 資料庫遷移（為現有資料庫新增缺少的表和欄位）
async function migrateDB() {
  // 檢查 sources 表是否存在
  const tablesStmt = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='sources'`);
  const hasSourcesTable = tablesStmt.step();
  tablesStmt.free();

  if (!hasSourcesTable) {
    db.run(`
      CREATE TABLE sources (
        id TEXT PRIMARY KEY,
        display_name TEXT,
        base_url TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await saveDB();
  }

  // 檢查 articles 表是否有新欄位
  const columnsStmt = db.prepare(`PRAGMA table_info(articles)`);
  const existingColumns = new Set();
  while (columnsStmt.step()) {
    const row = columnsStmt.getAsObject();
    existingColumns.add(row.name);
  }
  columnsStmt.free();

  const newColumns = [
    { name: 'author', type: 'TEXT' },
    { name: 'published_at', type: 'TEXT' },
    { name: 'summary', type: 'TEXT' },
    { name: 'content_html', type: 'TEXT' },
    { name: 'content_md', type: 'TEXT' },
    // 引言與翻譯欄位
    { name: 'lead', type: 'TEXT' },
    { name: 'lead_zh', type: 'TEXT' },
    { name: 'summary_zh', type: 'TEXT' },
    { name: 'content_zh', type: 'TEXT' },
    { name: 'translated_at', type: 'TEXT' },
  ];

  for (const col of newColumns) {
    if (!existingColumns.has(col.name)) {
      db.run(`ALTER TABLE articles ADD COLUMN ${col.name} ${col.type}`);
    }
  }

  await saveDB();
}

// 儲存資料庫到檔案
export async function saveDB() {
  if (!db) return;

  const data = db.export();
  const buffer = Buffer.from(data);

  // 確保目錄存在
  await fs.mkdir(path.dirname(DB_PATH), { recursive: true });
  await fs.writeFile(DB_PATH, buffer);
}

// 關閉資料庫
export async function closeDB() {
  if (db) {
    await saveDB();
    db.close();
    db = null;
  }
}

// === 來源操作 ===

// 新增或更新來源
export async function upsertSource(id, { display_name = null, base_url = null } = {}) {
  await initDB();

  db.run(`
    INSERT INTO sources (id, display_name, base_url)
    VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      display_name = COALESCE(excluded.display_name, display_name),
      base_url = COALESCE(excluded.base_url, base_url)
  `, [id, display_name, base_url]);

  await saveDB();
}

// 取得來源資訊
export async function getSource(id) {
  await initDB();

  const stmt = db.prepare(`SELECT * FROM sources WHERE id = ?`);
  stmt.bind([id]);

  let source = null;
  if (stmt.step()) {
    source = stmt.getAsObject();
  }
  stmt.free();

  return source;
}

// 取得所有來源
export async function getAllSources() {
  await initDB();

  const stmt = db.prepare(`SELECT * FROM sources ORDER BY id`);
  const sources = [];

  while (stmt.step()) {
    sources.push(stmt.getAsObject());
  }
  stmt.free();

  return sources;
}

// 取得所有來源 ID（從 articles 表，向後相容）
export async function getSources() {
  await initDB();

  const stmt = db.prepare(`SELECT DISTINCT source FROM articles`);
  const sources = [];

  while (stmt.step()) {
    sources.push(stmt.get()[0]);
  }
  stmt.free();

  return sources;
}

// === 文章操作 ===

// 新增 URLs
export async function addUrls(source, urls) {
  await initDB();

  let added = 0;
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO articles (source, url, status)
    VALUES (?, ?, 'pending')
  `);

  for (const url of urls) {
    stmt.run([source, url.trim()]);
    if (db.getRowsModified() > 0) {
      added++;
    }
  }
  stmt.free();

  await saveDB();
  return added;
}

// 取得待處理的文章
export async function getPendingArticles(source, status = 'pending', limit = null) {
  await initDB();

  let sql = `SELECT * FROM articles WHERE source = ? AND status = ?`;
  const params = [source, status];

  if (limit) {
    sql += ` LIMIT ?`;
    params.push(limit);
  }

  const stmt = db.prepare(sql);
  stmt.bind(params);

  const articles = [];
  while (stmt.step()) {
    articles.push(stmt.getAsObject());
  }
  stmt.free();

  return articles;
}

// 更新文章狀態
export async function updateArticle(id, updates) {
  await initDB();

  const fields = [];
  const values = [];

  for (const [key, value] of Object.entries(updates)) {
    fields.push(`${key} = ?`);
    values.push(value);
  }

  values.push(id);

  db.run(`UPDATE articles SET ${fields.join(', ')} WHERE id = ?`, values);
  await saveDB();
}

// 根據 ID 取得文章
export async function getArticleById(id) {
  await initDB();

  const stmt = db.prepare(`SELECT * FROM articles WHERE id = ?`);
  stmt.bind([id]);

  let article = null;
  if (stmt.step()) {
    article = stmt.getAsObject();
  }
  stmt.free();

  return article;
}

// 根據 URL 取得文章
export async function getArticleByUrl(source, url) {
  await initDB();

  const stmt = db.prepare(`SELECT * FROM articles WHERE source = ? AND url = ?`);
  stmt.bind([source, url]);

  let article = null;
  if (stmt.step()) {
    article = stmt.getAsObject();
  }
  stmt.free();

  return article;
}

// 取得文章（含來源 display_name）
export async function getArticlesWithSource(source = null, status = null, limit = null) {
  await initDB();

  let sql = `
    SELECT a.*, s.display_name as source_name
    FROM articles a
    LEFT JOIN sources s ON a.source = s.id
    WHERE 1=1
  `;
  const params = [];

  if (source) {
    sql += ` AND a.source = ?`;
    params.push(source);
  }

  if (status) {
    sql += ` AND a.status = ?`;
    params.push(status);
  }

  sql += ` ORDER BY a.created_at DESC`;

  if (limit) {
    sql += ` LIMIT ?`;
    params.push(limit);
  }

  const stmt = db.prepare(sql);
  if (params.length > 0) {
    stmt.bind(params);
  }

  const articles = [];
  while (stmt.step()) {
    articles.push(stmt.getAsObject());
  }
  stmt.free();

  return articles;
}

// 取得統計
export async function getStats(source = null) {
  await initDB();

  let sql = `
    SELECT source, status, COUNT(*) as count
    FROM articles
  `;

  if (source) {
    sql += ` WHERE source = ?`;
  }

  sql += ` GROUP BY source, status`;

  const stmt = db.prepare(sql);
  if (source) {
    stmt.bind([source]);
  }

  const stats = {};
  while (stmt.step()) {
    const row = stmt.getAsObject();
    if (!stats[row.source]) {
      stats[row.source] = { total: 0, pending: 0, downloaded: 0, done: 0, error: 0 };
    }
    stats[row.source][row.status] = row.count;
    stats[row.source].total += row.count;
  }
  stmt.free();

  return stats;
}

// 重試錯誤
export async function retryErrors(source) {
  await initDB();

  db.run(`
    UPDATE articles
    SET status = 'pending', error = NULL
    WHERE source = ? AND status = 'error'
  `, [source]);

  const count = db.getRowsModified();
  await saveDB();

  return count;
}
