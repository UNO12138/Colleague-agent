import { loadEnv } from 'vite';

// Allow a separate local adapter during development, without changing packaged URLs.
const port = Number(loadEnv('development', process.cwd()).VITE_AGENT_PORT);
export default {
  plugins: [{
    name: 'alex-local-adapter',
    apply: 'serve',
    async transformIndexHtml(html) {
      if (!Number.isInteger(port) || port < 1024 || port > 65535) return html;
      const base = 'http://127.0.0.1:' + port;
      try {
        const response = await fetch(base + '/health', { signal: AbortSignal.timeout(500) });
        if ((await response.json()).mode === 'intent+stage-artifact') {
          return html.replaceAll('http://127.0.0.1:8787', base);
        }
      } catch { /* Use the default local adapter when the override is offline. */ }
      return html;
    }
  }],
  server: {
    watch: { ignored: ['**/.launcher-logs/**', '**/runtime-artifacts/**'] },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.launcher-logs/**'] },
  },
};
