// -----------------------------------------------------------------------------
// Minimal ZIP reader for the GTFS archive.
//
// A GTFS feed is a plain ZIP of CSV files. Node's zlib inflates the "deflate"
// entries; this module only walks the central directory to find them, so the
// image needs no unzip library. ZIP64 archives are not supported (a GTFS
// archive is a few megabytes).
// -----------------------------------------------------------------------------

import { inflateRawSync } from 'node:zlib';

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_HEADER = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

function findEndOfCentralDirectory(buffer) {
  // The record is 22 bytes, followed by a comment of at most 65535 bytes.
  const lowest = Math.max(0, buffer.length - 22 - 0xffff);
  for (let offset = buffer.length - 22; offset >= lowest; offset -= 1) {
    if (buffer.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY) {
      return offset;
    }
  }
  throw new Error('Not a ZIP archive (end of central directory not found)');
}

/**
 * List the entries of a ZIP archive.
 *
 * @param {Buffer} buffer the whole archive
 * @returns {Map<string, { read: () => Buffer }>} entries by file name; `read`
 *   inflates the entry on demand.
 */
export function readZip(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    buffer = Buffer.from(buffer);
  }
  const eocd = findEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();

  for (let i = 0; i < entryCount; i += 1) {
    if (buffer.readUInt32LE(offset) !== CENTRAL_DIRECTORY_HEADER) {
      throw new Error('Corrupted ZIP central directory');
    }
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;

    entries.set(name, {
      read() {
        if (buffer.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_HEADER) {
          throw new Error(`Corrupted ZIP entry ${name}`);
        }
        // The local header has its own name/extra lengths.
        const dataStart =
          localHeaderOffset +
          30 +
          buffer.readUInt16LE(localHeaderOffset + 26) +
          buffer.readUInt16LE(localHeaderOffset + 28);
        const data = buffer.subarray(dataStart, dataStart + compressedSize);
        if (method === METHOD_STORED) return data;
        if (method === METHOD_DEFLATE) return inflateRawSync(data);
        throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
      },
    });
  }
  return entries;
}
