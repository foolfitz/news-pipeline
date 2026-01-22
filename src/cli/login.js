#!/usr/bin/env node
/**
 * 登入命令 - 開啟瀏覽器手動登入，儲存 cookies
 *
 * Usage:
 *   npm run login -- --source <source>
 *   npm run login -- --source <source> --chrome    # 使用系統 Chrome（需先關閉所有 Chrome）
 *   npm run login -- --source <source> --connect   # 使用系統 Chrome profile（支援 Google OAuth，需先關閉所有 Chrome）
 */

import { chromium } from 'playwright';
import readline from 'readline';
import { spawn } from 'child_process';
import { loadConfig, saveCookies } from '../utils/config.js';
import { upsertSource } from '../utils/db.js';
import os from 'os';
import path from 'path';

function parseArgs() {
  const args = process.argv.slice(2);
  const options = { source: null, useChrome: false, useConnect: false, profile: 'Default' };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--source' && args[i + 1]) {
      options.source = args[i + 1];
      i++;
    } else if (args[i] === '--chrome') {
      options.useChrome = true;
    } else if (args[i] === '--connect') {
      options.useConnect = true;
    } else if (args[i] === '--profile' && args[i + 1]) {
      options.profile = args[i + 1];
      i++;
    }
  }

  return options;
}

// 取得系統 Chrome user data 路徑
function getChromeUserDataDir() {
  const platform = os.platform();
  const homeDir = os.homedir();

  if (platform === 'linux') {
    return path.join(homeDir, '.config/google-chrome');
  } else if (platform === 'darwin') {
    return path.join(homeDir, 'Library/Application Support/Google/Chrome');
  } else if (platform === 'win32') {
    return path.join(homeDir, 'AppData/Local/Google/Chrome/User Data');
  }

  return null;
}

// 取得系統 Chrome profile 路徑
function getChromeProfilePath() {
  const userDataDir = getChromeUserDataDir();
  return userDataDir ? path.join(userDataDir, 'Default') : null;
}

