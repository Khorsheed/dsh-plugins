declare module '@deepseek-ai/dsh-sdk-client' {
  export const DeepSeekHarness: new (
    options?: import('./sdk-preset-types.ts').DeepSeekHarnessOptions,
  ) => import('./sdk-preset-types.ts').DeepSeekHarness
}
