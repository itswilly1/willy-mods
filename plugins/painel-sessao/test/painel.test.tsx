import type { On, RenderSurface } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

type Run = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean; isStderrTruncated: boolean }
const ran = (stdout = '', exitCode = 0): Run => ({ exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false })

const DIFF = 'diff --git a/src/a.ts b/src/a.ts\nindex 1..2 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n const a = 1\n-const b = 2\n+const b = 3\n'

type Options = {
  files?: Record<string, 'file' | 'dir'>
  isRepo?: boolean
  bash?: (command: string) => { stdout: string; isError?: boolean }
}

// The machine beneath the mod: the disk, git, date, open and sips.
function engine(on: On, options: Options = {}) {
  const files = { ...options.files }
  const opened: string[][] = []
  const opens: string[] = []
  const isRepo = options.isRepo ?? true
  mock.clock(on, { now: 10_000 })
  mock.env(on, { HOME: '/Users/w', TMPDIR: '/tmp/T/' })
  on('session.cwd', () => ({ value: '/p' }))
  on('command.register', () => ({ value: { command: 'sessao' } }))
  on('ui.open', (_, e) => {
    opens.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: '' }))
  on('fs.exists', (_, e) => ({ value: files[e.path] !== undefined || e.path.startsWith('/tmp/T/painel-sessao/') }))
  on('fs.stat', (_, e) => {
    const kind = files[e.path]
    return kind === undefined ? { deny: 'ENOENT' } : { value: { kind, size: 10, mtimeMs: 10_000, isLink: false } }
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    const [command] = argv
    if (command === 'open') opened.push(argv.slice(1))
    if (command === 'date') return { value: ran('-0300\n') }
    if (command !== 'git') return { value: ran() }
    if (!isRepo) return { value: ran('', 128) }
    const args = argv.slice(3).join(' ')
    if (args.startsWith('rev-parse')) return { value: ran('abc123\n') }
    if (args.startsWith('status')) return { value: ran('## main...origin/main\n M src/a.ts\n?? notes.md\n') }
    if (args.startsWith('log')) return { value: ran('9d7ccba\t1700000000\tabre-pasta: botão de pasta\n') }
    if (args.startsWith('diff --no-color --no-ext-diff abc123 -- /p/src/a.ts')) return { value: ran(DIFF) }
    return { value: ran() }
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Write') files[e.file_path] = 'file'
    if (e.tool === 'Bash' && options.bash !== undefined) {
      const out = options.bash(e.command)
      return { result: { stdout: out.stdout, stderr: '', interrupted: false }, text: out.stdout, isError: out.isError }
    }
    return { result: { stdout: '', stderr: '', interrupted: false } }
  })
  return { files, opened, opens }
}

function pane(surface: RenderSurface = 'terminal') {
  return {
    plugin: 'painel-sessao',
    surface,
    component: 'Pane',
    requestId: 'sessao',
    props: {
      title: 'Sessão',
      isFocused: false,
      bodyColumns: 48,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 40 },
      view: {},
    },
  } as const
}

test('/sessao opens the pane', async ($, on) => {
  const { opens } = engine(on)
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const done = await $.command.run({ command: 'sessao', args: '' })
  expect(done.text).toBe('Painel da sessão aberto.')
  expect(opens).toEqual(['sessao'])
})

test('files the session made, changed and read, newest first, with open, folder and diff', async ($, on) => {
  const { opened } = engine(on, { files: { '/p/src/a.ts': 'file', '/p/README.md': 'file' } })
  await $.tool.call({ tool: 'Read', file_path: '/p/README.md' })
  await $.tool.call({ tool: 'Edit', file_path: '/p/src/a.ts', old_string: 'b = 2', new_string: 'b = 3', replace_all: false })
  await $.tool.call({ tool: 'Write', file_path: '/p/src/new.ts', content: 'x' })

  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: 'p' }))?.text).toBe('p')
  expect((await ui.find({ type: 'Button', key: 'tab:arquivos' }))?.props.label).toBe('Arquivos 3')
  expect((await ui.find({ type: 'Text', text: /criado$/ }))?.text).toMatch(/criado/)
  expect((await ui.find({ type: 'Text', text: /editado$/ }))?.text).toMatch(/editado/)
  expect((await ui.find({ type: 'Text', text: /lido$/ }))?.text).toMatch(/lido/)
  // A file only read has no diff.
  expect(await ui.find({ type: 'Button', key: 'diff:/p/README.md' })).toBeUndefined()

  await ui.press({ key: 'pasta:/p/src/a.ts' })
  await ui.press({ key: 'abrir:/p/src/a.ts' })
  expect(opened).toEqual([['-R', '/p/src/a.ts'], ['/p/src/a.ts']])

  await ui.press({ key: 'diff:/p/src/a.ts' })
  const code = await ui.find({ type: 'Code' })
  expect(code?.props.format).toBe('diff')
  expect(code?.props.source).toBe('@@ -1,2 +1,2 @@\n const a = 1\n-const b = 2\n+const b = 3')
  await ui.unmount()
})

