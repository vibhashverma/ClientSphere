const API = process.env.API_ORIGIN ?? 'http://127.0.0.1:4200';
export default {
  reactStrictMode: true,
  async rewrites() { return [{ source: '/api/v1/:path*', destination: `${API}/api/v1/:path*` }]; },
};
