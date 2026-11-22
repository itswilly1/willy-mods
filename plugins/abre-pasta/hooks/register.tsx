import type { EngineInterface, FsStat, Register } from 'claude-code'

// One button per folder, at most this many under a reply.
const MAX_FOLDERS = 4
// Paths looked up on disk per reply, so a long list of names stays cheap.
const MAX_LOOKUPS = 16
// How long a lookup is reused: a reply redraws on every scroll.
const LOOKUP_MS = 10_000

/** A folder a reply names, and what its button opens. */
type Folder = {
  /** The folder, absolute. */
  folder: string
  /** The file named in it, shown selected; absent when the reply named the folder itself. */
  file?: string
}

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

/** A path as written, made absolute: `~` is home, a relative one is under the project. */
function resolve(raw: string, home: string, cwd: string): string {
  let path = raw.replace(/^(\$HOME|~)(?=\/|$)/, home)
  if (!path.startsWith('/')) path = `${cwd}/${path}`
  return normalize(path)
}

/** What follows a path in prose and is not part of it: a period, `:42`, a markdown mark. */
function trim(path: string): string {
  let was = ''
  while (was !== path) {
    was = path
    path = path.replace(/:\d+(?::\d+)?(?:-\d+)?$/, '').replace(/[.,;:!?*_]+$/, '')
  }
  return path
}

const HOME_OR_ROOT = /^(?:~|\$HOME)?\/|^\.{1,2}\//
// A relative path with a folder in it and no spaces: `android/app/build.gradle.kts`, `docs/`.
const RELATIVE = /^[\w@.-]+(?:(?:\/[^\s/]+)+\/?|\/)$/

function looksLikePath(text: string): boolean {
  if (text === '' || text.includes('\n') || /^[a-z][\w+.-]*:\/\//i.test(text)) return false
  return HOME_OR_ROOT.test(text) || RELATIVE.test(text)
}

/** The paths a reply names, in order: in code spans, link targets, and bare `~/` or `/` paths in prose. */
function named(text: string): string[] {
  // Code blocks hold commands and listings, not paths to open.
  const prose = text.replace(/^ {0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, '')
  const found: { at: number; path: string }[] = []

  for (const match of prose.matchAll(/`([^`\n]+)`/g)) {
    const inside = trim(match[1]?.trim() ?? '')
    if (looksLikePath(inside)) found.push({ at: match.index, path: inside })
  }
  for (const match of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
    let target = match[1] ?? ''
    if (target.startsWith('file://')) {
      try {
        target = decodeURIComponent(target.slice('file://'.length))
      } catch {
        continue
      }
    }
    target = trim(target)
    if (looksLikePath(target)) found.push({ at: match.index, path: target })
  }
  // Bare paths, outside code spans so a span is not read twice.
  const bare = prose.replace(/`[^`\n]*`/g, m => ' '.repeat(m.length)).replace(/\]\([^)\s]*\)/g, m => ' '.repeat(m.length))
  for (const match of bare.matchAll(/(?:^|[\s(*_])((?:~|\$HOME)?\/[^\s`'"<>()\[\]]+)/g)) {
    const path = trim(match[1] ?? '')
    if (path.length > 1) found.push({ at: match.index, path })
  }

  const seen = new Set<string>()
  return found
    .sort((a, b) => a.at - b.at)
    .map(f => f.path)
    .filter(path => !seen.has(path) && Boolean(seen.add(path)))
}

const lookups = new Map<string, { at: number; stat: Promise<FsStat | undefined> }>()

async function statOf($: EngineInterface, path: string): Promise<FsStat | undefined> {
  const now = await $.clock.now()
  const kept = lookups.get(path)
  if (kept !== undefined && now - kept.at < LOOKUP_MS) return kept.stat
  const stat = $.fs.stat(path).catch(() => undefined)
  lookups.set(path, { at: now, stat })
  if (lookups.size > 500) lookups.delete(lookups.keys().next().value ?? '')
  return stat
}

let home: string | undefined

/** The folders a reply names that exist, one per folder, in the order named. */
async function foldersIn($: EngineInterface, text: string): Promise<Folder[]> {
  const paths = named(text)
  if (paths.length === 0) return []
  home ??= (await $.env.get('HOME')) ?? ''
  const cwd = await $.session.cwd()

  const folders: Folder[] = []
  for (const raw of paths.slice(0, MAX_LOOKUPS)) {
    const path = resolve(raw, home, cwd)
    if (path === '/' || path === home) continue
    const stat = await statOf($, path)
    if (stat === undefined || stat.kind === 'other') continue
    const entry: Folder = stat.kind === 'dir' ? { folder: path } : { folder: dirname(path), file: path }
    if (folders.some(f => f.folder === entry.folder)) continue
    folders.push(entry)
    if (folders.length >= MAX_FOLDERS) break
  }
  return folders
}

/** Each button's label: the folder's name, with its parent where two share a name. */
function labels(folders: readonly Folder[]): string[] {
  const names = folders.map(f => basename(f.folder))
  return folders.map((f, i) => {
    const name = names[i] ?? ''
    const isShared = names.filter(n => n === name).length > 1
    return `pasta ${isShared ? `${basename(dirname(f.folder))}/${name}` : name}`
  })
}

async function reveal($: EngineInterface, target: Folder): Promise<void> {
  const path = target.file ?? target.folder
  if (!(await $.fs.exists(path).catch(() => false))) {
    $.ui.toast(`${basename(path)} não existe mais`)
    return
  }
  // -R opens the folder in the Finder with the file selected.
  const argv = target.file === undefined ? ['open', target.folder] : ['open', '-R', target.file]
  const opened = await $.process.run(argv).catch(() => undefined)
  if (opened === undefined || opened.exitCode !== 0) $.ui.toast(`Não consegui abrir a pasta de ${basename(path)}`)
}

// The reply is drawn as usual whatever happens here.
const passThrough = <E, R>(_: unknown, e: E, next: (e: E) => R) => next(e)

export const register: Register = on => {
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    // Opening a folder is for the Mac in front of you, not a phone.
    if (e.surface === 'mobile' || e.props.isSummary === true) return next(e)
    const folders = await foldersIn($, e.props.text)
    if (folders.length === 0) return next(e)

    const { Box, Button } = $.ui.resolve(e)
    const names = labels(folders)
    const row = await next(e)
    return (
      <Box flexDirection="column">
        {row}
        <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginLeft={2}>
          {folders.map((target, i) => (
            <Button key={`pasta-${i}`} label={names[i] ?? 'pasta'} dimColor onPress={() => reveal($, target)} />
          ))}
        </Box>
      </Box>
    )
  }).catch(passThrough)
}
