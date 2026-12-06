import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PageText, PdfMetadata, PdfTextResult } from '../types/document';

interface ParsedDocxBlock {
  kind: 'heading' | 'paragraph' | 'table' | 'pageBreak';
  level?: number;
  text?: string;
  bold?: boolean;
  italic?: boolean;
  isListItem?: boolean;
  rows?: string[][];
}

const WIN_ANSI_SPECIAL: Record<number, number> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

function sanitizeWinAnsi(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 32;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += ch;
    } else if (WIN_ANSI_SPECIAL[code] !== undefined) {
      out += ch;
    } else if (code === 0x09) {
      out += ' ';
    } else if (code === 0x0a) {
      out += '\n';
    } else {
      out += '?';
    }
  }
  return out;
}

function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function extractParagraphText(pXml: string): {
  text: string;
  bold: boolean;
  italic: boolean;
  headingLevel?: number;
  isListItem: boolean;
  hasPageBreak: boolean;
} {
  const styleMatch = pXml.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/i);
  let headingLevel: number | undefined;
  if (styleMatch) {
    const val = styleMatch[1].toLowerCase();
    if (val === 'title' || val === 'titulo' || val === 'título') {
      headingLevel = 1;
    } else if (val === 'subtitle' || val === 'subtitulo' || val === 'subtítulo') {
      headingLevel = 2;
    } else if (val.startsWith('heading') || val.startsWith('titulo') || val.startsWith('título')) {
      const digits = val.replace(/\D/g, '');
      if (digits) headingLevel = Math.min(3, Math.max(1, Number(digits)));
    }
  }

  const isListItem = /<w:numPr\b/i.test(pXml);
  const hasPageBreak = /<w:br\b[^>]*w:type="page"/i.test(pXml);

  const runs = [...pXml.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/gi)];
  let text = '';
  let boldChars = 0;
  let italicChars = 0;
  let totalChars = 0;

  for (const r of runs) {
    const body = r[1];
    const isBold = /<w:b\b(?![^>]*w:val="(?:0|false)")/i.test(body);
    const isItalic = /<w:i\b(?![^>]*w:val="(?:0|false)")/i.test(body);
    const normalized = body
      .replace(/<w:tab\b[^>]*\/>/gi, '    ')
      .replace(/<w:br\b[^>]*\/>/gi, '\n');

    const tMatches = [...normalized.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi)];
    let runText = '';
    for (const t of tMatches) {
      runText += decodeXmlEntities(t[1]);
    }
    if (runText.length > 0) {
      text += runText;
      totalChars += runText.length;
      if (isBold) boldChars += runText.length;
      if (isItalic) italicChars += runText.length;
    }
  }

  return {
    text,
    bold: totalChars > 0 && boldChars * 2 >= totalChars,
    italic: totalChars > 0 && italicChars * 2 >= totalChars,
    headingLevel,
    isListItem,
    hasPageBreak,
  };
}

function parseDocxBlocks(docxBytes: Uint8Array): ParsedDocxBlock[] {
  if (!docxBytes || docxBytes.length === 0) {
    throw new Error('El archivo DOCX está vacío.');
  }

  const files = unzipSync(docxBytes);
  const docEntry = files['word/document.xml'];
  if (!docEntry) {
    throw new Error('El archivo no contiene word/document.xml válido.');
  }

  const xml = strFromU8(docEntry);
  const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i);
  // Control de cambios: lo borrado (<w:del>) y el origen de lo movido (<w:moveFrom>)
  // no forman parte del documento. Las marcas vacías (<w:del/>) se dejan intactas.
  const withoutRemoved = (bodyMatch ? bodyMatch[1] : xml).replace(
    /<w:(del|moveFrom)\b[^>]*?(?<!\/)>[\s\S]*?<\/w:\1>/g,
    ''
  );
  const { xml: body, boxes } = extractTextBoxes(dropDuplicateFallbacks(withoutRemoved));

  const blocks: ParsedDocxBlock[] = [];
  parseChunks(body, boxes, blocks);
  return blocks;
}

/**
 * Word guarda los cuadros de texto dos veces: la versión preferida (<mc:Choice>) y
 * una de respaldo. El respaldo solo se usa si la preferida no trae texto.
 */
