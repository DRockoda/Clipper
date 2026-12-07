import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * A small zip writer and reader for .clipprofile files: stored or deflated entries, no encryption,
 * no zip64 (a profile is a few files). The reader is strict because the file may come from anyone:
 * it caps entry count and sizes, checks every CRC and refuses names that could escape a folder.
 */

export interface ZipEntry {
  name: string;
  data: Buffer;
}

export const ZIP_LIMITS: { entries: number; entryBytes: number; totalBytes: number } = {
  entries: 64,
  /** Largest single file once unpacked. */
  entryBytes: 1024 * 1024 * 1024,
  /** All files together once unpacked. */
  totalBytes: 2 * 1024 * 1024 * 1024,
} as const;

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;

/** DOS date and time for "now" (zip has no other kind). */
function dosTime(d = new Date()): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export function writeZip(entries: readonly ZipEntry[], now = new Date()): Buffer {
  if (entries.length > 0xffff) throw new Error('Too many files for a zip.');
  const { time, date } = dosTime(now);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data) >>> 0;
    const packed = entry.data.length > 64 ? deflateRawSync(entry.data, { level: 6 }) : entry.data;
    const method = packed === entry.data || packed.length >= entry.data.length ? 0 : 8;
    const body = method === 8 ? packed : entry.data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const centralSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** Entry names that are safe to use under a folder: no drive, no `..`, no absolute path. */
export function isSafeEntryName(name: string): boolean {
  if (!name || name.length > 240 || name.includes('\0') || name.includes('\\')) return false;
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return false;
  return name.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

export function readZip(buf: Buffer, limits: { entries: number; entryBytes: number; totalBytes: number } = ZIP_LIMITS): ZipEntry[] {
  // End of central directory: scan back over the (empty) comment.
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('This is not a zip file.');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  if (count > limits.entries) throw new Error('The file has too many entries.');
  const out: ZipEntry[] = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CENTRAL) throw new Error('The zip directory is damaged.');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const packedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localAt = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new Error('Encrypted zips are not supported.');
    if (name.endsWith('/')) continue; // a folder entry
    if (!isSafeEntryName(name)) throw new Error(`Unsafe file name in the zip: ${name.slice(0, 60)}`);
    if (size > limits.entryBytes) throw new Error('A file in the zip is too large.');
    total += size;
    if (total > limits.totalBytes) throw new Error('The zip is too large when unpacked.');
    if (localAt + 30 > buf.length || buf.readUInt32LE(localAt) !== LOCAL) throw new Error('The zip is damaged.');
    const dataAt = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
    if (dataAt + packedSize > buf.length) throw new Error('The zip is cut short.');
    const body = buf.subarray(dataAt, dataAt + packedSize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(body);
    else if (method === 8) data = inflateRawSync(body, { maxOutputLength: Math.max(1, size) });
    else throw new Error('The zip uses a compression this app does not read.');
    if (data.length !== size || crc32(data) >>> 0 !== crc) throw new Error(`${name} is damaged (checksum).`);
    out.push({ name, data });
  }
  return out;
}
