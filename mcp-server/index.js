#!/usr/bin/env node
/**
 * News Pipeline MCP Server
 *
 * 提供 Claude Desktop 存取 pipeline 功能的 MCP 介面
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

import { initDB, addUrls, getStats, getSources, retryErrors, closeDB, getPendingArticles } from '../src/utils/db.js';
import { loadConfig, listSources, getOutputDir, checkLoginStatus, detectSourceFromUrl, createSourceConfig } from '../src/utils/config.js';
import { runDownload } from '../src/download.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 建立 MCP Server
const server = new Server(
  {
    name: 'news-pipeline',
    version: '0.1.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

// === Tools ===

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'list_sources',
        description: '列出所有可用的來源設定',
        inputSchema: {
          type: 'object',
          properties: {},
          required: [],
        },
      },
      {
        name: 'get_status',
        description: '取得文章處理狀態統計',
        inputSchema: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              description: '來源 ID（可選，不指定則顯示所有來源）',
            },
          },
          required: [],
        },
      },
      {
        name: 'add_urls',
        description: '新增 URL 到待下載清單',
        inputSchema: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              description: '來源 ID',
            },
            urls: {
              type: 'array',
              items: { type: 'string' },
              description: 'URL 陣列',
            },
          },
          required: ['source', 'urls'],
        },
      },
      {
        name: 'run_download',
        description: '執行下載待處理的文章',
        inputSchema: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              description: '來源 ID',
            },
            limit: {
              type: 'number',
              description: '下載數量限制（可選）',
            },
          },
          required: ['source'],
        },
      },
      {
        name: 'retry_errors',
        description: '將錯誤狀態的文章重設為待處理',
        inputSchema: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              description: '來源 ID',
            },
          },
          required: ['source'],
        },
      },
      {
        name: 'check_login_status',
        description: '檢查來源的登入狀態（是否需要認證、cookies 是否有效等）',
        inputSchema: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              description: '來源 ID',
            },
          },
          required: ['source'],
        },
      },
      {
        name: 'detect_source_from_url',
        description: '從 URL 自動偵測對應的來源 ID。如果找到匹配的來源，返回來源資訊；如果未找到，提供創建新來源的建議',
        inputSchema: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: '文章 URL',
            },
          },
          required: ['url'],
        },
      },
      {
        name: 'create_source_config',
        description: '創建新的來源配置檔。用於為新網站建立下載配置',
        inputSchema: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              description: '來源 ID（只能包含小寫字母、數字和連字號，如 "nytimes", "bbc-news"）',
            },
            displayName: {
              type: 'string',
              description: '顯示名稱（可選，如 "New York Times"）',
            },
            baseUrl: {
              type: 'string',
              description: '網站根網址（如 "https://www.nytimes.com"）',
            },
            authType: {
              type: 'string',
              enum: ['none', 'cookies'],
              description: '認證類型：none（公開網站）或 cookies（需要登入），預設為 none',
            },
            extractMethod: {
              type: 'string',
              enum: ['readability', 'selector', 'full'],
              description: '內容提取方法：readability（自動提取，推薦）、selector（CSS 選擇器）、full（完整頁面），預設為 readability',
            },
            extractSelector: {
              type: 'string',
              description: 'CSS 選擇器（當 extractMethod 為 selector 時需要，如 "article.main-content"）',
            },
            waitFor: {
              type: 'number',
              description: '頁面載入等待時間（毫秒），預設為 2000',
            },
          },
          required: ['source', 'baseUrl'],
        },
      },
      {
        name: 'apply_lead_config',
        description: '套用引言提取配置到來源設定檔',
        inputSchema: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              description: '來源 ID',
            },
            prompt: {
              type: 'string',
              description: '引言提取提示詞',
            },
          },
          required: ['source', 'prompt'],
        },
      },
      {
        name: 'setup_source',
        description: '設定新來源的完整流程。會自動偵測 URL、建立設定、檢查登入狀態，並引導用戶完成設定',
        inputSchema: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: '範例文章 URL（用於偵測來源）',
            },
            source: {
              type: 'string',
              description: '來源 ID（可選，若不提供會從 URL 自動產生）',
            },
            displayName: {
              type: 'string',
              description: '顯示名稱（可選）',
            },
            requiresLogin: {
              type: 'boolean',
              description: '是否需要登入（可選，預設 false）',
            },
            useConnect: {
              type: 'boolean',
              description: '是否使用 Chrome connect 模式繞過 Cloudflare（可選，預設 false）',
            },
          },
          required: ['url'],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case 'list_sources': {
        const configSources = await listSources();
        const dbSources = await getSources();
        const allSources = [...new Set([...configSources, ...dbSources])];
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ sources: allSources }, null, 2),
            },
          ],
        };
      }

      case 'get_status': {
        const stats = await getStats(args?.source || null);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(stats, null, 2),
            },
          ],
        };
      }

      case 'add_urls': {
        if (!args?.source || !args?.urls) {
          throw new Error('缺少必要參數: source, urls');
        }
        const added = await addUrls(args.source, args.urls);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ added, total: args.urls.length }, null, 2),
            },
          ],
        };
      }

      case 'run_download': {
        if (!args?.source) {
          throw new Error('缺少必要參數: source');
        }

        // 先檢查登入狀態
        const loginStatus = await checkLoginStatus(args.source);
        if (loginStatus.needsLogin) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  error: 'LOGIN_REQUIRED',
                  message: loginStatus.message,
                  action: `請先執行登入: npm run login -- --source ${args.source} --connect`,
                  hint: '登入完成後再執行下載',
                }, null, 2),
              },
            ],
          };
        }

        // 檢查是否有待處理的文章
        const pending = await getPendingArticles(args.source, 'pending', 1);
        if (pending.length === 0) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  message: '沒有待下載的文章',
                  hint: '請先使用 add_urls 新增文章 URL',
                }, null, 2),
              },
            ],
          };
        }

        const result = await runDownload(args.source, { limit: args.limit });

        // 如果有失敗，提供提示
        if (result.failed > 0) {
          result.hint = `有 ${result.failed} 篇文章下載失敗，可使用 retry_errors 重試`;
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      }

      case 'retry_errors': {
        if (!args?.source) {
          throw new Error('缺少必要參數: source');
        }
        const count = await retryErrors(args.source);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ count }, null, 2),
            },
          ],
        };
      }

      case 'check_login_status': {
        if (!args?.source) {
          throw new Error('缺少必要參數: source');
        }
        const status = await checkLoginStatus(args.source);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(status, null, 2),
            },
          ],
        };
      }

      case 'detect_source_from_url': {
        if (!args?.url) {
          throw new Error('缺少必要參數: url');
        }
        const result = await detectSourceFromUrl(args.url);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      }

      case 'create_source_config': {
        if (!args?.source || !args?.baseUrl) {
          throw new Error('缺少必要參數: source, baseUrl');
        }
        const result = await createSourceConfig(args);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      }

      case 'apply_lead_config': {
        if (!args?.source || !args?.prompt) {
          throw new Error('缺少必要參數: source, prompt');
        }

        const configPath = path.join(__dirname, '../configs', `${args.source}.json`);
        const config = await loadConfig(args.source);

        // 更新配置
        config.extract = config.extract || {};
        config.extract.lead = {
          enabled: true,
          prompt: args.prompt,
        };

        await fs.writeFile(configPath, JSON.stringify(config, null, 2) + '\n');

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  status: 'success',
                  message: `已更新 configs/${args.source}.json`,
                  config: config.extract.lead,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case 'setup_source': {
        if (!args?.url) {
          throw new Error('缺少必要參數: url');
        }

        const steps = [];
        const nextActions = [];

        // Step 1: 偵測來源
        const detected = await detectSourceFromUrl(args.url);

        if (detected.found) {
          // 來源已存在
          steps.push({
            step: 1,
            action: '偵測來源',
            result: `已存在來源: ${detected.source}`,
          });

          // 檢查登入狀態
          const loginStatus = await checkLoginStatus(detected.source);
          steps.push({
            step: 2,
            action: '檢查登入狀態',
            result: loginStatus.message,
          });

          if (loginStatus.needsLogin) {
            nextActions.push({
              action: 'LOGIN',
              command: `npm run login -- --source ${detected.source} --connect`,
              description: '請執行登入以取得 cookies',
            });
          }

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  status: 'SOURCE_EXISTS',
                  source: detected.source,
                  steps,
                  nextActions,
                  hint: loginStatus.needsLogin
                    ? '來源已存在但需要登入，請先完成登入'
                    : '來源已存在且已登入，可以直接使用 add_urls 新增文章',
                }, null, 2),
              },
            ],
          };
        }

        // Step 1: 來源不存在，建立新來源
        const hostname = new URL(args.url).hostname.replace('www.', '');
        const sourceId = args.source || hostname.replace(/\./g, '-');
        const displayName = args.displayName || hostname;

        steps.push({
          step: 1,
          action: '偵測來源',
          result: `未找到來源，將建立新來源: ${sourceId}`,
        });

        // Step 2: 建立設定檔
        await createSourceConfig({
          source: sourceId,
          baseUrl: `https://${new URL(args.url).hostname}`,
          displayName,
          authType: args.requiresLogin ? 'cookies' : 'none',
        });

        steps.push({
          step: 2,
          action: '建立設定檔',
          result: `已建立 configs/${sourceId}.json`,
        });

        // Step 3: 如果需要 useConnect，更新設定
        if (args.useConnect) {
          const configPath = path.join(__dirname, '../configs', `${sourceId}.json`);
          const config = JSON.parse(await fs.readFile(configPath, 'utf-8'));
          config.browser = { useConnect: true };
          config.extract.waitUntil = 'domcontentloaded';
          config.extract.waitFor = 5000;
          await fs.writeFile(configPath, JSON.stringify(config, null, 2) + '\n');

          steps.push({
            step: 3,
            action: '設定 Cloudflare 繞過',
            result: '已啟用 useConnect 模式',
          });
        }

        // 決定下一步動作
        if (args.requiresLogin) {
          nextActions.push({
            action: 'LOGIN',
            command: `npm run login -- --source ${sourceId} --connect`,
            description: '請執行登入以取得 cookies（需先關閉所有 Chrome 視窗）',
          });
        }

        nextActions.push({
          action: 'ADD_URLS',
          command: `使用 add_urls 工具新增文章 URL`,
          description: '登入完成後，新增要下載的文章 URL',
        });

        nextActions.push({
          action: 'DOWNLOAD',
          command: `使用 run_download 工具開始下載`,
          description: '新增 URL 後，開始下載文章',
        });

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                status: 'SOURCE_CREATED',
                source: sourceId,
                configPath: `configs/${sourceId}.json`,
                steps,
                nextActions,
                hint: args.requiresLogin
                  ? '來源已建立，請先執行登入指令'
                  : '來源已建立，可以使用 add_urls 新增文章 URL',
              }, null, 2),
            },
          ],
        };
      }

      default:
        throw new Error(`未知的 tool: ${name}`);
    }
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `錯誤: ${error.message}`,
        },
      ],
      isError: true,
    };
  }
});

// === Resources ===

server.setRequestHandler(ListResourcesRequestSchema, async () => {
  const sources = await listSources();
  const resources = [];

  // 設定檔 resources
  for (const source of sources) {
    resources.push({
      uri: `config://${source}`,
      name: `${source} 設定`,
      description: `來源 ${source} 的設定檔`,
      mimeType: 'application/json',
    });
  }

  // 文章 resources（列出已下載的文章）
  for (const source of sources) {
    const outputDir = getOutputDir(source);
    try {
      const files = await fs.readdir(outputDir);
      for (const file of files) {
        if (file.endsWith('.md')) {
          resources.push({
            uri: `article://${source}/${file}`,
            name: file,
            description: `${source} - ${file}`,
            mimeType: 'text/markdown',
          });
        }
      }
    } catch {
      // 目錄不存在，跳過
    }
  }

  return { resources };
});

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const { uri } = request.params;

  // 解析 URI
  const configMatch = uri.match(/^config:\/\/(.+)$/);
  if (configMatch) {
    const source = configMatch[1];
    const config = await loadConfig(source);
    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(config, null, 2),
        },
      ],
    };
  }

  const articleMatch = uri.match(/^article:\/\/([^/]+)\/(.+)$/);
  if (articleMatch) {
    const [, source, filename] = articleMatch;
    const outputDir = getOutputDir(source);
    const filePath = path.join(outputDir, filename);
    const content = await fs.readFile(filePath, 'utf-8');
    return {
      contents: [
        {
          uri,
          mimeType: 'text/markdown',
          text: content,
        },
      ],
    };
  }

  throw new Error(`無法解析 URI: ${uri}`);
});

// === 啟動 Server ===

async function main() {
  await initDB();

  const transport = new StdioServerTransport();
  await server.connect(transport);

  // 處理結束信號
  process.on('SIGINT', async () => {
    await closeDB();
    process.exit(0);
  });
}

main().catch((error) => {
  console.error('MCP Server 錯誤:', error);
  process.exit(1);
});
