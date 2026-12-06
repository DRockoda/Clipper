import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw);

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

/**
 * Lists a zip archive's files from its central directory. Enough for release archives (stored or
 * deflated entries, no ZIP64, no encryption): tool downloads don't need a zip dependency.
 */
export function zipEntries(zip: Buffer): ZipEntry[] {
  // The end-of-central-directory record sits in the last 22 + 65535 bytes (after an optional comment).
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip file');
  const count = zip.readUInt16LE(eocd + 10);
  const dirOffset = zip.readUInt32LE(eocd + 16);
  if (count === 0xffff || dirOffset === 0xffffffff) throw new Error('ZIP64 archives are not supported');
  const entries: ZipEntry[] = [];
  let p = dirOffset;
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(p) !== CENTRAL) throw new Error('Corrupt zip central directory');
    const flags = zip.readUInt16LE(p + 8);
    if (flags & 1) throw new Error('Encrypted zip entries are not supported');
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    entries.push({
      method: zip.readUInt16LE(p + 10),
      crc: zip.readUInt32LE(p + 16),
      compressedSize: zip.readUInt32LE(p + 20),
      size: zip.readUInt32LE(p + 24),
      localOffset: zip.readUInt32LE(p + 42),
      name: zip.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** One file's contents, CRC-checked. */
export async function zipRead(zip: Buffer, entry: ZipEntry): Promise<Buffer> {
  const p = entry.localOffset;
  if (zip.readUInt32LE(p) !== LOCAL) throw new Error(`Corrupt zip entry ${entry.name}`);
  const start = p + 30 + zip.readUInt16LE(p + 26) + zip.readUInt16LE(p + 28);
  const raw = zip.subarray(start, start + entry.compressedSize);
  let data: Buffer;
  if (entry.method === 0) data = Buffer.from(raw);
  else if (entry.method === 8) data = await inflate(raw);
  else throw new Error(`Unsupported zip compression (method ${entry.method}) for ${entry.name}`);
  if (data.length !== entry.size || crc32(data) >>> 0 !== entry.crc >>> 0) throw new Error(`Checksum mismatch in zip entry ${entry.name}`);
  return data;
}

/** Reads the file whose name (ignoring folders and case) is `fileName`. */
export async function zipExtract(zip: Buffer, fileName: string): Promise<Buffer> {
  const want = fileName.toLowerCase();
  const entry = zipEntries(zip).find((e) => (e.name.split('/').pop() ?? '').toLowerCase() === want);
  if (!entry) throw new Error(`${fileName} not found in the archive`);
  return zipRead(zip, entry);
}
