/** The small official SDK surface this driver consumes, supplied by the optional Host capability. */
export interface DeepSeekHarnessOptions {
  dshBin?: string
  profile?: string
  patches?: string[]
  dshHome?: string
  processCwd?: string
  cwd?: string
  provider?: string
  model?: string
  reasoningEffort?: string
  env?: NodeJS.ProcessEnv
}

export interface RunResult {
  sessionId: string
  finalResponse: string
  finishReason: string | null
}

export interface HarnessSession {
  setWorkingDirectory(path: string): Promise<string>
  run(input: string): Promise<RunResult>
}

export interface DeepSeekHarness {
  start(): Promise<void>
  session(id?: string): HarnessSession
  resumeSession(id: string): Promise<HarnessSession>
  close(): Promise<void>
}
