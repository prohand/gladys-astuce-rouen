// -----------------------------------------------------------------------------
// CSV reader for the GTFS files (RFC 4180: quoted fields, doubled quotes).
//
// stop_times.txt weighs tens of megabytes: rows are read line by line from the
// inflated buffer and handed to a callback, never collected in an array.
// -----------------------------------------------------------------------------

/**
 * Split one CSV line into its fields.
 * @param {string} line
 * @returns {string[]}
 */
export function parseCsvLine(line) {
  if (!line.includes('"')) {
    return line.split(',');
  }
  const fields = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

/**
 * Read a GTFS CSV file row by row.
 *
 * GTFS fields never span lines in practice, so the reader splits on line
 * breaks first (much faster on stop_times.txt than a character state machine
 * over the whole file).
 *
 * @param {Buffer|string} content the file content (UTF-8, optional BOM)
 * @param {(row: Record<string, string>) => void} onRow called with each row,
 *   keyed by the header names
 */
export function forEachCsvRow(content, onRow) {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  let start = 0;
  // Skip the UTF-8 BOM.
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    start = 3;
  }
  let header = null;
  while (start < buffer.length) {
    let end = buffer.indexOf(0x0a, start);
    if (end === -1) end = buffer.length;
    let lineEnd = end;
    if (lineEnd > start && buffer[lineEnd - 1] === 0x0d) lineEnd -= 1;
    const line = buffer.toString('utf8', start, lineEnd);
    start = end + 1;
    if (line.length === 0) continue;
    const values = parseCsvLine(line);
    if (header === null) {
      header = values.map((name) => name.trim());
      continue;
    }
    const row = {};
    for (let i = 0; i < header.length; i += 1) {
      row[header[i]] = (values[i] ?? '').trim();
    }
    onRow(row);
  }
}