function dropDuplicateFallbacks(xml: string): string {
  return xml.replace(
    /<mc:AlternateContent\b[^>]*>(?:(?!<mc:AlternateContent\b)[\s\S])*?<\/mc:AlternateContent>/g,
    (alternate) =>
      /<mc:Choice\b[\s\S]*?<w:t\b[\s\S]*?<\/mc:Choice>/.test(alternate)
        ? alternate.replace(/<mc:Fallback\b[^>]*>[\s\S]*?<\/mc:Fallback>/g, '')
        : alternate
  );
}

/** Saca los cuadros de texto de su párrafo para que no lo partan al analizarlo. */
function extractTextBoxes(xml: string): { xml: string; boxes: string[] } {
  const innermost = /<w:txbxContent\b[^>]*>((?:(?!<w:txbxContent\b)[\s\S])*?)<\/w:txbxContent>/g;
  const boxes: string[] = [];
  let current = xml;
  let previous: string;
  do {
    previous = current;
    current = current.replace(innermost, (_, inner: string) => `<txbx n="${boxes.push(inner) - 1}"/>`);
  } while (current !== previous);
  return { xml: current, boxes };
}

function parseChunks(body: string, boxes: string[], blocks: ParsedDocxBlock[]): void {
  const tokenRegex = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/gi;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(body)) !== null) {
    const chunk = match[0];
    for (const box of chunk.matchAll(/<txbx n="(\d+)"\/>/g)) {
      parseChunks(boxes[Number(box[1])], boxes, blocks);
    }
    if (chunk.startsWith('<w:tbl')) {
      const rows: string[][] = [];
      const rowMatches = chunk.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gi);
      for (const row of rowMatches) {
        const cells: string[] = [];
        const cellMatches = row[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gi);
        for (const cell of cellMatches) {
          const pMatches = [...cell[1].matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/gi)];
          const cellText = pMatches
            .map((p) => extractParagraphText(p[0]).text.trim())
            .filter(Boolean)
            .join(' ');
          cells.push(cellText);
        }
        if (cells.length > 0) rows.push(cells);
      }
      if (rows.length > 0) {
        blocks.push({ kind: 'table', rows });
      }
    } else {
      const parsed = extractParagraphText(chunk);
      if (parsed.headingLevel && parsed.text.trim()) {
        blocks.push({
          kind: 'heading',
          level: parsed.headingLevel,
          text: parsed.text,
          bold: true,
        });
      } else {
        blocks.push({
          kind: 'paragraph',
          text: parsed.text,
          bold: parsed.bold,
          italic: parsed.italic,
          isListItem: parsed.isListItem,
        });
      }
      if (parsed.hasPageBreak) {
        blocks.push({ kind: 'pageBreak' });
      }
    }
  }
}

function wrapTextToWidth(
  text: string,
  maxWidth: number,
  font: { widthOfTextAtSize: (t: string, s: number) => number },
  fontSize: number
): string[] {
  const result: string[] = [];
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      result.push('');
      continue;
    }
    const fits = (t: string) => font.widthOfTextAtSize(sanitizeWinAnsi(t), fontSize) <= maxWidth;
    // Una palabra más ancha que la línea se parte en trozos.
    const words = trimmed.split(/\s+/).flatMap((word) => {
      if (fits(word)) return [word];
      const pieces: string[] = [];
      let piece = '';
      for (const ch of word) {
        if (piece && !fits(piece + ch)) {
          pieces.push(piece);
          piece = ch;
        } else {
          piece += ch;
        }
      }
      return [...pieces, piece];
    });
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (!current || fits(candidate)) {
        current = candidate;
      } else {
        result.push(current);
        current = word;
      }
    }
    if (current) result.push(current);
  }
  return result.length > 0 ? result : [''];
}

