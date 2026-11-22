import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ResolveInput } from 'claude-code'

import type { CheckItem, CheckKind, FileAction, FileItem, GitInfo, LinkItem, SessionStart, ShotItem, Tab, View } from '../types'

const PANE = 'sessao'

const MAX_FILES = 60
const MAX_SHOTS = 30
const MAX_LINKS = 30
const MAX_CHANGES = 6
const MAX_DIFF_LINES = 200
const OUTPUT_LINES = 20
// Pictures drawn small in the Prints tab; older ones show their name.
const MAX_THUMBS = 8

// Change a tag when its value's fields change: it declines what an earlier
// version stored, which outlives a reload.
const session = atom({ plugin: 'painel-sessao', key: 'session' } as const, null as SessionStart | null, { shape: 'session-1' })
const files = atom({ plugin: 'painel-sessao', key: 'files' } as const, [] as FileItem[], { shape: 'files-1' })
const checks = atom({ plugin: 'painel-sessao', key: 'checks' } as const, [] as CheckItem[], { shape: 'checks-1' })
const gitState = atom({ plugin: 'painel-sessao', key: 'git' } as const, null as GitInfo | null, { shape: 'git-1' })
const shots = atom({ plugin: 'painel-sessao', key: 'shots' } as const, [] as ShotItem[], { shape: 'shots-1' })
const links = atom({ plugin: 'painel-sessao', key: 'links' } as const, [] as LinkItem[], { shape: 'links-1' })
const view = atom({ plugin: 'painel-sessao', key: 'view' } as const, { tab: 'arquivos', diff: null, output: null } as View, {
  shape: 'view-1',
})

// ── Paths ────────────────────────────────────────────────────────────────

function normalize(path: string): string {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return `/${parts.join('/')}`
}

function dirname(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut <= 0 ? '/' : path.slice(0, cut)
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || '/'
}

