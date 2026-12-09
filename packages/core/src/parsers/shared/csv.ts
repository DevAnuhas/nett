/** The field separators Nett reads: comma (RFC 4180), semicolon and tab (some banks' exports). */
export type CsvDelimiter = ',' | ';' | '\t';

/**
 * Minimal RFC 4180 CSV reader: quoted fields, doubled quotes, delimiters and line breaks inside
 * quotes, CRLF / LF / CR line ends. Blank lines come back as `['']` so callers can see the
 * structure of header blocks. Never throws: an unterminated quote runs to the end of the input.
 */
export function parseCsv(text: string, delimiter: CsvDelimiter = ','): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const n = text.length;

  const endField = (): void => {
    record.push(field);
    field = '';
  };
  const endRecord = (): void => {
    endField();
    records.push(record);
    record = [];
  };

  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
    } else if (ch === delimiter) {
      endField();
      i += 1;
    } else if (ch === '\r' || ch === '\n') {
      endRecord();
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (field !== '' || record.length > 0 || inQuotes) endRecord();
  return records;
}