export async function fallbackDocxToPdf(docxBytes: Uint8Array): Promise<Uint8Array> {
  const blocks = parseDocxBlocks(docxBytes);
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 56;
  const marginTop = 60;
  const marginBottom = 56;
  const contentWidth = pageWidth - marginX * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - marginTop;

  const ensureSpace = (needed: number) => {
    if (y - needed < marginBottom) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - marginTop;
    }
  };

  for (const block of blocks) {
    if (block.kind === 'pageBreak') {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - marginTop;
      continue;
    }

    if (block.kind === 'heading') {
      const size = block.level === 1 ? 18 : block.level === 2 ? 14.5 : 12.5;
      const lineHeight = size * 1.38;
      const lines = wrapTextToWidth(block.text ?? '', contentWidth, fontBold, size);
      ensureSpace(lines.length * lineHeight + 10);
      y -= 4;
      for (const line of lines) {
        page.drawText(sanitizeWinAnsi(line), {
          x: marginX,
          y,
          size,
          font: fontBold,
          color: rgb(0.09, 0.09, 0.09),
        });
        y -= lineHeight;
      }
      y -= 6;
      continue;
    }

    if (block.kind === 'paragraph') {
      const text = block.text ?? '';
      if (!text.trim()) {
        y -= 8;
        if (y < marginBottom) {
          page = pdfDoc.addPage([pageWidth, pageHeight]);
          y = pageHeight - marginTop;
        }
        continue;
      }
      const size = 11;
      const lineHeight = 16;
      const indent = block.isListItem ? 16 : 0;
      const font = block.bold ? fontBold : block.italic ? fontItalic : fontRegular;
      const lines = wrapTextToWidth(text, contentWidth - indent, font, size);

      lines.forEach((line, idx) => {
        ensureSpace(lineHeight);
        if (block.isListItem && idx === 0) {
          page.drawText('-', {
            x: marginX + 4,
            y,
            size,
            font: fontBold,
            color: rgb(0.09, 0.09, 0.09),
          });
        }
        page.drawText(sanitizeWinAnsi(line), {
          x: marginX + indent,
          y,
          size,
          font,
          color: rgb(0.09, 0.09, 0.09),
        });
        y -= lineHeight;
      });
      y -= 6;
      continue;
    }

    if (block.kind === 'table' && block.rows) {
      const size = 10;
      const lineHeight = 13;
      const padding = 7;
      const pageBody = pageHeight - marginTop - marginBottom;
      block.rows.forEach((row, rIdx) => {
        const colW = contentWidth / Math.max(1, row.length);
        const font = rIdx === 0 ? fontBold : fontRegular;
        const cells = row.map((cell) => wrapTextToWidth(cell, colW - 12, font, size));
        const total = Math.max(1, ...cells.map((lines) => lines.length));

        // Una fila que no cabe en una página entera se reparte entre varias.
        let start = 0;
        while (start < total) {
          const remaining = (total - start) * lineHeight + padding;
          ensureSpace(remaining <= pageBody ? remaining : lineHeight + padding);
          const fit = Math.floor((y - marginBottom - padding) / lineHeight);
          const count = Math.min(total - start, Math.max(1, fit));
          const height = count * lineHeight + padding;
          page.drawRectangle({
            x: marginX,
            y: y - height + 5,
            width: contentWidth,
            height,
            borderColor: rgb(0.86, 0.86, 0.86),
            borderWidth: 0.6,
          });
          cells.forEach((lines, cIdx) => {
            lines.slice(start, start + count).forEach((line, lIdx) => {
              page.drawText(sanitizeWinAnsi(line), {
                x: marginX + cIdx * colW + 6,
                y: y - 9 - lIdx * lineHeight,
                size,
                font,
                color: rgb(0.09, 0.09, 0.09),
              });
            });
          });
          y -= height;
          start += count;
        }
      });
      y -= 10;
    }
  }

  const allPages = pdfDoc.getPages();
  allPages.forEach((p, idx) => {
    p.drawText(sanitizeWinAnsi(`Página ${idx + 1} de ${allPages.length}`), {
      x: pageWidth - marginX - 72,
      y: 28,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.47, 0.47, 0.47),
    });
  });

  return pdfDoc.save();
}

