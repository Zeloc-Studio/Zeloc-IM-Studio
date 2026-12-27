import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
    // 仅显式构建且已生成并校验驱动助手时才显示本地安装入口。
    __BUNDLED_IVI__: !!process.env.ZELOC_USBTMC_SHA256,
  },
  plugins: [react(), viteSingleFile()],
  // The offline build replaces index.html. Keep other files in the output directory.
  build: { emptyOutDir: false },
  clearScreen: false,
});
