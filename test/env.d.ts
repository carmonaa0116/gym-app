declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    API_KEY: string;
    TIMEZONE: string;
  }
  interface GlobalProps {
    mainModule: typeof import('../worker/worker');
  }
}
declare module '*.sql?raw' {
  const text: string;
  export default text;
}
