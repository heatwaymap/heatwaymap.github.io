/** Writes a zip from parts that workers have already compressed, without joining them in memory. */
export interface Packed { bytes: Uint8Array; size: number; crc: number }

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
export function crc32(data: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipBlob(files: { name: string; packed: Packed }[], when = new Date()): Blob {
  const parts: BlobPart[] = [], directory: BlobPart[] = [];
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  let offset = 0, listed = 0;
  const record = (size: number, write: (v: DataView) => void) => { const v = new DataView(new ArrayBuffer(size)); write(v); return v.buffer; };
  for (const { name, packed } of files) {
    const label = new TextEncoder().encode(name);
    // The fields both records share: version, UTF-8 names, deflate, time, date, checksum, sizes, name length
    const common = (v: DataView, at: number) => {
      v.setUint16(at, 20, true); v.setUint16(at + 2, 0x800, true); v.setUint16(at + 4, 8, true); v.setUint16(at + 6, time, true); v.setUint16(at + 8, date, true);
      v.setUint32(at + 10, packed.crc, true); v.setUint32(at + 14, packed.bytes.length, true); v.setUint32(at + 18, packed.size, true); v.setUint16(at + 22, label.length, true);
    };
    parts.push(record(30, v => { v.setUint32(0, 0x04034b50, true); common(v, 4); }), label, packed.bytes as BlobPart);
    directory.push(record(46, v => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, offset, true); }), label);
    offset += 30 + label.length + packed.bytes.length; listed += 46 + label.length;
  }
  if (offset + listed > 0xffffffff || files.length > 0xffff) throw new Error('the library is too big for one zip');
  const end = record(22, v => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, listed, true); v.setUint32(16, offset, true); });
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}
