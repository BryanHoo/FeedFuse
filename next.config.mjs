/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // Next.js 仅支持在项目根读取 next.config，这里保留唯一根配置入口。
  poweredByHeader: false,
  async headers() {
    // 本版本路由处理器追加的 Content-Type 会变成数组，内置压缩器无法识别。
    // 预设字符串类型，让框架协商压缩。只匹配 JSON 接口，避开 SSE 和图片代理。
    return [
      '/api/reader/snapshot',
      '/api/articles/search',
      '/api/articles/:id([0-9]+)',
      '/api/articles/:id([0-9]+)/ai-translate',
    ].map(source => ({
      source,
      headers: [{ key: 'Content-Type', value: 'application/json' }],
    }));
  },
  experimental: {
    // 对高频图标库做按需导入重写，减少客户端打包体积。
    optimizePackageImports: ['lucide-react'],
  },
  typescript: {
    // 复用生产类型检查范围，避免测试夹具的类型错误阻断发布构建。
    tsconfigPath: 'config/typescript/tsconfig.typecheck.json',
  },
};

export default nextConfig;
