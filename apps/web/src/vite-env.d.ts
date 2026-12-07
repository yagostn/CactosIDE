/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CACTOS_API_URL?: string;
  readonly VITE_CACTOS_API_PROXY_TARGET?: string;
  readonly VITE_CACTOS_API_PROXY_ORIGIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
