/**
 * 檔名處理工具
 * 將文章標題轉換為安全的檔案名稱
 */

/**
 * 將標題轉換為檔案名稱
 * @param {string} title - 文章標題
 * @param {object} options - 選項
 * @param {boolean} options.removeEmoji - 移除 emoji (預設 true)
 * @param {boolean} options.removeSpecialChars - 移除特殊符號 (預設 true)
 * @returns {string} 檔案名稱 (含 .md 副檔名)
 */
export function titleToFilename(title, options = {}) {
  const { removeEmoji = true, removeSpecialChars = true } = options;

  if (!title || typeof title !== 'string') {
    return 'untitled.md';
  }

  let cleaned = title;

  // 移除 emoji (使用 Unicode property escape)
  if (removeEmoji) {
    cleaned = cleaned
      .replace(/[\u{1F600}-\u{1F64F}]/gu, '') // 表情符號
      .replace(/[\u{1F300}-\u{1F5FF}]/gu, '') // 雜項符號
      .replace(/[\u{1F680}-\u{1F6FF}]/gu, '') // 交通和地圖符號
      .replace(/[\u{1F1E0}-\u{1F1FF}]/gu, '') // 國旗
      .replace(/[\u{2600}-\u{26FF}]/gu, '')   // 雜項符號
      .replace(/[\u{2700}-\u{27BF}]/gu, '')   // Dingbats
      .replace(/[\u{1F900}-\u{1F9FF}]/gu, '') // 補充符號
      .replace(/[\u{1FA00}-\u{1FAFF}]/gu, '') // 符號擴展
      .replace(/[\u{2300}-\u{23FF}]/gu, '')   // 技術符號
      .replace(/[\u{2B50}]/gu, '')            // 星星
      .replace(/[\u{2B55}]/gu, '')            // 圓圈
      .replace(/[\u{2934}-\u{2935}]/gu, '')   // 箭頭
      .replace(/[\u{25AA}-\u{25AB}]/gu, '')   // 方塊
      .replace(/[\u{25B6}]/gu, '')            // 播放
      .replace(/[\u{25C0}]/gu, '')            // 倒轉
      .replace(/[\u{25FB}-\u{25FE}]/gu, '')   // 方塊
      .replace(/[\u{2614}-\u{2615}]/gu, '')   // 雨傘、咖啡
      .replace(/[\u{2648}-\u{2653}]/gu, '')   // 星座
      .replace(/[\u{267F}]/gu, '')            // 輪椅
      .replace(/[\u{2693}]/gu, '')            // 錨
      .replace(/[\u{26A1}]/gu, '')            // 閃電
      .replace(/[\u{26AA}-\u{26AB}]/gu, '')   // 圓圈
      .replace(/[\u{26BD}-\u{26BE}]/gu, '')   // 運動
      .replace(/[\u{26C4}-\u{26C5}]/gu, '')   // 天氣
      .replace(/[\u{26CE}]/gu, '')            // 蛇夫座
      .replace(/[\u{26D4}]/gu, '')            // 禁止
      .replace(/[\u{26EA}]/gu, '')            // 教堂
      .replace(/[\u{26F2}-\u{26F5}]/gu, '')   // 噴泉、帆船
      .replace(/[\u{26FA}-\u{26FD}]/gu, '')   // 帳篷、加油站
      .replace(/[\u{2702}-\u{2764}]/gu, '')   // 剪刀到愛心
      .replace(/[\u{2795}-\u{2797}]/gu, '')   // 加減乘
      .replace(/[\u{27A1}]/gu, '')            // 箭頭
      .replace(/[\u{27B0}]/gu, '')            // 迴圈
      .replace(/[\u{27BF}]/gu, '')            // 迴圈
      .replace(/[\u{2B05}-\u{2B07}]/gu, '')   // 箭頭
      .replace(/[\u{2B1B}-\u{2B1C}]/gu, '')   // 方塊
      .replace(/[\u{3030}]/gu, '')            // 波浪
      .replace(/[\u{303D}]/gu, '')            // 符號
      .replace(/[\u{3297}]/gu, '')            // 日文
      .replace(/[\u{3299}]/gu, '');           // 日文
  }

  // 移除特殊符號
  if (removeSpecialChars) {
    cleaned = cleaned.replace(
      /[#＃@＠!！?？*＊&＆%％$＄^＾()（）[\]【】{}｛｝<>＜＞|｜\\／:：;；'"'""'`~～,.，。、·•…—–\-+＋=＝]/g,
      ''
    );
  }

  // 多個空格合併為一個
  cleaned = cleaned.replace(/\s+/g, ' ').trim();

  // 空格轉底線
  const filename = cleaned.replace(/\s/g, '_');

  return filename ? `${filename}.md` : 'untitled.md';
}

/**
 * 從 URL 產生檔案名稱
 * @param {string} url - 文章 URL
 * @returns {string} 檔案名稱 (含 .md 副檔名)
 */
export function urlToFilename(url) {
  try {
    const urlObj = new URL(url);
    // 取 pathname 最後一段
    const parts = urlObj.pathname.split('/').filter(Boolean);
    const lastPart = parts[parts.length - 1] || 'untitled';

    // 移除副檔名（如 .html）
    const name = lastPart.replace(/\.[^.]+$/, '');

    return `${name}.md`;
  } catch {
    return 'untitled.md';
  }
}