test('checks: the last test passed with its counts, the lint failed and shows its output', async ($, on) => {
  engine(on, {
    bash: command =>
      command.includes('lint')
        ? { stdout: 'src/a.ts:1 2 errors', isError: true }
        : { stdout: 'test/x.test.tsx:\n 8 pass\n 0 fail\nRan 8 tests' },
  })
  await $.tool.call({ tool: 'Bash', command: 'claude plugin test plugins/x' })
  await $.tool.call({ tool: 'Bash', command: 'npm run lint' })

  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: '8 pass · 0 fail · 8 tests' }))?.text).toBe('8 pass · 0 fail · 8 tests')
  expect((await ui.find({ type: 'Text', text: '✘' }))?.props.color).toBe('error')
  expect((await ui.find({ type: 'Text', text: '✔' }))?.props.color).toBe('success')

  await ui.press({ key: 'ver:lint' })
  expect((await ui.find({ type: 'Code' }))?.props.source).toBe('src/a.ts:1 2 errors')
  await ui.unmount()
})

test('a test run piped through tail that printed failures is a failure', async ($, on) => {
  engine(on, { bash: () => ({ stdout: ' 7 pass\n 1 fail\n' }) })
  await $.tool.call({ tool: 'Bash', command: 'npm test 2>&1 | tail -5' })
  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: '✘' }))?.props.color).toBe('error')
  await ui.unmount()
})

test('git: the branch, what has no commit, and the commits of the session', async ($, on) => {
  engine(on, { files: { '/p/src/a.ts': 'file' } })
  await $.tool.call({ tool: 'Edit', file_path: '/p/src/a.ts', old_string: 'a', new_string: 'b', replace_all: false })

  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: /^· main/ }))?.text).toBe('· main · 2 sem commit')
  expect((await ui.find({ type: 'Text', text: /notes\.md/ }))?.text).toBe('  ?? notes.md')
  expect((await ui.find({ type: 'Text', text: /^Commits na sessão/ }))?.text).toMatch(/^Commits na sessão: 1 · último 9d7ccba às \d\d:\d\d$/)
  await ui.unmount()
})

test('outside git the pane says so', async ($, on) => {
  engine(on, { isRepo: false })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'sessao', args: '' })
  await $.tool.call({ tool: 'Bash', command: 'touch x' })
  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: /^Git ·/ }))?.text).toBe('Git · fora de um repositório')
  await ui.unmount()
})

test('prints: a picture Claude reads is listed with open and folder', async ($, on) => {
  const path = '/Users/w/Desktop/Captura de Tela.png'
  const { opened } = engine(on, { files: { [path]: 'file' } })
  await $.tool.call({ tool: 'Read', file_path: path })

  const ui = await $.ui.mount(pane('desktop'))
  expect((await ui.find({ type: 'Button', key: 'tab:prints' }))?.props.label).toBe('Prints 1')
  expect((await ui.find({ type: 'Button', key: 'tab:arquivos' }))?.props.label).toBe('Arquivos 0')
  await ui.press({ key: 'tab:prints' })
  expect((await ui.find({ type: 'Text', text: 'Captura de Tela.png' }))?.text).toBe('Captura de Tela.png')
  await ui.press({ key: `pasta-print:${path}` })
  expect(opened).toEqual([['-R', path]])
  await ui.unmount()
})

test('links: the addresses of an answer, not those in its code blocks', async ($, on) => {
  const { opened } = engine(on)
  await $.turn.complete({
    answer: 'Abra http://localhost:8080/timer/ para ver.\n\n```\ncurl https://api.example.com/x\n```\n',
    durationMs: 1,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })

  const ui = await $.ui.mount(pane())
  await ui.press({ key: 'tab:links' })
  expect((await ui.find({ type: 'Button', key: 'link:http://localhost:8080/timer/' }))?.props.label).toBe('localhost:8080/timer/')
  expect(await ui.find({ type: 'Button', key: 'link:https://api.example.com/x' })).toBeUndefined()
  await ui.press({ key: 'link:http://localhost:8080/timer/' })
  expect(opened).toEqual([['http://localhost:8080/timer/']])
  await ui.unmount()
})

test('an empty session draws its empty states', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(pane('mobile'))
  expect((await ui.find({ type: 'Text', text: 'Nenhum build, teste ou lint ainda.' }))?.text).toBeDefined()
  expect((await ui.find({ type: 'Text', text: 'Nenhum arquivo ainda.' }))?.text).toBeDefined()
  await ui.unmount()
})

test('prints: on the terminal a picture is drawn small from a copy in the temporary folder', async ($, on) => {
  const path = '/Users/w/Desktop/home.png'
  engine(on, { files: { [path]: 'file' } })
  await $.tool.call({ tool: 'Read', file_path: path })

  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'tab:prints' })
  const image = await ui.find({ type: 'Image' })
  expect(String((image?.props.source as { file?: string } | undefined)?.file)).toMatch(/^\/tmp\/T\/painel-sessao\/[0-9a-f]+\.png$/)
  await ui.unmount()
})
