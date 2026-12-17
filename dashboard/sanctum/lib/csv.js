// ─── CSV Export ─────────────────────────────────────────

/**
 * Quote a value for CSV. Values that a spreadsheet would run as a formula
 * (=, +, -, @, tab, carriage return) get a leading apostrophe.
 */
export function csvEscape(val) {
  if (val === null || val === undefined) return '';
  let str = String(val);
  if (typeof val !== 'number' && /^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

export function toCsv(header, rows) {
  return [header, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
}

export function sendCsv(res, filename, header, rows) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(toCsv(header, rows));
}
