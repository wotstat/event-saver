export type ParsedVersion = {
  readonly components: readonly [major: number, minor: number, patch: number, revision: number]
  readonly isPrerelease: boolean
  readonly suffixNumber: number
}

export function modVersionParse(version: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)\.(\d+)(-[\da-z.-]+)?(?:\+[\da-z.-]+)?$/i.exec(version)
  if (!match) return null

  const [, major, minor, patch, revision, suffix] = match
  const components = [Number(major), Number(minor), Number(patch), Number(revision)] as const
  const suffixNumber = Number(suffix?.match(/\.(\d+)$/)?.[1] ?? -1)
  if (!components.every(Number.isSafeInteger) || !Number.isSafeInteger(suffixNumber)) return null

  return { components, isPrerelease: suffix !== undefined, suffixNumber }
}

/**
 * 1.6.5.2-a < 1.6.5.2-a.0 < 1.6.5.2-a.2 < 1.6.5.2-a.10 < 1.6.5.2 < 1.6.5.10
 * 1.6.5.2-alpha.1 = 1.6.5.2-a.1
 */
export function modVersionCompare(left: string | ParsedVersion | null, right: string | ParsedVersion | null) {
  const a = typeof left === 'string' ? modVersionParse(left) : left
  const b = typeof right === 'string' ? modVersionParse(right) : right
  if (!a || !b) return null

  for (let index = 0; index < a.components.length; index++) {
    const difference = a.components[index] - b.components[index]
    if (difference !== 0) return Math.sign(difference)
  }

  if (a.isPrerelease !== b.isPrerelease) return a.isPrerelease ? -1 : 1
  return Math.sign(a.suffixNumber - b.suffixNumber)
}
