import { access, readFile } from 'node:fs/promises'
import { expect, test, vi } from 'vitest'
import { run } from './utils'

test('closes the watch CLI and its child when the test finishes', async ({
  onTestFinished,
}) => {
  const title = 'watch-cli-cleanup'
  const fixture = new URL(`./.cache/${title}/`, import.meta.url)
  let pids: number[] = []

  onTestFinished(async () => {
    expect(pids).toHaveLength(2)
    await vi.waitFor(() => {
      for (const pid of pids) {
        expect(() => process.kill(pid, 0)).toThrow(/ESRCH/)
      }
    })
    await expect(running).rejects.toThrow()
  })

  const running = run(
    title,
    {
      'input.ts': 'export const value = 42',
      'tsup.config.ts': `
        import { spawn } from 'node:child_process'
        import { writeFileSync } from 'node:fs'

        export default {
          onSuccess() {
            const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], {
              stdio: 'ignore',
            })
            writeFileSync('pids.json', JSON.stringify([process.pid, child.pid]))
            setTimeout(() => process.exit(1), 15000).unref()
          },
        }
      `,
    },
    { flags: ['--watch'] },
  )
  running.catch(() => {})

  pids = await vi.waitFor(
    async () => {
      await access(new URL('dist/input.js', fixture))
      const pids: number[] = JSON.parse(
        await readFile(new URL('pids.json', fixture), 'utf8'),
      )
      for (const pid of pids) process.kill(pid, 0)
      return pids
    },
    { timeout: 10000 },
  )
})
