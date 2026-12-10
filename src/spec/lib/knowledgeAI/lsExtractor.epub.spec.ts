import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { lsExtractor } from '../../../lib/knowledgeAI/extractionProvider/lsExtractor';

// The epub loader imports epub2 lazily, and epub2 pulls in tslib, which defines its helpers
// (__awaiter, __extends, ...) as globals. Loading it here, before mocha takes its snapshot of
// the globals, keeps `--check-leaks` from reporting them as a leak of this test.
require('epub2');

/**
 * Writes a deflate-compressed zip archive, so the test does not depend on a zip library that
 * the code under test also uses. Compression keeps the chapter text out of the raw bytes, so
 * only a real zip read can find it.
 */
const writeZip = (
  filePath: string,
  entries: { name: string; content: string }[]
): void => {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.from(entry.content, 'utf8');
    const crc = zlib.crc32(raw);
    const data = zlib.deflateRawSync(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);

  fs.writeFileSync(
    filePath,
    Buffer.concat([...localParts, centralDirectory, end])
  );
};

const chapter = (title: string, text: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head>
<body><h1>${title}</h1><p>${text}</p></body></html>`;

describe('lsExtractor (epub)', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cognigy-cli-epub-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('extracts the text of every chapter of an epub file', async () => {
    const inputFile = path.join(tempDir, 'book.epub');
    writeZip(inputFile, [
      { name: 'mimetype', content: 'application/epub+zip' },
      {
        name: 'META-INF/container.xml',
        content: `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
      },
      {
        name: 'OEBPS/content.opf',
        content: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Sample</dc:title><dc:identifier id="id">sample</dc:identifier></metadata>
  <manifest>
    <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`,
      },
      {
        name: 'OEBPS/c1.xhtml',
        content: chapter('First', 'The quick brown fox jumps.'),
      },
      {
        name: 'OEBPS/c2.xhtml',
        content: chapter('Second', 'The lazy dog sleeps all day.'),
      },
    ]);

    const result = await lsExtractor('epub', {
      inputFile,
      outputFile: path.join(tempDir, 'out.txt'),
      url: '',
    });

    expect(result).to.include('The quick brown fox jumps.');
    expect(result).to.include('The lazy dog sleeps all day.');
  });
});
