import { strToU8, zipSync } from 'fflate';

/**
 * #561: a made-up Word résumé for the ATS checker's tests (never a real one): the least a DOCX
 * needs, with optional parts that a real ATS reads badly (a table, a header with an email).
 */
export function fakeDocx(lines: string[], extra: { table?: boolean; headerEmail?: boolean } = {}) {
  const para = (t: string) =>
    `<w:p><w:r><w:t xml:space="preserve">${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>`;
  const table = extra.table
    ? '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
    : '';
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${ns}><w:body>${lines.map(para).join('')}${table}</w:body></w:document>`,
    ),
  };
  if (extra.headerEmail) {
    files['word/header1.xml'] = strToU8(`<w:hdr ${ns}>${para('sam@example.com')}</w:hdr>`);
  }
  return zipSync(files);
}

export const FAKE_RESUME = [
  'Sam Example',
  'sam@example.com · +1 555 010 0199',
  'Experience',
  'Backend Engineer, Acme (2019 – present)',
  '- Built Python services on AWS with PostgreSQL, serving 2 million users',
  '- Reduced API latency by 40% by moving reports to a queue',
  'Education',
  "Bachelor's degree in Computer Science, 2018",
  'Skills',
  'Python, PostgreSQL, AWS, Docker',
];
