import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { getTestName, run } from './utils'

const WARN_FRAGMENT =
  'only takes effect for CommonJS output when `splitting` is enabled and `treeshake` is disabled'
const SOURCE = { 'input.ts': 'export default { hello: "world" };\n' }
const NO_COLOR_ENV = { NO_COLOR: '1' }

function evaluateCjs(code: string): unknown {
  const exp = {}
  const mod = { exports: exp }
  runInNewContext(code, { module: mod, exports: exp })
  return mod.exports
}

describe('cjsInterop without splitting warning', () => {
  it.each([
    ['explicit cjs format', ['--format', 'cjs', '--cjsInterop']],
    ['default cjs format not specified via CLI', ['--cjsInterop']],
    [
      'explicit --no-splitting',
      ['--format', 'cjs', '--cjsInterop', '--no-splitting'],
    ],
  ])(
    'emits a warning once without failing the build (%s)',
    async (_label, flags) => {
      const result = await run(`${getTestName()}-${_label}`, SOURCE, {
        flags,
        env: NO_COLOR_ENV,
      })

      expect(result.logs).toContain('Warning:')
      expect(result.logs).toContain(WARN_FRAGMENT)
      expect(result.logs.split(WARN_FRAGMENT).length - 1).toBe(1)

      // Warning-only behavior: cjsInterop still stays inert without splitting.
      const exported = evaluateCjs(result.output) as { default?: unknown }
      expect(exported.default).toEqual({ hello: 'world' })
    },
  )

  it('warns when cjsInterop is configured in tsup.config.ts without splitting', async () => {
    const result = await run(
      `${getTestName()}-config`,
      {
        ...SOURCE,
        'tsup.config.ts':
          'export default { entry: ["input.ts"], format: ["cjs"], cjsInterop: true }\n',
      },
      {
        env: NO_COLOR_ENV,
      },
    )

    expect(result.logs).toContain(WARN_FRAGMENT)
  })

  it('does not warn for --dts-only --cjsInterop and still emits .d.ts output', async () => {
    const result = await run(`${getTestName()}-dts-only`, SOURCE, {
      flags: ['--format', 'cjs', '--dts-only', '--cjsInterop'],
      env: NO_COLOR_ENV,
    })

    expect(result.logs).not.toContain(WARN_FRAGMENT)
    const dtsFiles = result.outFiles.filter((name) =>
      /\.d\.[cm]?ts$/.test(name),
    )
    expect(dtsFiles.length).toBe(1)
    expect(result.outFiles.filter((name) => name.endsWith('.js'))).toHaveLength(
      0,
    )
    const declaration = await result.getFileContent(`dist/${dtsFiles[0]}`)
    expect(declaration.length).toBeGreaterThan(0)
    expect(declaration).toContain('hello')
  })

  it('does not warn for --format esm --cjsInterop', async () => {
    const result = await run(`${getTestName()}-esm-only`, SOURCE, {
      flags: ['--format', 'esm', '--cjsInterop'],
      env: NO_COLOR_ENV,
    })

    expect(result.logs).not.toContain(WARN_FRAGMENT)
    expect(result.outFiles.some((name) => /\.m?js$/.test(name))).toBe(true)
  })

  it('also warns on the treeshake path without splitting where exports break', async () => {
    const result = await run(`${getTestName()}-treeshake`, SOURCE, {
      flags: ['--format', 'cjs', '--cjsInterop', '--treeshake'],
      env: NO_COLOR_ENV,
    })

    expect(result.logs).toContain(WARN_FRAGMENT)
    expect(result.logs.split(WARN_FRAGMENT).length - 1).toBe(1)
  })

  it('warns when splitting and treeshake are both enabled', async () => {
    const result = await run(`${getTestName()}-treeshake-splitting`, SOURCE, {
      flags: ['--format', 'cjs', '--cjsInterop', '--splitting', '--treeshake'],
      env: NO_COLOR_ENV,
    })

    expect(result.logs).toContain(WARN_FRAGMENT)
    expect(result.logs.split(WARN_FRAGMENT).length - 1).toBe(1)
  })

  it('does not warn when splitting is enabled and actually converts default export', async () => {
    const result = await run(`${getTestName()}-with-splitting`, SOURCE, {
      flags: ['--format', 'cjs', '--cjsInterop', '--splitting'],
      env: NO_COLOR_ENV,
    })

    expect(result.logs).not.toContain(WARN_FRAGMENT)
    expect(evaluateCjs(result.output)).toEqual({ hello: 'world' })
  })
})
