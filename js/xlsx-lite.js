// Zero-dependency lightweight XLSX & RFC-4180 CSV parser working in both Browser and Node.js.
// Supports stored (method 0) and deflate (method 8) ZIP entries, sharedStrings, inlineStr,
// numeric/date serial cells, and quoted multi-line CSV cells.

function readU16(view, off) {
  return view.getUint16(off, true);
}

function readU32(view, off) {
  return view.getUint32(off, true);
}

async function inflateRawBytes(bytes) {
  // Browser Web Streams DecompressionStream (Chrome 80+, Safari 16.4+, Firefox 113+)
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  }
  // Node.js fallback (dynamic specifier so browser bundlers do not try to resolve node:zlib)
  const modName = 'node:' + 'zlib';
  const zlib = await import(/* @vite-ignore */ modName);
  return new Uint8Array(zlib.inflateRawSync(bytes));
}

/**
 * Extract named files from a ZIP ArrayBuffer/Uint8Array using the Central Directory.
 */
async function unzipEntries(arrayBuffer, wantedPaths) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end
  let eocdOff = -1;
  const minOff = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOff; i--) {
    if (readU32(view, i) === 0x06054b50) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff === -1) throw new Error('Invalid .xlsx file (not a valid ZIP archive).');

  const cdEntries = readU16(view, eocdOff + 10);
  const cdOffset = readU32(view, eocdOff + 16);
  const decoder = new TextDecoder('utf-8');
  const wanted = wantedPaths ? new Set(wantedPaths) : null;
  const results = new Map();

  let off = cdOffset;
  for (let i = 0; i < cdEntries; i++) {
    if (readU32(view, off) !== 0x02014b50) break;
    const method = readU16(view, off + 10);
    const compSize = readU32(view, off + 20);
    const nameLen = readU16(view, off + 28);
    const extraLen = readU16(view, off + 30);
    const commentLen = readU16(view, off + 32);
    const localHdrOff = readU32(view, off + 42);
    const name = decoder.decode(bytes.subarray(off + 46, off + 46 + nameLen));
    off += 46 + nameLen + extraLen + commentLen;

    if (wanted && !wanted.has(name) && !name.startsWith('xl/worksheets/sheet')) continue;

    // Read local file header to find exact data offset
    if (readU32(view, localHdrOff) !== 0x04034b50) continue;
    const lNameLen = readU16(view, localHdrOff + 26);
    const lExtraLen = readU16(view, localHdrOff + 28);
    const dataStart = localHdrOff + 30 + lNameLen + lExtraLen;
    const compressed = bytes.subarray(dataStart, dataStart + compSize);

    let raw;
    if (method === 0) {
      raw = compressed;
    } else if (method === 8) {
      raw = await inflateRawBytes(compressed);
    } else {
      continue;
    }
    results.set(name, decoder.decode(raw));
  }

  return results;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function colLettersToIndex(letters) {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseSharedStrings(xml) {
  const strings = [];
  if (!xml) return strings;
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml))) {
    const inner = m[1];
    // Concatenate all <t> nodes inside <si> (handles rich-text <r><t> runs)
    let text = '';
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm;
    while ((tm = tRe.exec(inner))) {
      text += decodeXmlEntities(tm[1]);
    }
    strings.push(text);
  }
  return strings;
}

function parseDateStyleIndices(stylesXml) {
  const dateStyleIds = new Set();
  if (!stylesXml) return dateStyleIds;

  // Custom numFmt definitions that look like dates or times (attribute-order agnostic)
  const customDateFmtIds = new Set();
  const numFmtRe = /<numFmt\b([^>]*?)\/?>/g;
  let m;
  while ((m = numFmtRe.exec(stylesXml))) {
    const attrs = m[1];
    const idM = attrs.match(/\bnumFmtId="(\d+)"/);
    const codeM = attrs.match(/\bformatCode="([^"]*)"/);
    if (!idM || !codeM) continue;
    const id = parseInt(idM[1], 10);
    const code = decodeXmlEntities(codeM[1]).toLowerCase();
    if (/[dmy]/.test(code) && !/0\.0/.test(code)) {
      customDateFmtIds.add(id);
    } else if (/h:m/.test(code)) {
      customDateFmtIds.add(id);
    }
  }

  // Built-in Excel date/time numFmtIds: 14..22, 45..47
  const isDateOrTimeFmt = (id) => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || customDateFmtIds.has(id);

  const cellXfsMatch = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
  if (!cellXfsMatch) return dateStyleIds;

  const xfRe = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g;
  let idx = 0;
  let xm;
  while ((xm = xfRe.exec(cellXfsMatch[1]))) {
    const numFmtMatch = xm[1].match(/numFmtId="(\d+)"/);
    if (numFmtMatch) {
      const id = parseInt(numFmtMatch[1], 10);
      if (isDateOrTimeFmt(id)) {
        dateStyleIds.add(idx);
      }
    }
    idx++;
  }
  return dateStyleIds;
}

