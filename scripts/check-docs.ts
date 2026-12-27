import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { scripts } from '../package.json';
import { ROOT, trackedFiles } from './repo';

const FENCE = /^(```|~~~)[\s\S]*?^\1/gm;
const LINK = /\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g;
const HEADING = /^#{1,6}\s+(.+)$/gm;
const COMMAND = /\bbun run (?!-)([\w:-]+)/g;

const packageScripts = trackedFiles('--', 'packages/*/package.json').flatMap((file) =>
  Object.keys(JSON.parse(readFileSync(join(ROOT, file), 'utf8')).scripts ?? {}),
);
const knownScripts = new Set([...Object.keys(scripts), ...packageScripts]);

function withoutFences(markdown: string): string {
  return markdown.replace(FENCE, (block) => block.replace(/[^\n]/g, ' '));
}

function anchors(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const result = new Set<string>();
  for (const [, heading = ''] of withoutFences(markdown).matchAll(HEADING)) {
    const slug = heading
      .trim()
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-');
    const repeated = seen.get(slug) ?? 0;
    seen.set(slug, repeated + 1);
    result.add(repeated === 0 ? slug : `${slug}-${repeated}`);
  }
  return result;
}

function brokenLink(file: string, target: string): string | undefined {
  if (/^[a-z][a-z+.-]*:/i.test(target)) return undefined;
  const [path = '', anchor] = target.split('#');
  const absolute = path === '' ? join(ROOT, file) : join(ROOT, dirname(file), decodeURI(path));
  if (!existsSync(absolute)) return `missing file ${target}`;
  if (anchor && absolute.endsWith('.md') && !anchors(readFileSync(absolute, 'utf8')).has(anchor)) {
    return `missing heading ${target}`;
  }
  return undefined;
}

const files = trackedFiles('--', '*.md').filter((file) => !file.startsWith('fixtures/'));
const findings = files.flatMap((file) => {
  const markdown = readFileSync(join(ROOT, file), 'utf8');
  const lineOf = (index: number) => markdown.slice(0, index).split('\n').length;
  const links = [...withoutFences(markdown).matchAll(LINK)].flatMap((match) => {
    const problem = brokenLink(file, match[1] ?? '');
    return problem === undefined ? [] : [`${file}:${lineOf(match.index)}: ${problem}`];
  });
  const commands = [...markdown.matchAll(COMMAND)]
    .filter((match) => !knownScripts.has(match[1] ?? ''))
    .map((match) => `${file}:${lineOf(match.index)}: unknown script \`${match[0]}\``);
  return [...links, ...commands];
});

if (findings.length > 0) {
  console.error('docs: broken links or commands');
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}
console.log(`docs: links and commands are valid in ${files.length} files`);
