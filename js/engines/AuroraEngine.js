// ==========================================
// 极光流体渲染引擎 (Canvas)
// ==========================================
export class AuroraEngine {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.time = 0;
        this.resize();
        window.addEventListener('resize', () => this.resize());
        this.animate();
    }

    resize() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    }

    animate() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.time += 0.005;
        this.ctx.globalCompositeOperation = 'source-over';
        
        this.drawLight(
            this.canvas.width * 0.3 + Math.sin(this.time) * 200,
            this.canvas.height * 0.3 + Math.cos(this.time * 0.8) * 150,
            Math.max(this.canvas.width, this.canvas.height) * 0.7,
            'rgba(47, 79, 79, 0.04)'
        );
        
        this.drawLight(
            this.canvas.width * 0.7 + Math.cos(this.time * 0.6) * 250,
            this.canvas.height * 0.7 + Math.sin(this.time * 0.9) * 200,
            Math.max(this.canvas.width, this.canvas.height) * 0.6,
            'rgba(229, 169, 169, 0.03)'
        );
        
        requestAnimationFrame(() => this.animate());
    }

    drawLight(x, y, radius, color) {
        let gradient = this.ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, color);
        gradient.addColorStop(1, 'transparent');
        this.ctx.fillStyle = gradient;
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
}