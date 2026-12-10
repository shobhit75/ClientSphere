export class CsvParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvParseError";
  }
}

/**
 * Small RFC-4180-style parser for bounded uploads. It preserves commas and
 * newlines inside quoted cells, handles doubled quotes and CRLF, and rejects
 * malformed quoting instead of silently shifting column positions.
 */
export function parseCsv(
  input: string,
  limits: { maxRows?: number; maxColumns?: number } = {},
): string[][] {
  const maxRows = limits.maxRows ?? 5001;
  const maxColumns = limits.maxColumns ?? 50;
  if (input.includes("\u0000")) throw new CsvParseError("CSV contains a null character.");

  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let quoteClosed = false;

  const pushField = () => {
    record.push(field);
    field = "";
    quoteClosed = false;
    if (record.length > maxColumns) {
      throw new CsvParseError("CSV has more than " + maxColumns + " columns.");
    }
  };
  const pushRecord = () => {
    pushField();
    records.push(record);
    record = [];
    if (records.length > maxRows) {
      throw new CsvParseError("CSV has more than " + (maxRows - 1) + " data rows.");
    }
  };

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];

    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          quoteClosed = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (quoteClosed) {
      if (character === ",") {
        pushField();
      } else if (character === "\n" || character === "\r") {
        pushRecord();
        if (character === "\r" && input[index + 1] === "\n") index += 1;
      } else if (character !== " " && character !== "\t") {
        throw new CsvParseError("Unexpected character after a closing quote.");
      }
      continue;
    }

    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === '"') {
      throw new CsvParseError("A quote appeared inside an unquoted CSV cell.");
    } else if (character === ",") {
      pushField();
    } else if (character === "\n" || character === "\r") {
      pushRecord();
      if (character === "\r" && input[index + 1] === "\n") index += 1;
    } else {
      field += character;
    }
  }

  if (quoted) throw new CsvParseError("CSV ended before a quoted cell was closed.");
  if (field.length > 0 || record.length > 0 || records.length === 0) {
    pushRecord();
  }

  return records;
}