function resolve(raw: string, home: string, cwd: string): string {
  let path = raw.trim().replace(/^-{1,2}[\w-]+=/, '')
  path = path.replace(/^(\$HOME|\$\{HOME\}|~)(?=\/|$)/, home)
  if (!path.startsWith('/')) path = `${cwd}/${path}`
  return normalize(path)
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`)
}

/** A folder as drawn: under the project without it, under home with `~`. */
function shortDir(path: string, home: string, cwd: string): string {
  if (isInside(path, cwd)) return path === cwd ? '.' : path.slice(cwd.length + 1)
  if (home !== '' && isInside(path, home)) return `~${path.slice(home.length)}`
  return path
}

// ── Time ─────────────────────────────────────────────────────────────────

/** `10:58` in the machine's own time. */
function hhmm(ms: number, tzMinutes: number): string {
  return new Date(ms + tzMinutes * 60_000).toISOString().slice(11, 16)
}

/** `-0300` as minutes. */
function offsetMinutes(text: string): number {
  const match = /^([+-])(\d{2})(\d{2})/.exec(text.trim())
  if (match === null) return 0
  const minutes = Number(match[2]) * 60 + Number(match[3])
  return match[1] === '-' ? -minutes : minutes
}

// ── Engine helpers ───────────────────────────────────────────────────────

let home: string | undefined

async function homeOf($: EngineInterface): Promise<string> {
  home ??= (await $.env.get('HOME')) ?? ''
  return home
}

async function git($: EngineInterface, cwd: string, args: readonly string[]): Promise<string | undefined> {
  const ran = await $.process.run(['git', '-C', cwd, ...args], { timeoutMs: 5_000 }).catch(() => undefined)
  return ran !== undefined && ran.exitCode === 0 ? ran.stdout : undefined
}

let starting: Promise<SessionStart> | undefined

/** When the session started and from which commit, read once per session. */
async function sessionOf($: EngineInterface): Promise<SessionStart> {
  const kept = await read($, session)
  if (kept !== null) return kept
  starting ??= (async () => {
    const cwd = await $.session.cwd()
    const head = (await git($, cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']))?.trim()
    const date = await $.process.run(['date', '+%z'], { timeoutMs: 2_000 }).catch(() => undefined)
    const info: SessionStart = {
      since: await $.clock.now(),
      startHead: head === undefined || head === '' ? null : head,
      tzMinutes: offsetMinutes(date?.stdout ?? ''),
    }
    await update($, session, old => old ?? info)
    return (await read($, session)) ?? info
  })().finally(() => {
    starting = undefined
  })
  return starting
}

async function openPath($: EngineInterface, argv: readonly string[], name: string): Promise<void> {
  const opened = await $.process.run(['open', ...argv]).catch(() => undefined)
  if (opened === undefined || opened.exitCode !== 0) $.ui.toast(`Não consegui abrir ${name}`)
}

async function openFile($: EngineInterface, path: string, inFolder: boolean): Promise<void> {
  if (!(await $.fs.exists(path).catch(() => false))) {
    $.ui.toast(`${basename(path)} não existe mais`)
    return
  }
  // -R opens the folder in the Finder with the file selected.
  await openPath($, inFolder ? ['-R', path] : [path], inFolder ? `a pasta de ${basename(path)}` : basename(path))
}

// ── Files ────────────────────────────────────────────────────────────────

const RANK: Record<FileAction, number> = { lido: 0, editado: 1, criado: 2 }
// Reads of scratch files are not the session's work.
const SCRATCH = /^\/(?:private\/|tmp\/|var\/folders\/)/

async function touch($: EngineInterface, path: string, action: FileAction): Promise<void> {
  if (action === 'lido' && SCRATCH.test(path)) return
  await sessionOf($)
  const at = await $.clock.now()
  await update($, files, list => {
    const old = list.find(f => f.path === path)
    // Reading a file the session changed keeps it as it was.
    if (old !== undefined && RANK[old.action] >= RANK[action] && action === 'lido') return list
    const kept: FileAction = old !== undefined && RANK[old.action] > RANK[action] ? old.action : action
    return [{ path, action: kept, at }, ...list.filter(f => f.path !== path)].slice(0, MAX_FILES)
  })
}

// ── Checks ───────────────────────────────────────────────────────────────

const CHECKS: readonly [CheckKind, RegExp][] = [
  ['validate', /\bplugin validate\b/],
  [
    'testes',
    /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\bplugin test\b|\b(?:jest|vitest|pytest|phpunit|rspec)\b|\b(?:swift|go|cargo|flutter|dart|deno|bun)\s+test\b|\bxcodebuild\b[^|;&]*\btest\b|\bgradlew\b[^|;&]*\b(?:test|connected\w*Test)\w*/,
  ],
  [
    'lint',
    /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?lint\b|\b(?:eslint|swiftlint|ruff|flake8|ktlint|detekt|stylelint|biome|rubocop|golangci-lint)\b|\bgradlew\b[^|;&]*\blint\w*|\bflutter analyze\b|\bprettier\b[^|;&]*--check/,
  ],
  ['tipos', /\btsc\b|\bmypy\b|\bpyright\b/],
  [
    'build',
    /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build\b|\bvite build\b|\b(?:swift|cargo|go|flutter)\s+build\b|\bxcodebuild\b(?![^|;&]*\btest\b)|\bgradlew\b[^|;&]*\b(?:assemble|bundle|build)\w*/,
  ],
]
const ORDER: readonly CheckKind[] = ['build', 'testes', 'lint', 'tipos', 'validate']
// Output that says it failed, for a command whose status a pipe hid.
const FAILED = /\b[1-9]\d*\s+(?:fail(?:ed|ures?|ing)?|errors?)\b/i
const COUNT = /\b(\d+)\s+(pass(?:ed|ing)?|fail(?:ed|ures?|ing)?|errors?|warnings?|tests?)\b/gi

function kindsOf(command: string): CheckKind[] {
  return CHECKS.filter(([, test]) => test.test(command)).map(([kind]) => kind)
}

function summaryOf(output: string): string {
  const found: string[] = []
  for (const match of output.matchAll(COUNT)) {
    const word = (match[2] ?? '').toLowerCase()
    const text = `${match[1]} ${word}`
    if (!found.some(f => f.split(' ')[1] === word)) found.push(text)
    if (found.length >= 3) break
  }
  return found.join(' · ')
}

function tail(text: string, lines: number): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n')
}

async function recordChecks($: EngineInterface, command: string, output: string, isError: boolean): Promise<void> {
  const kinds = kindsOf(command)
  if (kinds.length === 0) return
  await sessionOf($)
  const at = await $.clock.now()
  const isOk = !isError && !FAILED.test(output)
  const item = (kind: CheckKind): CheckItem => ({ kind, isOk, summary: summaryOf(output), at, output: tail(output, OUTPUT_LINES) })
  await update($, checks, list => [...list.filter(c => !kinds.includes(c.kind)), ...kinds.map(item)])
}

// ── Git ──────────────────────────────────────────────────────────────────

function branchOf(line: string): string {
  const name = line.replace(/^## /, '').replace(/^(?:No commits yet on|Initial commit on) /, '')
  return name.split('...')[0]?.split(' ')[0] ?? ''
}

async function readGit($: EngineInterface): Promise<void> {
  const cwd = await $.session.cwd()
  const status = await git($, cwd, ['status', '--porcelain=v1', '--branch'])
  if (status === undefined) {
    await update($, gitState, () => null)
    return
  }
  const lines = status.split('\n').filter(line => line !== '')
  const branch = lines[0]?.startsWith('## ') === true ? branchOf(lines.shift() ?? '') : ''
  const { startHead, since } = await sessionOf($)
  const range = startHead === null ? ['-n', '20', `--since=@${Math.floor(since / 1000)}`] : ['-n', '20', `${startHead}..HEAD`]
  const log = (await git($, cwd, ['log', '--format=%h%x09%ct%x09%s', ...range])) ?? ''
  const commits = log
    .split('\n')
    .filter(line => line !== '')
    .map(line => {
      const [hash = '', at = '0', ...subject] = line.split('\t')
      return { hash, at: Number(at) * 1000, subject: subject.join('\t') }
    })
  await update($, gitState, () => ({ branch, changes: lines, commits }))
}

let gitRunning: Promise<void> | undefined
let gitAgain = false

/** Reads git again; a call while one runs asks for one more after it. */
function refreshGit($: EngineInterface): Promise<void> {
  if (gitRunning !== undefined) {
    gitAgain = true
    return gitRunning
  }
  gitRunning = (async () => {
    do {
      gitAgain = false
      await readGit($).catch(() => undefined)
    } while (gitAgain)
  })().finally(() => {
    gitRunning = undefined
  })
  return gitRunning
}

/** The diff's hunks, cut to a length with the last hunk's header kept true. */
function hunks(text: string): { text: string; isCut: boolean } {
  const lines = text.split('\n')
  const first = lines.findIndex(line => line.startsWith('@@'))
  if (first < 0) return { text: '', isCut: false }
  let body = lines.slice(first)
  if (body.at(-1) === '') body.pop()
  if (body.length <= MAX_DIFF_LINES) return { text: body.join('\n'), isCut: false }
  body = body.slice(0, MAX_DIFF_LINES)
  let header = body.length - 1
  while (header > 0 && !(body[header] ?? '').startsWith('@@')) header--
  const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(body[header] ?? '')
  if (match !== null) {
    const rest = body.slice(header + 1)
    const before = rest.filter(line => !line.startsWith('+') && !line.startsWith('\\')).length
    const after = rest.filter(line => !line.startsWith('-') && !line.startsWith('\\')).length
    body[header] = `@@ -${match[1]},${before} +${match[2]},${after} @@${match[3] ?? ''}`
  }
  return { text: body.join('\n'), isCut: true }
}

/** What changed in a file since the session started; a file git does not know is all new. */
async function diffOf($: EngineInterface, path: string): Promise<{ text: string; isCut: boolean }> {
  const cwd = await $.session.cwd()
  const { startHead } = await sessionOf($)
  const dir = dirname(path)
  const args = ['diff', '--no-color', '--no-ext-diff']
  let out: string | undefined
  if (startHead !== null && isInside(path, cwd)) out = await git($, cwd, [...args, startHead, '--', path])
  if (out === undefined || out === '') out = await git($, dir, [...args, 'HEAD', '--', path])
  if (out === undefined || out === '') {
    const isTracked = (await git($, dir, ['ls-files', '--error-unmatch', '--', path])) !== undefined
    if (!isTracked) {
      // Exits 1 when the two differ, which they do.
      const ran = await $.process
        .run(['git', '-C', dir, ...args, '--no-index', '--', '/dev/null', path], { timeoutMs: 5_000 })
        .catch(() => undefined)
      out = ran?.stdout
    }
  }
  return hunks(out ?? '')
}

// ── Pictures ─────────────────────────────────────────────────────────────

const EXTENSIONS = 'png|jpe?g|gif|webp|heic|heif|tiff?|bmp'
const IMAGE = new RegExp(`\\.(${EXTENSIONS})$`, 'i')
const NAMES_IMAGE = new RegExp(`\\.(${EXTENSIONS})\\b`, 'i')
const BARE_PATH = new RegExp(
  `(?:^|[\\s=:,(>])((?:[^\\s'"=:,;|&()<>\\\\]|\\\\.)+\\.(?:${EXTENSIONS}))(?=$|[\\s'",;|&()<>.])`,
  'gim',
)

/** The picture paths a command names: a quoted one whole, the others word by word. */
function picturesNamed(text: string): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(/'([^'\n]+)'|"([^"\n]+)"/g)) {
    const inside = (match[1] ?? match[2] ?? '').trim()
    if (IMAGE.test(inside)) found.add(inside)
  }
  for (const match of text.matchAll(BARE_PATH)) {
    const path = (match[1] ?? '').replace(/\\(.)/g, '$1')
    if (path !== '') found.add(path)
  }
  return [...found]
}

function leadingCd(command: string): string | undefined {
  const match = /^\s*cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*(?:&&|;)/.exec(command)
  return match === null ? undefined : (match[1] ?? match[2] ?? match[3])
}

async function addShot($: EngineInterface, path: string): Promise<void> {
  await sessionOf($)
  const at = await $.clock.now()
  await update($, shots, list => [{ path, at }, ...list.filter(s => s.path !== path)].slice(0, MAX_SHOTS))
}

type Thumb = { file: string; columns: number; rows: number }
const thumbs = new Map<string, Promise<Thumb | null>>()
let thumbsDir: string | undefined

async function pictureSize($: EngineInterface, path: string): Promise<{ width: number; height: number } | undefined> {
  const out = await $.process
    .run(['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', path], { timeoutMs: 10_000 })
    .catch(() => undefined)
  if (out === undefined || out.exitCode !== 0) return undefined
  const width = Number(/pixelWidth:\s*(\d+)/.exec(out.stdout)?.[1] ?? 0)
  const height = Number(/pixelHeight:\s*(\d+)/.exec(out.stdout)?.[1] ?? 0)
  return width > 0 && height > 0 ? { width, height } : undefined
}

function cellsFor(size: { width: number; height: number } | undefined): { columns: number; rows: number } {
  const MAX_COLUMNS = 16
  const MAX_ROWS = 5
  if (size === undefined) return { columns: 10, rows: MAX_ROWS }
  // A terminal cell is about half as wide as it is tall.
  const ratio = (size.height / size.width) * 0.5
  let columns = MAX_COLUMNS
  let rows = Math.round(columns * ratio)
  if (rows > MAX_ROWS) {
    rows = MAX_ROWS
    columns = Math.max(4, Math.round(rows / ratio))
  }
  return { columns, rows: Math.max(2, rows) }
}

function hash(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0
  return h.toString(16)
}

/** A small PNG of the picture in the temporary folder, made the first time the tab shows it. */
function thumbOf($: EngineInterface, shot: ShotItem): Promise<Thumb | null> {
  const key = `${shot.path}@${shot.at}`
  let made = thumbs.get(key)
  if (made === undefined) {
    made = (async () => {
      if (thumbsDir === undefined) {
        const tmp = ((await $.env.get('TMPDIR')) ?? '/tmp').replace(/\/+$/, '')
        thumbsDir = `${tmp}/painel-sessao`
        await $.process.run(['mkdir', '-p', thumbsDir]).catch(() => undefined)
      }
      const out = `${thumbsDir}/${hash(key)}.png`
      const size = await pictureSize($, shot.path)
      const args = ['-s', 'format', 'png']
      // A full page is cut to its top.
      if (size !== undefined && size.height / size.width > 1.6) {
        args.push('-c', String(Math.round(size.width * 1.6)), String(size.width), '--cropOffset', '0', '0')
      }
      args.push('-Z', '320', shot.path, '--out', out)
      const ran = await $.process.run(['sips', ...args], { timeoutMs: 15_000 }).catch(() => undefined)
      if (ran === undefined || ran.exitCode !== 0) return null
      return { file: out, ...cellsFor(await pictureSize($, out)) }
    })()
    thumbs.set(key, made)
  }
  return made
}

// ── Links ────────────────────────────────────────────────────────────────

/** The web addresses a reply gives, outside its code blocks. */
function urlsIn(text: string): string[] {
  const prose = text.replace(/^ {0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, '')
  const found: string[] = []
  for (const match of prose.matchAll(/\bhttps?:\/\/[^\s<>()`'"[\]{}|\\^]+/g)) {
    const url = match[0].replace(/[.,;:!?*_]+$/, '')
    if (!found.includes(url)) found.push(url)
  }
  return found
}

async function addLinks($: EngineInterface, text: string): Promise<void> {
  const urls = urlsIn(text)
  if (urls.length === 0) return
  await sessionOf($)
  const at = await $.clock.now()
  await update($, links, list =>
    [...urls.map(url => ({ url, at })), ...list.filter(l => !urls.includes(l.url))].slice(0, MAX_LINKS),
  )
}

// ── Drawing ──────────────────────────────────────────────────────────────

function isOk(ran: { deny?: string; isError?: boolean }): boolean {
  return ran.deny === undefined && ran.isError !== true
}

function stdoutOf(result: unknown): string {
  if (typeof result !== 'object' || result === null) return ''
  const stdout = (result as { stdout?: unknown }).stdout
  return typeof stdout === 'string' ? stdout.slice(-20_000) : ''
}

function isBackground(result: unknown): boolean {
  return typeof result === 'object' && result !== null && Boolean((result as { backgroundTaskId?: unknown }).backgroundTaskId)
}

async function setView($: EngineInterface, change: (v: View) => View): Promise<void> {
  await update($, view, change)
}

async function toggleDiff($: EngineInterface, path: string): Promise<void> {
  const now = await read($, view)
  if (now.diff?.path === path) {
    await setView($, v => ({ ...v, diff: null }))
    return
  }
  const diff = await diffOf($, path)
  await setView($, v => ({ ...v, diff: { path, ...diff } }))
}

const TAB_NAMES: Record<Tab, string> = { arquivos: 'Arquivos', prints: 'Prints', links: 'Links' }
const ACTION_COLOR: Record<FileAction, 'success' | 'warning' | 'subtle'> = {
  criado: 'success',
  editado: 'warning',
  lido: 'subtle',
}

async function drawPane($: EngineInterface, e: ResolveInput, bodyColumns: number) {
  const { Box, Text, Button, Code } = $.ui.resolve(e)
  const Image = e.surface === 'terminal' ? $.ui.resolve(e).Image : undefined
  const [info, fileList, checkList, gitInfo, shotList, linkList, v] = await Promise.all([
    read($, session),
    read($, files),
    read($, checks),
    read($, gitState),
    read($, shots),
    read($, links),
    read($, view),
  ])
  const homeDir = await homeOf($)
  const cwd = await $.session.cwd()
  const at = (ms: number) => hhmm(ms, info?.tzMinutes ?? 0)
  const width = Math.max(20, bodyColumns)

  const header = (
    <Box flexDirection="row" columnGap={1}>
      <Text bold>{basename(cwd)}</Text>
      {info !== null && <Text dimColor>{`· desde ${at(info.since)}`}</Text>}
    </Box>
  )

  const ordered = ORDER.map(kind => checkList.find(c => c.kind === kind)).filter((c): c is CheckItem => c !== undefined)
  const checksPart = (
    <Box flexDirection="column">
      <Text bold>Verificação</Text>
      {ordered.length === 0 ? (
        <Text dimColor>Nenhum build, teste ou lint ainda.</Text>
      ) : (
        ordered.map(check => (
          <Box flexDirection="column">
            <Box flexDirection="row" columnGap={1}>
              <Text color={check.isOk ? 'success' : 'error'}>{check.isOk ? '✔' : '✘'}</Text>
              <Text>{check.kind.padEnd(8)}</Text>
              <Box flexGrow={1} flexShrink={1}>
                <Text dimColor wrap="truncate-end">
                  {check.summary}
                </Text>
              </Box>
              <Text dimColor>{at(check.at)}</Text>
              <Button
                key={`ver:${check.kind}`}
                label={v.output === check.kind ? 'fechar' : 'ver'}
                dimColor
                onPress={() => setView($, x => ({ ...x, output: x.output === check.kind ? null : check.kind }))}
              />
            </Box>
            {v.output === check.kind && (
              <Box marginLeft={2}>
                <Code source={check.output === '' ? '(sem saída)' : check.output} wrap="truncate-end" />
              </Box>
            )}
          </Box>
        ))
      )}
    </Box>
  )

  let gitPart
  if (gitInfo === null) {
    gitPart = <Text dimColor>Git · fora de um repositório</Text>
  } else {
    const pending = gitInfo.changes.length
    const last = gitInfo.commits[0]
    gitPart = (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1}>
          <Text bold>Git</Text>
          <Text dimColor>{`· ${gitInfo.branch || 'sem branch'} · ${pending === 0 ? 'tudo commitado' : `${pending} sem commit`}`}</Text>
        </Box>
        {gitInfo.changes.slice(0, MAX_CHANGES).map(line => (
          <Text dimColor wrap="truncate-start">{`  ${line}`}</Text>
        ))}
        {pending > MAX_CHANGES && <Text dimColor>{`  … e mais ${pending - MAX_CHANGES}`}</Text>}
        {last === undefined ? (
          <Text dimColor>Nenhum commit nesta sessão.</Text>
        ) : (
          <Box flexDirection="column">
            <Text dimColor>{`Commits na sessão: ${gitInfo.commits.length} · último ${last.hash} às ${at(last.at)}`}</Text>
            <Text dimColor wrap="truncate-end">{`  ${last.subject}`}</Text>
          </Box>
        )}
      </Box>
    )
  }

  const counts: Record<Tab, number> = { arquivos: fileList.length, prints: shotList.length, links: linkList.length }
  const tabs = (
    <Box flexDirection="row" columnGap={1}>
      {(Object.keys(TAB_NAMES) as Tab[]).map(tab =>
        v.tab === tab ? (
          <Button key={`tab:${tab}`} label={`${TAB_NAMES[tab]} ${counts[tab]}`} variant="primary" onPress={() => undefined} />
        ) : (
          <Button
            key={`tab:${tab}`}
            label={`${TAB_NAMES[tab]} ${counts[tab]}`}
            dimColor
            onPress={() => setView($, x => ({ ...x, tab }))}
          />
        ),
      )}
    </Box>
  )

  let list
  if (v.tab === 'arquivos') {
    list =
      fileList.length === 0 ? (
        <Text dimColor>Nenhum arquivo ainda.</Text>
      ) : (
        fileList.map(file => (
          <Box flexDirection="column">
            <Box flexDirection="row" columnGap={1}>
              <Text color={ACTION_COLOR[file.action]}>{file.action === 'lido' ? '○' : '●'}</Text>
              <Box flexGrow={1} flexShrink={1}>
                <Text wrap="truncate-end" dimColor={file.action === 'lido'}>
                  {basename(file.path)}
                </Text>
              </Box>
              <Text dimColor>{`${at(file.at)} ${file.action}`}</Text>
            </Box>
            <Box marginLeft={2}>
              <Text dimColor wrap="truncate-start">
                {shortDir(dirname(file.path), homeDir, cwd)}
              </Text>
            </Box>
            <Box flexDirection="row" columnGap={1} marginLeft={2}>
              <Button key={`abrir:${file.path}`} label="abrir" dimColor onPress={() => openFile($, file.path, false)} />
              <Button key={`pasta:${file.path}`} label="pasta" dimColor onPress={() => openFile($, file.path, true)} />
              {file.action !== 'lido' && (
                <Button
                  key={`diff:${file.path}`}
                  label={v.diff?.path === file.path ? 'fechar diff' : 'diff'}
                  dimColor
                  onPress={() => toggleDiff($, file.path)}
                />
              )}
            </Box>
            {v.diff?.path === file.path && (
              <Box flexDirection="column" marginLeft={2}>
                {v.diff.text === '' ? (
                  <Text dimColor>Sem mudança desde o começo da sessão.</Text>
                ) : (
                  <Code source={v.diff.text} format="diff" path={file.path} wrap="truncate-end" />
                )}
                {v.diff.isCut && <Text dimColor>{`… cortado em ${MAX_DIFF_LINES} linhas`}</Text>}
              </Box>
            )}
          </Box>
        ))
      )
  } else if (v.tab === 'prints') {
    const drawn = await Promise.all(
      shotList.map(async (shot, i) => {
        if (Image === undefined || i >= MAX_THUMBS) return null
        const thumb = await thumbOf($, shot)
        return thumb !== null && (await $.fs.exists(thumb.file).catch(() => false)) ? thumb : null
      }),
    )
    list =
      shotList.length === 0 ? (
        <Text dimColor>Nenhum print ainda.</Text>
      ) : (
        <Box flexDirection="row" flexWrap="wrap" columnGap={2} rowGap={1}>
          {shotList.map((shot, i) => {
            const thumb = drawn[i]
            return (
              <Box flexDirection="column" width={18}>
                {Image !== undefined && thumb !== null && thumb !== undefined && (
                  <Image
                    key={`img:${shot.path}`}
                    source={{ file: thumb.file, format: 'png' }}
                    columns={thumb.columns}
                    rows={thumb.rows}
                    alt={basename(shot.path)}
                  />
                )}
                <Text wrap="truncate-middle">{basename(shot.path)}</Text>
                <Text dimColor>{at(shot.at)}</Text>
                <Box flexDirection="row" columnGap={1}>
                  <Button key={`abrir-print:${shot.path}`} label="abrir" dimColor onPress={() => openFile($, shot.path, false)} />
                  <Button key={`pasta-print:${shot.path}`} label="pasta" dimColor onPress={() => openFile($, shot.path, true)} />
                </Box>
              </Box>
            )
          })}
        </Box>
      )
  } else {
    list =
      linkList.length === 0 ? (
        <Text dimColor>Nenhum link ainda.</Text>
      ) : (
        linkList.map(link => {
          const shown = link.url.replace(/^https?:\/\//, '')
          const room = Math.max(10, width - 10)
          return (
            <Box flexDirection="row" columnGap={1}>
              <Button
                key={`link:${link.url}`}
                label={shown.length > room ? `${shown.slice(0, room - 1)}…` : shown}
                dimColor
                onPress={() => openPath($, [link.url], 'o link')}
              />
              <Text dimColor>{at(link.at)}</Text>
            </Box>
          )
        })
      )
  }

  return (
    <Box flexDirection="column" rowGap={1}>
      {header}
      {checksPart}
      {gitPart}
      <Box flexDirection="column">
        {tabs}
        {list}
      </Box>
    </Box>
  )
}

// This mod only watches: if its own code fails, the call goes on untouched.
const passThrough = <E, R>(_: unknown, e: E, next: (e: E) => R) => next(e)

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sessao',
      description: 'Painel da sessão: arquivos, verificação, git, prints e links',
    })
    void sessionOf($)
      .then(() => refreshGit($))
      .catch(() => undefined)
    return next(e)
  }).catch(passThrough)

  on('command.run', { command: 'sessao' }, async $ => {
    await sessionOf($)
    void refreshGit($)
    await $.ui.open({ id: PANE, title: 'Sessão' })
    return { text: 'Painel da sessão aberto.' }
  })

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const existed = await $.fs.exists(e.file_path).catch(() => true)
    const ran = await next(e)
    if (!isOk(ran)) return ran
    await touch($, e.file_path, existed ? 'editado' : 'criado')
    if (IMAGE.test(e.file_path)) await addShot($, e.file_path)
    await refreshGit($)
    return ran
  }).catch(passThrough)

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const ran = await next(e)
    if (!isOk(ran)) return ran
    await touch($, e.file_path, 'editado')
    await refreshGit($)
    return ran
  }).catch(passThrough)

  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => {
    const ran = await next(e)
    if (!isOk(ran)) return ran
    await touch($, e.notebook_path, 'editado')
    await refreshGit($)
    return ran
  }).catch(passThrough)

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const ran = await next(e)
    if (!isOk(ran)) return ran
    if (IMAGE.test(e.file_path)) await addShot($, e.file_path)
    else await touch($, e.file_path, 'lido')
    return ran
  }).catch(passThrough)

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const startedAt = await $.clock.now()
    const ran = await next(e)
    if (ran.deny !== undefined || isBackground(ran.result)) return ran

    const output = ran.text ?? stdoutOf(ran.result)
    await recordChecks($, e.command, output.slice(-20_000), ran.isError === true)

    // A picture the command wrote: screencapture, Chrome --screenshot, a script.
    const text = `${e.command}\n${stdoutOf(ran.result)}`
    if (ran.isError !== true && NAMES_IMAGE.test(text)) {
      const homeDir = await homeOf($)
      const sessionCwd = await $.session.cwd()
      const cd = leadingCd(e.command)
      const cwd = cd === undefined ? sessionCwd : resolve(cd, homeDir, sessionCwd)
      for (const raw of picturesNamed(text).slice(0, 10)) {
        const path = resolve(raw, homeDir, cwd)
        const stat = await $.fs.stat(path).catch(() => undefined)
        // Only what this call wrote: a picture it merely names is not new.
        if (stat === undefined || stat.kind !== 'file' || stat.size === 0 || stat.mtimeMs < startedAt - 2_000) continue
        await addShot($, path)
      }
    }

    if (ran.isReadOnly !== true) await refreshGit($)
    return ran
  }).catch(passThrough)

  // The web addresses of each answer on the main conversation.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && e.answer !== '') await addLinks($, e.answer)
    return done
  }).catch(passThrough)

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => drawPane($, e, e.props.bodyColumns))
}
