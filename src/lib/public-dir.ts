import fs from 'node:fs'
import path from 'node:path'
import { copyDirSync } from '../fs'
import { removeFiles, slash } from '../utils'
import type { NormalizedOptions } from '../options'

export const copyPublicDir = (
  publicDir: string | boolean | undefined,
  outDir: string,
) => {
  if (!publicDir) return
  copyDirSync(path.resolve(publicDir === true ? 'public' : publicDir), outDir)
}

export const isInPublicDir = (
  publicDir: string | boolean | undefined,
  filePath: string,
) => {
  if (!publicDir) return false
  const publicPath = slash(
    path.resolve(publicDir === true ? 'public' : publicDir),
  )
  return slash(path.resolve(filePath)).startsWith(`${publicPath}/`)
}

export async function removeDtsFiles(
  options: Pick<NormalizedOptions, 'clean' | 'outDir' | 'publicDir'>,
) {
  if (!options.clean) return
  const publicRoot = options.publicDir
    ? path.resolve(options.publicDir === true ? 'public' : options.publicDir)
    : undefined
  // Keep declaration files copied from `publicDir` in the output directory
  await removeFiles(['**/*.d.{ts,mts,cts}'], options.outDir, (file) => {
    if (!publicRoot) return true
    const relativePath = path.relative(options.outDir, file)
    return !fs.existsSync(path.join(publicRoot, relativePath))
  })
}
