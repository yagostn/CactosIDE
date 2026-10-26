/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly MODE: string;
  readonly VITE_CACTOS_API_URL?: string;
  readonly VITE_REQUIRE_CACTOS_AUTH?: string;
  readonly VITE_CACTOS_RELEASES_URL?: string;
  readonly VITE_CACTOS_TERMS_URL?: string;
  readonly VITE_CACTOS_PRIVACY_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __CACTOS_BUILD__: boolean;
