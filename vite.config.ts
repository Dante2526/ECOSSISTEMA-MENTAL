import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
    esbuild: {
      supported: {
        'class-static-field': true,
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      hmr: false,
    },
    worker: {
      format: 'es',
    },
    plugins: [
      tailwindcss(),
      react(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: ['favicon.svg'],
        manifest: false, // Usamos o manifest.json em public/
        workbox: {
          globPatterns: ['**/*.{js,mjs,css,html,ico,svg,wasm,woff}'],
          globIgnores: [],
          maximumFileSizeToCacheInBytes: 100000000, // 100MB para garantir cache do modelo Whisper e WASM
          runtimeCaching: [
            {
              // Cache 100% Offline para as imagens locais do pátio (/images/*), binários ONNX (/ort/*) e fontes 3D (/fonts/*)
              urlPattern: /\/(images|ort|fonts)\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'local-railway-assets-cache',
                expiration: {
                  maxEntries: 150,
                  maxAgeSeconds: 365 * 24 * 60 * 60, // 1 ano
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Cache de modelos da IA (Whisper) do HuggingFace - Metadados/Config
              // Suporta tanto Xenova (legado) quanto onnx-community (v3)
              urlPattern: /^https:\/\/huggingface\.co\/(Xenova|onnx-community)\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'whisper-model-cache',
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 365 * 24 * 60 * 60, // 1 ano (flag revalida contra cache; expirar em 30d quebrava offline)
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Cache de modelos ONNX do Whisper - CDN LFS (onde os binários realmente são baixados)
              urlPattern: /^https:\/\/cdn-lfs\.huggingface\.co\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'whisper-model-onnx-cache',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 365 * 24 * 60 * 60, // 1 ano (flag revalida contra cache; expirar em 30d quebrava offline)
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Cache de fallback do runtime ONNX (jsDelivr) — rede de segurança
              // caso algum arquivo do onnxruntime-web não seja resolvido pelos
              // arquivos locais em /public/ort (ver workers/whisper.worker.ts)
              urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/npm\/@huggingface\/transformers@[^/]+\/dist\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'onnx-runtime-cdn-cache',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 365 * 24 * 60 * 60, // 1 ano (flag revalida contra cache; expirar em 30d quebrava offline)
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Cache de imagens do i.ibb.co / i.ibb.co
              urlPattern: /^https:\/\/i\.ibb\.co\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'ibb-images-cache',
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 365 * 24 * 60 * 60, // 1 ano (flag revalida contra cache; expirar em 30d quebrava offline)
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Cache do Google Fonts CSS
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365, // 1 ano
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Cache dos arquivos de fonte do Google Fonts
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365, // 1 ano
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            }
          ],
        },
      }),
    ],
    // Sem define de chave de API: nada no cliente usa, e chave embutida
    // no bundle público seria vazamento. Não reintroduzir.
    build: {
      sourcemap: false,
      chunkSizeWarningLimit: 2000,
      minify: 'terser',
      terserOptions: {
        keep_classnames: true,
        keep_fnames: true,
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      }
    }
});
