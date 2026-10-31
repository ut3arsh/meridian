/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AG_LICENSE_KEY?: string;
  readonly DEV: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
