import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { compare, readRun, snapshot, Snapshots, stepsOf, toolStep } from '../src/standalone/hand-runs.ts'

const cwd = '/w/desk'
const lines = (...events: unknown[]) => events.map(e => JSON.stringify(e))

test('what a hand did, read from what it wrote: Claude Code, Codex, dsh, OpenCode through ACP', () => {
  const claude = stepsOf(lines(
    { type: 'system', subtype: 'init', session_id: 'c-1' },
    { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '先看看文件。' }, { type: 'tool_use', name: 'Read', input: { file_path: '/w/desk/notes.txt' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: '...' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls -la' } }, { type: 'tool_use', name: 'TodoWrite', input: {} }] } },
    { type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/elsewhere' } }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/w/desk/out/summary.md' } }, { type: 'text', text: '写好了。\n```agent-autoloop\n{"resolve":[]}\n```' }] } },
    'not json',
  ), cwd)
  assert.equal(claude.session, 'c-1')
  assert.equal(claude.detailed, true)
  assert.deepEqual(claude.steps, [
    { kind: 'say', text: '先看看文件。' },
    { kind: 'read', text: '看了 notes.txt' },
    { kind: 'run', text: '运行 ls -la' },
    { kind: 'write', text: '写了 out/summary.md' },
    { kind: 'say', text: '写好了。' },
  ], 'a subagent\'s steps and its todo list are left out; the receipt is not her words')

  const codex = stepsOf(lines(
    { type: 'thread.started', thread_id: 't-9' },
    { type: 'item.completed', item: { type: 'command_execution', command: 'bash -lc "cat a.txt"' } },
    { type: 'item.completed', item: { type: 'file_change', changes: [{ path: '/w/desk/a.txt', kind: 'update' }, { path: '/w/desk/b.txt', kind: 'add' }] } },
    { type: 'item.completed', item: { type: 'agent_message', text: '改好了' } },
  ), cwd)
  assert.equal(codex.session, 't-9')
  assert.deepEqual(codex.steps.map(s => s.text), ['运行 bash -lc "cat a.txt"', '改了 a.txt', '写了 b.txt', '改好了'])

  const dsh = stepsOf(lines(
    { type: 'session', sessionId: 'd-3' },
    { type: 'tool_call', callId: '1', tool: 'grep', input: { pattern: '预算' } },
    { type: 'tool_call', callId: '2', tool: 'edit', input: { path: 'notes.txt' } },
    { type: 'text', text: '整理好了' },
    { type: 'final', text: '整理好了', reason: { kind: 'completed' } },
  ), cwd)
  assert.equal(dsh.session, 'd-3')
  assert.deepEqual(dsh.steps.map(s => s.text), ['找了 预算', '改了 notes.txt', '整理好了'])

  const acp = stepsOf(lines({ session: 'ses_1', started: true }, { session: 'ses_1', text: '排好了。\n```agent-autoloop\n{}\n```', finished: true }), cwd)
  assert.deepEqual(acp, { steps: [{ kind: 'say', text: '排好了。' }], session: 'ses_1', detailed: false }, 'only its last words: the desk says so')

  assert.deepEqual(toolStep('mcp__her__web_search', { query: '天气' }, cwd), { kind: 'web', text: '上网搜 天气' })
  assert.deepEqual(toolStep('mystery', {}, cwd), { kind: 'other', text: '用了 mystery' })
})

test('a run\'s files, every attempt and turn in order', () => {
  const home = mkdtempSync(join(tmpdir(), 'her-runs-'))
  const runs = join(home, 'worker', 'runs')
  mkdirSync(join(runs, '7-1'), { recursive: true })
  mkdirSync(join(runs, '7-2'), { recursive: true })
  mkdirSync(join(runs, '17-1'), { recursive: true })
  writeFileSync(join(runs, '7-1', 'stdout-1.log'), lines({ type: 'session', sessionId: 's' }, { type: 'text', text: '第一次' }).join('\n'))
  writeFileSync(join(runs, '7-2', 'stdout-1.log'), lines({ type: 'text', text: '第二次' }).join('\n'))
  writeFileSync(join(runs, '7-2', 'stdout-2.log'), lines({ type: 'text', text: '接着' }).join('\n'))
  writeFileSync(join(runs, '17-1', 'stdout-1.log'), lines({ type: 'text', text: '别的一轮' }).join('\n'))
  assert.deepEqual(readRun(home, 7, cwd).steps.map(s => s.text), ['第一次', '第二次', '接着'])
  assert.deepEqual(readRun(home, 99, cwd).steps, [])
  assert.deepEqual(readRun(join(home, 'nowhere'), 7, cwd), { steps: [], detailed: false })
})

test('what changed in a place: new, changed, gone; folders that are not work are skipped', () => {
  const place = mkdtempSync(join(tmpdir(), 'her-place-'))
  writeFileSync(join(place, 'keep.txt'), 'a')
  writeFileSync(join(place, 'edit.txt'), 'a')
  writeFileSync(join(place, 'gone.txt'), 'a')
  mkdirSync(join(place, 'node_modules'))
  writeFileSync(join(place, 'node_modules', 'x.js'), 'x')
  mkdirSync(join(place, '.omo'))
  writeFileSync(join(place, '.omo', 'note.json'), '{}')
  const home = mkdtempSync(join(tmpdir(), 'her-home-'))
  const notes = new Snapshots(home)
  notes.take('job-1', place)
  assert.deepEqual(Object.keys(snapshot(place)).sort(), ['edit.txt', 'gone.txt', 'keep.txt'])
  writeFileSync(join(place, 'edit.txt'), 'changed')
  utimesSync(join(place, 'edit.txt'), new Date(), new Date(Date.now() + 5000))
  rmSync(join(place, 'gone.txt'))
  mkdirSync(join(place, 'out'))
  writeFileSync(join(place, 'out', 'new.md'), '# hi')
  assert.deepEqual(notes.changes('job-1', place), { added: ['out/new.md'], changed: ['edit.txt'], removed: ['gone.txt'] })
  assert.equal(notes.changes('no-note', place), undefined)
  assert.deepEqual(compare({}, {}), { added: [], changed: [], removed: [] })
})
