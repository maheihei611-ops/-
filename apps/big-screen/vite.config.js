import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
export default defineConfig(({command})=>({
  base: command === 'build' ? '/screen/' : '/',
  plugins: [vue()],
  server: {
    host: '127.0.0.1', port: 5174,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001' },
      '/socket.io': { target: 'http://127.0.0.1:3001', ws: true }
    }
  }
}));
