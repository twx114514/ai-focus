// ==========================================
// 珞珈专注 - 全局类型与常量定义 (Schema)
// ==========================================

export const THEMES = {
    DAY: 'day',
    NIGHT: 'night'
};

export const FOCUS_STATE = {
    IDLE: 'IDLE',
    FOCUSING: 'FOCUSING',
    BREAK: 'BREAK',
    DISTRACTED: 'DISTRACTED'
};

// 定义专注会话的数据结构规范
export class FocusSession {
    constructor(taskName, duration) {
        this.taskName = taskName;
        this.totalDuration = duration; // 秒
        this.elapsed = 0;
        this.distractions = 0;
        this.startTime = Date.now();
    }
    
    get progress() {
        return this.elapsed / this.totalDuration;
    }
}
