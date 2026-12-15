/**
 * Minimal, zero-dependency ZIP archive writer using Node's built-in zlib.
 * Supports UTF-8 paths and deflate compression so admins can download source updates directly.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  path: string;
  data: Buffer;
  mtime?: Date;
}

function dosTimeDate(date: Date): { time: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const mins = date.getMinutes();
  const secs = Math.floor(date.getSeconds() / 2);
  return {
    time: (hours << 11) | (mins << 5) | secs,
    dosDate: ((year - 1980) << 9) | (month << 5) | day,
  };
}

export function buildZip(entries: ZipEntry[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.path.replace(/\\/g, '/'), 'utf8');
    const raw = entry.data;
    const deflated = deflateRawSync(raw, { level: 6 });
    const useDeflate = deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const { time, dosDate } = dosTimeDate(entry.mtime ?? new Date());

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(time, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(time, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

/** Reads store (method 0) and deflate (method 8) ZIP archives using the central directory. */
export function readZip(buf: Buffer, maxTotalBytes = 64 * 1024 * 1024): ZipEntry[] {
  if (buf.length < 22) throw new Error('Invalid ZIP archive');

  let eocdOffset = -1;
  const searchStart = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= searchStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('Invalid ZIP central directory');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralSize = buf.readUInt32LE(eocdOffset + 12);
  const centralOffset = buf.readUInt32LE(eocdOffset + 16);
  if (centralOffset + centralSize > eocdOffset) throw new Error('Corrupt ZIP central directory bounds');

  const entries: ZipEntry[] = [];
  let cursor = centralOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Corrupt ZIP entry header');
    }
    const method = buf.readUInt16LE(cursor + 10);
    const expectedCrc = buf.readUInt32LE(cursor + 16);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);

    const entryName = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('Corrupt ZIP local header');
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buf.length) throw new Error('Truncated ZIP entry data');

    totalUncompressed += uncompSize;
    if (totalUncompressed > maxTotalBytes) throw new Error('ZIP archive exceeds maximum allowed size');

    const compressed = buf.subarray(dataStart, dataStart + compSize);
    const raw =
      method === 0
        ? Buffer.from(compressed)
        : method === 8
          ? inflateRawSync(compressed, { maxOutputLength: maxTotalBytes })
          : (() => {
              throw new Error(`Unsupported ZIP compression method: ${method}`);
            })();

    if (crc32(raw) !== expectedCrc) throw new Error(`CRC mismatch for ${entryName}`);
    entries.push({ path: entryName, data: raw });
  }

  return entries;
}

const EXCLUDE_DIRS = new Set(['node_modules', 'dist', 'data', 'certs', '.git', '.claude', '.playwright-cli']);
const EXCLUDE_REL_PREFIXES = ['public/downloads/', 'public/assets/aistudio/', 'test/output/'];
const EXCLUDE_FILES = new Set(['.env', 'metadata.json']);

export function collectProjectFiles(rootDir: string, archivePrefix = 'web-soh'): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const walk = (dir: string, relBase: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (EXCLUDE_DIRS.has(entry.name)) continue;
        const nextRel = relBase ? `${relBase}/${entry.name}` : entry.name;
        if (EXCLUDE_REL_PREFIXES.some((p) => `${nextRel}/`.startsWith(p))) continue;
        walk(path.join(dir, entry.name), nextRel);
        continue;
      }
      if (!entry.isFile()) continue;
      if (EXCLUDE_FILES.has(entry.name) || entry.name.endsWith('.log') || entry.name.endsWith('.db') || entry.name.endsWith('.zip')) continue;
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (EXCLUDE_REL_PREFIXES.some((p) => rel.startsWith(p))) continue;
      const fullPath = path.join(dir, entry.name);
      const st = statSync(fullPath);
      entries.push({
        path: `${archivePrefix}/${rel}`,
        data: readFileSync(fullPath),
        mtime: st.mtime,
      });
    }
  };
  walk(rootDir, '');
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}