/**
 * Convert Excel serial date/time number (1900 date system) to ISO date or HH:MM.
 */
export function excelSerialToString(num) {
  if (!Number.isFinite(num)) return String(num);
  // Pure time fraction (0 <= num < 1) -> HH:MM
  if (num >= 0 && num < 1) {
    const totalMins = Math.round(num * 24 * 60);
    const h = Math.floor(totalMins / 60) % 24;
    const mins = totalMins % 60;
    return `${String(h).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  }
  // Excel date serial (e.g. 46177 -> 2026-06-04); epoch 1899-12-30 accounts for 1900 leap-year bug
  if (num >= 20000 && num <= 80000) {
    const wholeDays = Math.floor(num);
    const ms = Date.UTC(1899, 11, 30) + wholeDays * 86400000;
    const d = new Date(ms);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  return String(num);
}

function parseWorksheetRows(sheetXml, sharedStrings, dateStyleIds) {
  const rows = [];
  if (!sheetXml) return rows;

  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(sheetXml))) {
    const rowArr = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rm[1]))) {
      const attrs = cm[1];
      const body = cm[2] || '';
      if (!body) continue;

      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/);
      const colIdx = refMatch ? colLettersToIndex(refMatch[1]) : rowArr.length;
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const type = typeMatch ? typeMatch[1] : '';
      const styleMatch = attrs.match(/\bs="(\d+)"/);
      const styleIdx = styleMatch ? parseInt(styleMatch[1], 10) : -1;

      let value = '';
      if (type === 's') {
        const vm = body.match(/<v>([\s\S]*?)<\/v>/);
        const sIdx = vm ? parseInt(vm[1], 10) : -1;
        value = sharedStrings[sIdx] ?? '';
      } else if (type === 'inlineStr') {
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm;
        while ((tm = tRe.exec(body))) value += decodeXmlEntities(tm[1]);
      } else if (type === 'str' || type === 'b' || type === 'e') {
        const vm = body.match(/<v>([\s\S]*?)<\/v>/);
        value = vm ? decodeXmlEntities(vm[1]) : '';
      } else {
        const vm = body.match(/<v>([\s\S]*?)<\/v>/);
        if (vm) {
          const rawStr = vm[1].trim();
          const num = Number(rawStr);
          if (Number.isFinite(num) && (dateStyleIds.has(styleIdx) || (num >= 0 && num < 1 && rawStr.includes('.')))) {
            value = excelSerialToString(num);
          } else {
            value = rawStr;
          }
        }
      }

      while (rowArr.length < colIdx) rowArr.push('');
      rowArr[colIdx] = value;
    }
    if (rowArr.some((cell) => String(cell).trim() !== '')) {
      rows.push(rowArr);
    }
  }
  return rows;
}

/**
 * Parse the first worksheet of an .xlsx file into a 2D array of strings.
 */
export async function parseXlsxBuffer(arrayBuffer) {
  const entries = await unzipEntries(arrayBuffer, [
    'xl/sharedStrings.xml',
    'xl/styles.xml',
    'xl/worksheets/sheet1.xml',
  ]);
  const sharedStrings = parseSharedStrings(entries.get('xl/sharedStrings.xml'));
  const dateStyleIds = parseDateStyleIndices(entries.get('xl/styles.xml'));

  // Prefer sheet1.xml, fallback to first available worksheet
  let sheetXml = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetXml) {
    for (const [name, xml] of entries.entries()) {
      if (name.startsWith('xl/worksheets/sheet') && name.endsWith('.xml')) {
        sheetXml = xml;
        break;
      }
    }
  }
  if (!sheetXml) throw new Error('No worksheet found inside .xlsx file.');
  return parseWorksheetRows(sheetXml, sharedStrings, dateStyleIds);
}

/**
 * RFC-4180 compliant CSV parser that properly preserves embedded newlines inside quoted fields
 * (e.g., Warwick's ES2D3-15 multi-line Paper Title cells).
 */
export function parseCsvRows(text) {
  const str = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inQuotes) {
      if (ch === '"' && str[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && str[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}
