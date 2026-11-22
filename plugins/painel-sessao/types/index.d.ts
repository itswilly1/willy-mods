/** What the session did to a file: made it, changed it, or only read it. */
export type FileAction = 'criado' | 'editado' | 'lido'

/** One file the session touched, the newest first. */
export type FileItem = {
  /** Absolute. */
  path: string
  action: FileAction
  /** When it was last touched, epoch ms. */
  at: number
}

/** What a check is: the Verificação rows, in this order. */
export type CheckKind = 'build' | 'testes' | 'lint' | 'tipos' | 'validate'

/** The last run of one kind of check. */
export type CheckItem = {
  kind: CheckKind
  isOk: boolean
  /** Counts read from the output, `8 pass · 0 fail`, or empty. */
  summary: string
  at: number
  /** The last lines of what it printed, for `ver`. */
  output: string
}

/** The project's git state, read after a call that may change it. */
export type GitInfo = {
  branch: string
  /** `git status --porcelain` lines: two status letters, a space, the path. */
  changes: string[]
  /** Commits made since the session started, the newest first. */
  commits: { hash: string; at: number; subject: string }[]
}

/** A picture the session made or read. */
export type ShotItem = {
  path: string
  at: number
}

/** A web address a reply gave. */
export type LinkItem = {
  url: string
  at: number
}

/** What the session started from, kept across reloads. */
export type SessionStart = {
  since: number
  /** HEAD when the session started, what a diff compares with; null outside git. */
  startHead: string | null
  /** The machine's offset from UTC in minutes, for the times drawn. */
  tzMinutes: number
}

export type Tab = 'arquivos' | 'prints' | 'links'

/** What the pane shows: its tab and what is unfolded. */
export type View = {
  tab: Tab
  /** The file whose diff shows, its hunks, and whether they were cut short. */
  diff: { path: string; text: string; isCut: boolean } | null
  /** The check whose output shows. */
  output: CheckKind | null
}

declare module 'claude-code' {
  interface PluginState {
    'painel-sessao': {
      session: Shaped<SessionStart | null>
      files: Shaped<FileItem[]>
      checks: Shaped<CheckItem[]>
      git: Shaped<GitInfo | null>
      shots: Shaped<ShotItem[]>
      links: Shaped<LinkItem[]>
      view: Shaped<View>
    }
  }
}
