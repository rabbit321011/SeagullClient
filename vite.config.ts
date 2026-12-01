import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * 构建后把入口脚本转成普通 <script defer>（去掉 type="module" 和 crossorigin），
 * 这样双击 dist/index.html 通过 file:// 协议打开也能零报错运行，真正做到打开即用、关闭即走。
 */
function fileProtocolCompat(): Plugin {
  return {
    name: 'file-protocol-compat',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      let scriptTag = '';
      const cleaned = html
        .replace(/<script\s+type="module"\s+crossorigin\s+src="([^"]+)"><\/script>/g, (_m, src) => {
          scriptTag = `<script defer src="${src}"></script>`;
          return '';
        })
        .replace(/<link\s+rel="stylesheet"\s+crossorigin\s+href="([^"]+)">/g, '<link rel="stylesheet" href="$1">');
      if (!scriptTag) return cleaned;
      return cleaned.replace('</body>', `  ${scriptTag}\n</body>`);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [vue(), fileProtocolCompat()],
  build: {
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'assets/app.js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
