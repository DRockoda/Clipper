/// <reference types="vite/client" />
import type { ClipperApi } from '../../shared/ipc';

declare global {
  interface Window {
    clipper: ClipperApi;
  }
}

export {};
