const INVALID_FILENAME_CHARACTERS = new Set('<>:"/\\|?*'.split(''))

/**
 * Produces a portable base filename without stripping Unicode letters.
 * Path separators, reserved punctuation and control characters become hyphens.
 */
export function safeFileBaseName(value: string, fallback: string): string {
  const normalized = [...value.normalize('NFC')].map((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    const controlCharacter = codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)
    return INVALID_FILENAME_CHARACTERS.has(character) || controlCharacter ? '-' : character
  }).join('')
  const safe = normalized
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  return safe || fallback
}