// 啟動 Chrome 並連接
async function launchAndConnectChrome(profileDir = 'Default', loginUrl = null) {
  const originalUserDataDir = getChromeUserDataDir();
  // 使用專用的 user data 目錄（Chrome 不允許在預設目錄上啟用 remote debugging）
  const tempUserDataDir = path.join(os.tmpdir(), 'news-pipeline-chrome-profile');

  const platform = os.platform();
  let chromeCmd;
  if (platform === 'linux') {
    chromeCmd = 'google-chrome';
  } else if (platform === 'darwin') {
    chromeCmd = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  } else if (platform === 'win32') {
    chromeCmd = 'chrome.exe';
  }

  console.log('正在啟動 Chrome...');
  console.log(`User Data Dir: ${tempUserDataDir} (臨時目錄)`);
  console.log(`Chrome 命令: ${chromeCmd}`);
  console.log('');

  // 複製原始 profile 到臨時目錄（保留瀏覽器指紋，繞過 Cloudflare）
  const originalProfilePath = path.join(originalUserDataDir, profileDir);
  const tempProfilePath = path.join(tempUserDataDir, profileDir);

  console.log(`複製 Chrome profile: ${originalProfilePath} -> ${tempProfilePath}`);
  try {
    const { execSync } = await import('child_process');
    // 建立臨時目錄
    execSync(`mkdir -p "${tempUserDataDir}"`, { stdio: 'ignore' });
    // 複製 profile（排除大型快取檔案以加快速度）
    execSync(`rsync -a --delete --exclude='Cache' --exclude='Code Cache' --exclude='GPUCache' --exclude='Service Worker' --exclude='File System' "${originalProfilePath}/" "${tempProfilePath}/"`, { stdio: 'ignore' });
    console.log('✓ Profile 複製完成');
    // 複製 Local State 檔案（包含 profile 設定）
    const localStateSrc = path.join(originalUserDataDir, 'Local State');
    const localStateDst = path.join(tempUserDataDir, 'Local State');
    execSync(`cp "${localStateSrc}" "${localStateDst}" 2>/dev/null || true`, { stdio: 'ignore' });
  } catch (e) {
    console.log(`警告: 無法複製 profile (${e.message})，將使用空白 profile`);
  }
  console.log('');

  // 啟動 Chrome 參數
  const chromeArgs = [
    `--remote-debugging-port=9222`,
    `--user-data-dir=${tempUserDataDir}`,
    `--profile-directory=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
  ];

  // 如果有登入 URL，直接開啟
  if (loginUrl) {
    chromeArgs.push(loginUrl);
  }

  // 啟動 Chrome（使用 ignore 避免 pipe 阻塞）
  const chromeProcess = spawn(chromeCmd, chromeArgs, {
    detached: true,
    stdio: 'ignore',
  });

  chromeProcess.unref();

  // 等待 Chrome 啟動（延長等待時間）
  let browser = null;
  console.log('等待 Chrome 啟動...');

  for (let i = 0; i < 60; i++) {
    try {
      await new Promise((r) => setTimeout(r, 1000));
      browser = await chromium.connectOverCDP('http://localhost:9222');
      console.log('✓ 已成功連接到 Chrome');
      break;
    } catch (e) {
      if (i % 5 === 0 && i > 0) {
        console.log(`  等待中... (${i}秒)`);
      }
    }
  }

  if (!browser) {
    console.error('');
    console.error('無法連接到 Chrome。可能的原因：');
    console.error('1. Chrome 尚未完全啟動');
    console.error('2. 端口 9222 被佔用');
    console.error('3. Chrome 啟動失敗');
    console.error('');
    console.error('請嘗試：');
    console.error('- 檢查是否所有 Chrome 視窗都已關閉: pkill -9 chrome');
    console.error('- 或使用內建 Chromium: npm run login -- --source mainichi');
    console.error('- 或使用 persistent context: npm run login -- --source mainichi --chrome');
    throw new Error('無法連接到 Chrome');
  }

  return browser;
}

async function main() {
  const { source, useChrome, useConnect, profile } = parseArgs();

  if (!source) {
    console.error('Usage:');
    console.error('  npm run login -- --source <source>');
    console.error('  npm run login -- --source <source> --chrome');
    console.error('  npm run login -- --source <source> --connect');
    console.error('');
    console.error('Options:');
    console.error('  --chrome    使用系統 Chrome（需先關閉所有 Chrome）');
    console.error('  --connect   使用系統 Chrome profile（支援 Google OAuth，需先關閉所有 Chrome）');
    console.error('  --profile   指定 Chrome profile 名稱（預設: Default，可用 chrome://version 查看）');
    console.error('');
    console.error('Example:');
    console.error('  npm run login -- --source mainichi --connect');
    process.exit(1);
  }

  // 載入設定
  let config;
  try {
    config = await loadConfig(source);
  } catch (e) {
    console.error(`錯誤: ${e.message}`);
    process.exit(1);
  }

  if (!config.auth.loginUrl) {
    console.error(`錯誤: 設定檔缺少 auth.loginUrl`);
    process.exit(1);
  }

  console.log(`開啟瀏覽器，請登入 ${config.displayName}...`);
  console.log(`登入頁面: ${config.auth.loginUrl}`);
  if (useConnect) {
    console.log('模式: 連接手動啟動的 Chrome（支援 Google OAuth）');
  } else if (useChrome) {
    console.log('模式: 系統 Chrome');
  }
  console.log('');

  let context;
  let browser = null;

  if (useConnect) {
    // 自動啟動 Chrome 並連接
    try {
      browser = await launchAndConnectChrome(profile, config.auth.loginUrl);
      const contexts = browser.contexts();
      console.log(`找到 ${contexts.length} 個 context`);
      context = contexts[0] || await browser.newContext();
      console.log('已連接到 Chrome');
      console.log('');
    } catch (e) {
      console.error(`錯誤: ${e.message}`);
      process.exit(1);
    }
  } else if (useChrome) {
    // 使用系統 Chrome 的 persistent context
    const profilePath = getChromeProfilePath();
    if (!profilePath) {
      console.error('錯誤: 無法偵測系統 Chrome profile 路徑');
      process.exit(1);
    }

    console.log(`Chrome Profile: ${profilePath}`);
    console.log('');
    console.log('注意: 請先關閉所有 Chrome 視窗，否則可能無法啟動');
    console.log('正在啟動 Chrome...');
    console.log('');

    try {
      // launchPersistentContext 會返回 context，不是 browser
      context = await chromium.launchPersistentContext(profilePath, {
        headless: false,
        channel: 'chrome',
        args: [
          '--disable-blink-features=AutomationControlled',
          '--disable-features=IsolateOrigins,site-per-process',
        ],
      });
      console.log('✓ Chrome 已啟動');
      console.log('');
    } catch (e) {
      console.error('');
      console.error('Chrome 啟動失敗:', e.message);
      console.error('');
      console.error('可能的原因：');
      console.error('1. Chrome 視窗尚未完全關閉');
      console.error('2. Profile 被鎖定');
      console.error('');
      console.error('請嘗試：');
      console.error('  pkill -9 chrome && sleep 2');
      console.error('  npm run login -- --source mainichi --chrome');
      process.exit(1);
    }
  } else {
    // 使用 Playwright 內建 Chromium
    browser = await chromium.launch({ headless: false });
    context = await browser.newContext();
  }

  // 取得或建立頁面
  let page;
  const existingPages = context.pages();
  console.log(`找到 ${existingPages.length} 個現有頁面`);

  if (existingPages.length > 0) {
    // 使用現有頁面
    page = existingPages[0];
    console.log(`使用現有頁面: ${page.url()}`);
  } else {
    // 建立新頁面
    page = await context.newPage();
    console.log('已建立新頁面');
  }

  console.log(`正在導航到: ${config.auth.loginUrl}`);
  await page.goto(config.auth.loginUrl, { waitUntil: 'domcontentloaded' });
  console.log('頁面已載入');

  // 等待使用者手動登入
  console.log('請在瀏覽器中完成登入...');
  console.log('登入完成後，按 Enter 鍵儲存 cookies');
  console.log('');

  // 等待使用者按 Enter
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  await new Promise((resolve) => {
    rl.question('', () => {
      rl.close();
      resolve();
    });
  });

  // 取得並儲存 cookies
  const cookies = await context.cookies();
  await saveCookies(source, cookies);

  console.log(`已儲存 ${cookies.length} 個 cookies 到 cookies/${source}.json`);

  // 同時更新 sources 表
  await upsertSource(source, {
    display_name: config.displayName,
    base_url: config.baseUrl,
  });
  console.log(`已更新來源資訊到資料庫`);

  await context.close();
  if (browser) {
    await browser.close();
  }
}

main().catch((e) => {
  console.error('錯誤:', e.message);
  process.exit(1);
});
