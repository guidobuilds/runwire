import { pipeline, Readable } from 'node:stream';
import type { ReadableStream as NodeWebStream } from 'node:stream/web';
import { createZstdDecompress } from 'node:zlib';
import type { AdapterContext } from '@runwire/core';

export function openRollout(ctx: AdapterContext, path: string): ReadableStream<Uint8Array> {
  const stream = ctx.fs.openStream(path);
  if (!path.endsWith('.zst')) return stream;
  const decompress = createZstdDecompress();
  pipeline(Readable.fromWeb(stream as unknown as NodeWebStream), decompress, () => {});
  return Readable.toWeb(decompress) as unknown as ReadableStream<Uint8Array>;
}
