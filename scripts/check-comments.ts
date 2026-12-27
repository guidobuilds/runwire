import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { ROOT, trackedFiles } from './repo';

const GENERATED = /^packages\/web\/src\/(components\/ui\/|routeTree\.gen\.ts$)/;
const DIRECTIVE = /^(\/\/\/\s*<reference\b|\/[/*]\s*(biome-ignore\b|@ts-expect-error\s+\S))/;

function comments(file: string): { line: number; text: string }[] {
  const text = readFileSync(join(ROOT, file), 'utf8');
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found = new Map<number, string>();

  const visit = (node: ts.Node): void => {
    const children = node.getChildren(source);
    if (children.length > 0) {
      children.forEach(visit);
      return;
    }
    if (node.kind === ts.SyntaxKind.JsxText) return;
    const start = node.getFullStart();
    const ranges = [
      ...(ts.getLeadingCommentRanges(text, start) ?? []),
      ...(ts.getTrailingCommentRanges(text, start) ?? []),
    ];
    for (const { pos, end } of ranges) {
      if (pos < node.getStart(source)) found.set(pos, text.slice(pos, end));
    }
  };
  visit(source);

  return [...found]
    .filter(([, comment]) => !DIRECTIVE.test(comment))
    .map(([pos, comment]) => ({
      line: source.getLineAndCharacterOfPosition(pos).line + 1,
      text: comment.split('\n', 1)[0] ?? '',
    }));
}

const files = trackedFiles('--', '*.ts', '*.tsx').filter((file) => !GENERATED.test(file));
const findings = files.flatMap((file) =>
  comments(file).map(({ line, text }) => `${file}:${line}: ${text}`),
);

if (findings.length > 0) {
  console.error('comments: improve the names or docs/ instead of adding a comment');
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}
console.log(`comments: none in ${files.length} files`);
