import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { expect, TestRunner } from 'vitest'
import { exec } from 'tinyexec'
import { glob } from 'tinyglobby'
import treeKill from 'tree-kill'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const cacheDir = path.resolve(__dirname, '.cache')
const bin = path.resolve(__dirname, '../dist/cli-default.js')

export function getTestName() {
  const name = expect
    .getState()
    .currentTestName?.replace(/^[a-z]+/g, '_')
    .replace(/-/g, '_')

  if (!name) {
    throw new Error('No test name')
  }

  return name
}

export async function run(
  title: string,
  files: { [name: string]: string },
  options: {
    entry?: string[]
    flags?: string[]
    env?: Record<string, string>
  } = {},
) {
  const test = TestRunner.getCurrentTest()
  if (!test) throw new Error('run must be called from a test')

  const finish = new AbortController()
  const signal = AbortSignal.any([test.context.signal, finish.signal])
  let child: ChildProcess | undefined
  let stopping: Promise<void> | undefined

  test.context.onTestFinished(async () => {
    finish.abort()
    await Promise.all([stopping, settled])
  })
  signal.addEventListener(
    'abort',
    () => {
      if (!child) return
      stopping = stopCli(child)
      // The finish hook awaits this same promise and reports any cleanup error.
      stopping.catch(() => {})
    },
    { once: true },
  )

  const testDir = path.resolve(cacheDir, filenamify(title))
  const result = start()
  // The caller observes the CLI result. Teardown only waits for it to settle.
  const settled = result.then(
    () => {},
    () => {},
  )
  return result

  async function start() {
    signal.throwIfAborted()
    await writeFixtures(testDir, files)
    signal.throwIfAborted()

    const entry = options.entry || ['input.ts']
    const command = exec(bin, [...entry, ...(options.flags || [])], {
      nodeOptions: {
        cwd: testDir,
        env: { ...process.env, ...options.env },
        // On POSIX a separate process group lets cleanup signal descendants too.
        detached: process.platform !== 'win32',
      },
    })
    child = command.process
    return collectOutput(testDir, command)
  }
}

async function writeFixtures(testDir: string, files: Record<string, string>) {
  // Write entry files on disk
  const writes = await Promise.allSettled(
    Object.keys(files).map(async (name) => {
      const filePath = path.resolve(testDir, name)
      const parentDir = path.dirname(filePath)
      // Thanks to `recursive: true`, this doesn't fail even if the directory already exists.
      await fsp.mkdir(parentDir, { recursive: true })
      return fsp.writeFile(filePath, files[name], 'utf8')
    }),
  )
  for (const write of writes) {
    if (write.status === 'rejected') throw write.reason
  }
}

async function collectOutput(
  testDir: string,
  command: ReturnType<typeof exec>,
) {
  const { stdout, stderr } = await command

  const logs = stdout + stderr
  if (command.exitCode !== 0) {
    throw new Error(logs)
  }

  // Get output
  const outFiles = await glob(['**/*'], {
    cwd: path.resolve(testDir, 'dist'),
  }).then((res) => res.sort())

  return {
    get output() {
      return fs.readFileSync(path.resolve(testDir, 'dist/input.js'), 'utf8')
    },
    outFiles,
    logs,
    outDir: path.resolve(testDir, 'dist'),
    getFileContent(filename: string) {
      return fsp.readFile(path.resolve(testDir, filename), 'utf8')
    },
  }
}

async function stopCli(child: ChildProcess) {
  const { pid, exitCode, signalCode } = child
  if (!pid || exitCode !== null || signalCode !== null) return

  if (process.platform === 'win32') {
    await new Promise<void>((resolve, reject) => {
      treeKill(pid, 'SIGKILL', (error) => {
        if (
          error &&
          !(
            'code' in error &&
            error.code === 128 &&
            (child.exitCode !== null || child.signalCode !== null)
          )
        ) {
          reject(error)
        } else {
          resolve()
        }
      })
    })
    return
  }

  const group = -pid
  if (!signalGroup('SIGKILL')) return

  // The CLI's close event can precede exit of descendants with their own stdio.
  const deadline = performance.now() + 9000
  while (signalGroup(0)) {
    if (performance.now() >= deadline) {
      throw new Error('Timed out waiting for the CLI process group to exit')
    }
    await setTimeout(20)
  }

  function signalGroup(signal: NodeJS.Signals | 0) {
    try {
      process.kill(group, signal)
      return true
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
        return false
      }
      throw error
    }
  }
}

function filenamify(input: string) {
  return input.replace(/[^a-zA-Z0-9]/g, '-')
}