export function fallbackBuildDocxFromPages(pages: PageText[], title: string): Uint8Array {
  const parts: string[] = [];

  if (pages.length === 0) {
    parts.push(
      `<w:p><w:r><w:t xml:space="preserve">${escapeXml(
        `${title} (sin texto extraíble; podría tratarse de un PDF escaneado).`
      )}</w:t></w:r></w:p>`
    );
  } else {
    pages.forEach((page, idx) => {
      if (idx > 0) {
        parts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      }
      if (page.paragraphs.length === 0) {
        parts.push('<w:p><w:r><w:t></w:t></w:r></w:p>');
      } else {
        page.paragraphs.forEach((para, pIdx) => {
          const trimmed = para.trim();
          if (!trimmed) return;
          const isHeading = idx === 0 && pIdx === 0 && trimmed.length <= 90 && !trimmed.endsWith('.');
          const pPr = isHeading ? '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' : '';
          parts.push(
            `<w:p>${pPr}<w:r><w:t xml:space="preserve">${escapeXml(trimmed)}</w:t></w:r></w:p>`
          );
        });
      }
    });
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${parts.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:color w:val="171717"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:pPr><w:spacing w:before="200" w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="171717"/></w:rPr>
  </w:style>
</w:styles>`;

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    'word/_rels/document.xml.rels': strToU8(docRels),
    'word/styles.xml': strToU8(styles),
    'word/document.xml': strToU8(documentXml),
  });
}

export async function extractPagesWithPdfJs(pdfBytes: Uint8Array): Promise<PdfTextResult> {
  const pdfjs = await import('pdfjs-dist');
  // In browser environments, configure worker from bundled pdfjs-dist; in Node tests, fallback works cleanly.
  if (typeof window !== 'undefined' && pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
  }

  const loadingTask = pdfjs.getDocument({ data: pdfBytes.slice() });
  const doc = await loadingTask.promise;
  const pages: PageText[] = [];
  const fullParts: string[] = [];

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const textContent = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const y = Array.isArray(item.transform) ? item.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = item.str;
      } else {
        currentLine += currentLine && item.str && !currentLine.endsWith(' ') ? ` ${item.str}` : item.str;
      }
      if (y !== null) lastY = y;
      if (item.hasEOL) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = '';
        lastY = null;
      }
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    if (lines.length > 0) {
      fullParts.push(lines.join('\n'));
    }
    pages.push({ pageNumber: i, paragraphs: lines });
  }

  return {
    pageCount: doc.numPages,
    pages,
    fullText: fullParts.join('\n\n'),
  };
}

export async function fallbackInspectPdf(pdfBytes: Uint8Array): Promise<PdfMetadata> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  return {
    pageCount: pdfDoc.getPageCount(),
    pdfVersion: '1.7',
    title: pdfDoc.getTitle() ?? null,
    author: pdfDoc.getAuthor() ?? null,
    creator: pdfDoc.getCreator() ?? null,
    isEncrypted: pdfDoc.isEncrypted,
    byteSize: pdfBytes.length,
  };
}

export async function fallbackMergePdfs(files: Uint8Array[]): Promise<Uint8Array> {
  if (files.length < 2) {
    throw new Error('Se requieren al menos 2 archivos PDF para unir.');
  }
  const merged = await PDFDocument.create();
  for (const bytes of files) {
    const src = await PDFDocument.load(bytes);
    const copiedPages = await merged.copyPages(src, src.getPageIndices());
    copiedPages.forEach((p) => merged.addPage(p));
  }
  return merged.save();
}

export function parsePageSpecification(spec: string, maxPages: number): number[] {
  const trimmed = spec.trim();
  if (!trimmed) {
    throw new Error('Especifica al menos una página (ej. 1-3, 5).');
  }
  const selected = new Set<number>();
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token.includes('-')) {
      const [sStr, eStr] = token.split('-');
      const start = Number(sStr.trim());
      const end = Number(eStr.trim());
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > maxPages) {
        throw new Error(`Rango inválido "${token}" (páginas disponibles: 1-${maxPages}).`);
      }
      for (let p = start; p <= end; p++) selected.add(p);
    } else {
      const p = Number(token);
      if (!Number.isInteger(p) || p < 1 || p > maxPages) {
        throw new Error(`Página inválida "${token}" (páginas disponibles: 1-${maxPages}).`);
      }
      selected.add(p);
    }
  }
  if (selected.size === 0) {
    throw new Error('No se seleccionó ninguna página válida.');
  }
  return [...selected].sort((a, b) => a - b);
}

export async function fallbackSplitPdf(pdfBytes: Uint8Array, pageSpec: string): Promise<Uint8Array> {
  const src = await PDFDocument.load(pdfBytes);
  const pages = parsePageSpecification(pageSpec, src.getPageCount());
  const out = await PDFDocument.create();
  const copied = await out.copyPages(
    src,
    pages.map((p) => p - 1)
  );
  copied.forEach((p) => out.addPage(p));
  return out.save();
}
