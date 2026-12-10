import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { handleRequest } from './api/ai-proxy.ts';

/**
 * 本地 dev / preview 挂载与生产完全相同的无状态 AI 代理 handler，
 * 使真实拍照识别链路（/api/ai-proxy）在本地可验证。
 */
function aiProxyPlugin(): Plugin {
  const middleware = (
    req: {
      url?: string;
      method?: string;
      headers: Record<string, string | string[] | undefined>;
      [Symbol.asyncIterator]: () => AsyncIterator<Uint8Array>;
    },
    res: {
      statusCode: number;
      setHeader: (name: string, value: string) => void;
      write: (chunk: Uint8Array) => void;
      end: () => void;
    },
    next: () => void,
  ) => {
    if (!req.url || !req.url.startsWith('/api/ai-proxy')) {
      next();
      return;
    }
    void (async () => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.length;
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(name, value);
      }
      const method = req.method ?? 'GET';
      const request = new Request(`http://local${req.url}`, {
        method,
        headers,
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
      });
      const response = await handleRequest(request);
      res.statusCode = response.status;
      response.headers.forEach((value, name) => res.setHeader(name, value));
      if (response.body) {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
      }
      res.end();
    })().catch(() => {
      res.statusCode = 500;
      res.end();
    });
  };

  return {
    name: 'medipouch-ai-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    aiProxyPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      // 使用手写的 public/manifest.json（index.html 已显式声明 link）
      manifest: false,
      includeAssets: ['favicon.svg', 'icons/*.png'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,json}'],
        navigateFallback: '/index.html',
        // AI 代理请求绝不能被 SPA 导航回退缓存
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
  },
});