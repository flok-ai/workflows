import { readFile } from 'node:fs/promises';

const TRAILING_NEWLINES_REGEX = /\n+$/;

export async function readFileWithoutTrailingNewlines(path: string) {
  const content = await readFile(path, 'utf8');
  return content.replace(TRAILING_NEWLINES_REGEX, '');
}
