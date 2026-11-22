import type { On, RenderSurface } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

type Run = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean; isStderrTruncated: boolean }
const ran = (exitCode = 0): Run => ({ exitCode, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false })

const AAB = '/Users/w/Developer/app/timer/android/app/build/outputs/bundle/release/app-release.aab'

// The machine beneath the mod: what exists on disk, and the commands it ran.
function engine(on: On, files: Record<string, 'file' | 'dir'>) {
  const runs: string[][] = []
  mock.clock(on, { now: 10_000 })
  mock.env(on, { HOME: '/Users/w' })
  on('session.cwd', () => ({ value: '/Users/w/Developer/app/timer' }))
  on('fs.stat', (_, e) => {
    const kind = files[e.path]
    return kind === undefined ? { deny: 'ENOENT' } : { value: { kind, size: 10, mtimeMs: 1, isLink: false } }
  })
  on('fs.exists', (_, e) => ({ value: files[e.path] !== undefined }))
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    return { value: ran() }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>reply</Text>
  })
  return { runs }
}

function reply(text: string, surface: RenderSurface = 'terminal') {
  return {
    plugin: 'abre-pasta',
    surface,
    component: 'AssistantMessage',
    requestId: 'r1',
    props: { text, isFirstOfReply: true },
  } as const
}

test('a file in the reply gets a button that shows it in its folder', async ($, on) => {
  const { runs } = engine(on, { [AAB]: 'file' })
  const text = `Pronto.\n\n**Arquivo para subir:** \`~/Developer/app/timer/android/app/build/outputs/bundle/release/app-release.aab\`, gerado às 10:42.`

  const ui = await $.ui.mount(reply(text))
  expect((await ui.find({ type: 'Text', text: 'reply' }))?.text).toBe('reply')
  expect((await ui.find({ type: 'Button', key: 'pasta-0' }))?.props.label).toBe('pasta release')

  await ui.press({ key: 'pasta-0' })
  expect(runs).toEqual([['open', '-R', AAB]])
  await ui.unmount()
})

test('a bare path in prose counts, without the period after it', async ($, on) => {
  engine(on, { [AAB]: 'file' })
  const ui = await $.ui.mount(reply(`Arquivo: ${AAB}.`))
  expect((await ui.find({ type: 'Button', key: 'pasta-0' }))?.props.label).toBe('pasta release')
  await ui.unmount()
})

test('a reply with no path that exists keeps its row alone', async ($, on) => {
  engine(on, {})
  const ui = await $.ui.mount(reply('Rode `/start` e veja `~/nada/aqui.txt` ou https://example.com/a/b.'))
  expect((await ui.find({ type: 'Text', text: 'reply' }))?.text).toBe('reply')
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('paths inside a code block are left out', async ($, on) => {
  engine(on, { [AAB]: 'file' })
  const ui = await $.ui.mount(reply(`Rode:\n\n\`\`\`\nls ${AAB}\n\`\`\`\n`))
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('a folder opens itself, and a relative path with a line is found under the project', async ($, on) => {
  const { runs } = engine(on, {
    '/Users/w/Developer/app/timer/docs': 'dir',
    '/Users/w/Developer/app/timer/src/main.ts': 'file',
  })
  const ui = await $.ui.mount(reply('Veja `docs/` e o ajuste em `src/main.ts:42`.'))
  expect((await ui.find({ type: 'Button', key: 'pasta-0' }))?.props.label).toBe('pasta docs')
  expect((await ui.find({ type: 'Button', key: 'pasta-1' }))?.props.label).toBe('pasta src')

  await ui.press({ key: 'pasta-0' })
  await ui.press({ key: 'pasta-1' })
  expect(runs).toEqual([
    ['open', '/Users/w/Developer/app/timer/docs'],
    ['open', '-R', '/Users/w/Developer/app/timer/src/main.ts'],
  ])
  await ui.unmount()
})

test('two files in one folder make one button; two folders of one name say their parent', async ($, on) => {
  engine(on, {
    '/Users/w/a/src/one.ts': 'file',
    '/Users/w/a/src/two.ts': 'file',
    '/Users/w/b/src/three.ts': 'file',
  })
  const ui = await $.ui.mount(reply('Mudei `~/a/src/one.ts`, `~/a/src/two.ts` e `~/b/src/three.ts`.'))
  expect((await ui.find({ type: 'Button', key: 'pasta-0' }))?.props.label).toBe('pasta a/src')
  expect((await ui.find({ type: 'Button', key: 'pasta-1' }))?.props.label).toBe('pasta b/src')
  expect(await ui.find({ type: 'Button', key: 'pasta-2' })).toBeUndefined()
  await ui.unmount()
})

test('a file gone by the press says so instead of opening', async ($, on) => {
  const files: Record<string, 'file' | 'dir'> = { [AAB]: 'file' }
  const { runs } = engine(on, files)
  const ui = await $.ui.mount(reply(`\`${AAB}\``))
  delete files[AAB]
  await ui.press({ key: 'pasta-0' })
  expect(runs).toEqual([])
  await ui.unmount()
})

test('a phone gets the reply without buttons', async ($, on) => {
  engine(on, { [AAB]: 'file' })
  const ui = await $.ui.mount(reply(`\`${AAB}\``, 'mobile'))
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})
