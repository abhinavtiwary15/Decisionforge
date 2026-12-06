import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { brand } from './src/brand.mjs';

const metadata = {
  name: 'frontend-brand-metadata',
  transformIndexHtml() {
    const social = {
      type: 'website',
      site_name: brand.name,
      title: brand.browserTitle,
      description: brand.description,
      url: brand.publicUrl,
      image: new URL(brand.logo.socialImage, brand.publicUrl).href,
      'image:alt': brand.logo.socialImageAlt,
    };
    return [
      { tag: 'title', children: brand.browserTitle, injectTo: 'head' },
      { tag: 'meta', attrs: { name: 'description', content: brand.description }, injectTo: 'head' },
      ...Object.entries(social).map(([key, content]) => ({
        tag: 'meta', attrs: { property: 'og:' + key, content }, injectTo: 'head',
      })),
      { tag: 'link', attrs: { rel: 'icon', type: 'image/png', href: brand.logo.favicon }, injectTo: 'head' },
    ];
  },
};

export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    metadata,
  ],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
