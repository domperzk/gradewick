import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

const ROOT_STATIC_FILES = [
  'CNAME',
  'robots.txt',
  '_headers',
  'favicon.ico',
  'favicon-32x32.png',
  'apple-touch-icon.png',
  'site.webmanifest',
];

const DATA_FILES = ['data/modules.json', 'data/courses.json', 'data/exams.json'];

function copyStaticAssetsPlugin() {
  return {
    name: 'gradewick-copy-static-assets',
    closeBundle() {
      const distDir = path.resolve('dist');
      for (const rel of ROOT_STATIC_FILES) {
        const src = path.resolve(rel);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(distDir, rel));
        }
      }
      const distDataDir = path.join(distDir, 'data');
      fs.mkdirSync(distDataDir, { recursive: true });
      for (const rel of DATA_FILES) {
        const src = path.resolve(rel);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(distDir, rel));
        }
      }
    },
  };
}

export default defineConfig({
  base: '/',
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    cssCodeSplit: false,
    minify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/main.[hash].js',
        chunkFileNames: 'assets/[name].[hash].js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith('.css')) {
            return 'assets/style.[hash][extname]';
          }
          return 'assets/[name].[hash][extname]';
        },
      },
    },
  },
  plugins: [copyStaticAssetsPlugin()],
});
