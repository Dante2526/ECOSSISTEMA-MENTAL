import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import tailwindcss from '@tailwindcss/vite';

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;
const SIX_MONTHS_SECONDS = 180 * 24 * 60 * 60;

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
        // 'prompt': versão nova espera o usuário aceitar no UpdatePrompt,
        // nunca recarrega no meio do uso. O registro é feito no App via
        // useRegisterSW (virtual:pwa-register/react).
        registerType: 'prompt',
        manifest: false, // Usamos o manifest.json em public/
        workbox: {
          // Precache ENXUTO, só o shell: HTML, JS/CSS iniciais, ícones,
          // logo e fonte local. Antes precacheava 24MB (WASM de 21MB +
          // worker Whisper + bundle único) na primeira visita — no celular
          // isso travava a instalação do SW e gastava dados de quem talvez
          // nunca use voz offline/3D. Imagens (16MB), WASM, worker e chunks
          // lazy (3D/AMV, admin, mapas) entram no runtime cache abaixo na
          // primeira vez que são realmente usados, e aí ficam offline.
          // Se um chunk inicial novo surgir fora destes padrões, ele NÃO
          // entra no precache: conferir a lista no build (precache N entries).
          globPatterns: [
            'index.html',
            'manifest.json',
            'favicon.svg',
            'icons/*.png',
            'images/MINHA-LOGO.svg',
            'fonts/*.woff',
            'assets/index-*.{js,css}',
            'assets/react-vendor-*.js',
            'assets/workbox-window*.js',
          ],
          globIgnores: ['**/*.wasm', '**/whisper.worker-*.js'],
          // Teto de segurança: nenhum arquivo gigante volta pro precache
          // por acidente (o shell inteiro fica muito abaixo disso).
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [
            /^\/assets\//,
            /^\/images\//,
            /^\/icons\//,
            /^\/fonts\//,
            /^\/manifest\.json$/,
            /^\/favicon\.svg$/,
            /^\/sw\.js$/,
          ],
          runtimeCaching: [
            {
              // Chunks lazy (3D/AMV, admin, mapas), worker Whisper e WASM do
              // ONNX: nomes com hash são imutáveis, CacheFirst é seguro.
              // Baixa na primeira utilização e fica offline depois; o teto
              // de entradas descarta hashes de deploys antigos.
              urlPattern: /\/assets\/.*\.(?:js|css|wasm)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'app-assets-cache',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: ONE_YEAR_SECONDS,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Imagens locais do pátio (/images/*), binários ONNX (/ort/*)
              // e fontes 3D (/fonts/*): offline depois da primeira abertura,
              // com teto pra não crescer sem limite no aparelho.
              urlPattern: /\/(images|ort|fonts)\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'local-railway-assets-cache',
                expiration: {
                  maxEntries: 80,
                  maxAgeSeconds: SIX_MONTHS_SECONDS,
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
                  maxAgeSeconds: ONE_YEAR_SECONDS, // 1 ano (flag revalida contra cache; expirar em 30d quebrava offline)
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
                  maxAgeSeconds: ONE_YEAR_SECONDS, // 1 ano (flag revalida contra cache; expirar em 30d quebrava offline)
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
                  maxAgeSeconds: ONE_YEAR_SECONDS, // 1 ano (flag revalida contra cache; expirar em 30d quebrava offline)
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Cache de imagens do i.ibb.co
              urlPattern: /^https:\/\/i\.ibb\.co\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'ibb-images-cache',
                expiration: {
                  maxEntries: 100,
                  maxAgeSeconds: SIX_MONTHS_SECONDS,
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
                  maxAgeSeconds: ONE_YEAR_SECONDS,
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
                  maxAgeSeconds: ONE_YEAR_SECONDS,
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
      // Aviso cedo se algum chunk voltar a inchar (o three-vendor lazy é o
      // único esperado perto disso; ele não entra no carregamento inicial).
      chunkSizeWarningLimit: 900,
      minify: 'terser',
      terserOptions: {
        keep_classnames: true,
        keep_fnames: true,
      },
      // Sem polyfill de modulepreload: Chrome/Safari atuais suportam e o
      // polyfill custava bytes + um fetch extra no caminho crítico.
      modulePreload: {
        polyfill: false,
      },
      // Não calcular gzip de 21MB de WASM a cada build (só acelera o build).
      reportCompressedSize: false,
      rollupOptions: {
        output: {
          // Separação estável pra cache de longo prazo e pro lazy de verdade:
          // react-vendor muda pouco entre deploys; three-vendor + amv só
          // baixam quando o modal de imagem/3D abre (ImageModal é lazy no
          // App); motion só com o MapModal; zoom só com modal de imagem/tour.
          // Nenhum destes grupos mistura código do shell inicial, então o
          // navegador não os precarrega na home.
          manualChunks(id) {
            // Helpers do Vite/Rollup são compartilhados com o shell: se
            // caírem num chunk lazy, o index passa a importar (e precarregar)
            // o chunk inteiro do 3D só por causa do __vitePreload.
            if (id.includes('preload-helper') || id.includes('commonjsHelpers')) {
              return 'react-vendor';
            }
            if (id.includes('/components/AmvSimulation.tsx')) {
              return 'amv-simulation';
            }
            if (!id.includes('node_modules')) return undefined;
            if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) {
              return 'react-vendor';
            }
            if (/node_modules\/(three|@react-three|three-stdlib|lucide-react)\//.test(id)) {
              return 'three-vendor';
            }
            if (/node_modules\/(motion|framer-motion)\//.test(id)) {
              return 'motion-vendor';
            }
            if (id.includes('node_modules/react-zoom-pan-pinch/')) {
              return 'zoom-vendor';
            }
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      }
    }
});
