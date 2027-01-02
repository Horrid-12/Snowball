import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import viteCompression from 'vite-plugin-compression';

// https://vitejs.dev/config/
export default defineConfig(() => {
    const isTauri = !!process.env.TAURI_ENV_PLATFORM;

    return {
        plugins: [
            react(),
            viteCompression({ algorithm: 'brotliCompress' }),
            !isTauri && VitePWA({
                registerType: 'autoUpdate',
                includeAssets: ['favicon.ico', 'favicon.png', 'apple-touch-icon.png', 'mask-icon.svg', 'logo.svg'],
                manifest: {
                    name: 'Snowball Productivity',
                    short_name: 'Snowball',
                    description: 'Snappy offline-first productivity hub',
                    theme_color: '#0c51de',
                    icons: [
                        {
                            src: 'pwa-192x192.png',
                            sizes: '192x192',
                            type: 'image/png'
                        },
                        {
                            src: 'pwa-512x512.png',
                            sizes: '512x512',
                            type: 'image/png'
                        },
                        {
                            src: 'pwa-512x512.png',
                            sizes: '512x512',
                            type: 'image/png',
                            purpose: 'any maskable'
                        }
                    ]
                },
                workbox: {
                    globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,woff2}'],
                    // Optional heavy renderers (Mermaid diagram types, KaTeX) are
                    // loaded on demand by notes. Keep them out of the install-time
                    // precache (~5 MB) and cache them at runtime on first use.
                    globIgnores: [
                        '**/mermaid.core-*.js',
                        '**/katex-*.js',
                        '**/KaTeX_*.woff',
                        '**/KaTeX_*.woff2',
                        '**/KaTeX_*.ttf',
                        '**/cytoscape.esm-*.js',
                        '**/elk-*.js',
                        '**/diagram-*.js',
                        '**/*Diagram-*.js',
                        '**/render-*.js',
                        '**/grid-*.js',
                        '**/architectureDiagram-*.js'
                    ],
                    maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
                    navigateFallbackDenylist: [/^\/api/],
                    runtimeCaching: [
                        {
                            urlPattern: /\/assets\/.*\.(?:m?js|woff2?)$/,
                            handler: 'CacheFirst',
                            options: {
                                cacheName: 'snowball-assets',
                                expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 }
                            }
                        }
                    ]
                }
            })
        ].filter(Boolean),
        build: {
            rollupOptions: {
                output: {
                    manualChunks: {
                        'vendor-react': ['react', 'react-dom'],
                        'vendor-framer': ['framer-motion'],
                        'vendor-lucide': ['lucide-react'],
                        'vendor-docs': ['docx', 'jspdf', 'pptxgenjs', 'mammoth'],
                        'vendor-editor': ['@tiptap/react', '@tiptap/starter-kit', '@tiptap/extension-underline', '@tiptap/extension-link'],
                        'vendor-db': ['dexie'],
                    }
                }
            }
        },
        optimizeDeps: {
            entries: ['index.html']
        },
        server: {
            watch: {
                ignored: ['**/android/**/build/**', '**/src-tauri/target/**', '**/dist/**']
            }
        },
        base: './',
    };
})
