/// <reference types="vite/client" />
import type { AppProps } from "./App";

declare global {
  interface Window {
    __INITIAL_PAGE__: AppProps;
  }
}
