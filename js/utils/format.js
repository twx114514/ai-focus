// ==========================================
// 格式化工具库
// ==========================================

/**
 * 将秒数格式化为 MM:SS
 * @param {number} seconds 
 * @returns {string}
 */
export function formatTimeMMSS(seconds) {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
}

/**
 * 将秒数格式化为中文描述
 * @param {number} seconds 
 * @returns {string}
 */
export function formatTimeChinese(seconds) {
    if (seconds < 60) return `${seconds} 秒`;
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return s > 0 ? `${m} 分 ${s} 秒` : `${m} 分钟`;
}