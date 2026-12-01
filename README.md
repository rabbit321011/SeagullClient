个人学习项目，UI设计，素材来自 S4U: 都市朋克2011与爱的重拳
请注意勿侵权原游戏

# SeagullClient

基于 **Vue 3 + TypeScript + Vite + Electron** 的 S4U 风格桌面聊天客户端，对接 `SuperSeagullSystem` 数据层。

> 字体 `public/fonts/fusion-pixel-12px.otf` 为开源缝合像素字体（SIL OFL 1.1）。

## 快速开始

1. 复制配置模板并按需修改数据层地址与凭据：

   ```powershell
   Copy-Item public/config.example.js public/config.js
   ```

2. 安装依赖并构建：

   ```powershell
   pnpm install
   pnpm build
   ```

3. 启动客户端：
   - **Electron 桌面版（推荐）**：双击 `start.bat` 或运行 `pnpm start`（支持右下角 S4U 风格弹窗通知、系统托盘常驻、单实例锁、`user-state.json` 实时热同步）
   - **纯浏览器免启动**：直接双击 `dist/index.html`

## 开发命令

```powershell
pnpm dev        # Vite 渲染层热更新开发
pnpm typecheck  # TypeScript 类型检查
pnpm build      # 类型检查 + 构建 dist/
pnpm start      # 启动 Electron 桌面客户端
```
