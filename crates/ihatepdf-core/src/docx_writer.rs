use crate::{CoreError, PageText};
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// Assemble a valid OOXML `.docx` archive from extracted pages and paragraphs.
pub fn build_docx_from_pages(pages: &[PageText], title: &str) -> Result<Vec<u8>, CoreError> {
    let mut buffer = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(&mut buffer);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file("[Content_Types].xml", options)
        .map_err(|e| CoreError::ZipError(e.to_string()))?;
    zip.write_all(CONTENT_TYPES_XML.as_bytes())
        .map_err(|e| CoreError::ZipError(e.to_string()))?;

    zip.start_file("_rels/.rels", options)
        .map_err(|e| CoreError::ZipError(e.to_string()))?;
    zip.write_all(RELS_XML.as_bytes())
        .map_err(|e| CoreError::ZipError(e.to_string()))?;

    zip.start_file("word/_rels/document.xml.rels", options)
        .map_err(|e| CoreError::ZipError(e.to_string()))?;
    zip.write_all(DOC_RELS_XML.as_bytes())
        .map_err(|e| CoreError::ZipError(e.to_string()))?;

    zip.start_file("word/styles.xml", options)
        .map_err(|e| CoreError::ZipError(e.to_string()))?;
    zip.write_all(STYLES_XML.as_bytes())
        .map_err(|e| CoreError::ZipError(e.to_string()))?;

    let document_xml = build_document_xml(pages, title);
    zip.start_file("word/document.xml", options)
        .map_err(|e| CoreError::ZipError(e.to_string()))?;
    zip.write_all(document_xml.as_bytes())
        .map_err(|e| CoreError::ZipError(e.to_string()))?;

    zip.finish()
        .map_err(|e| CoreError::ZipError(e.to_string()))?;

    Ok(buffer.into_inner())
}

fn build_document_xml(pages: &[PageText], title: &str) -> String {
    let mut body = String::new();

    if pages.is_empty() {
        body.push_str(&paragraph_xml(
            &format!("{} (sin texto extraíble; podría tratarse de un PDF escaneado).", title),
            None,
        ));
    } else {
        for (idx, page) in pages.iter().enumerate() {
            if idx > 0 {
                body.push_str("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
            }
            if page.paragraphs.is_empty() {
                body.push_str(&paragraph_xml("", None));
            } else {
                for (p_idx, para) in page.paragraphs.iter().enumerate() {
                    let trimmed = para.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    // Heuristic: short first line without terminal period looks like a heading
                    let is_heading = idx == 0
                        && p_idx == 0
                        && trimmed.len() <= 90
                        && !trimmed.ends_with('.');
                    let style = if is_heading { Some("Heading1") } else { None };
                    body.push_str(&paragraph_xml(trimmed, style));
                }
            }
        }
    }

    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    {body}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>"#
    )
}

fn paragraph_xml(text: &str, style: Option<&str>) -> String {
    let escaped = escape_xml(text);
    let p_pr = match style {
        Some(s) => format!(r#"<w:pPr><w:pStyle w:val="{s}"/></w:pPr>"#),
        None => String::new(),
    };
    format!(
        r#"<w:p>{p_pr}<w:r><w:t xml:space="preserve">{escaped}</w:t></w:r></w:p>"#
    )
}

fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\u{0000}'..='\u{0008}' | '\u{000B}' | '\u{000C}' | '\u{000E}'..='\u{001F}' => {}
            _ => out.push(ch),
        }
    }
    out
}

const CONTENT_TYPES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"#;

const RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"#;

const DOC_RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"#;

const STYLES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
        <w:sz w:val="22"/>
        <w:color w:val="171717"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="140" w:line="276" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:pPr>
      <w:spacing w:before="200" w:after="120"/>
    </w:pPr>
    <w:rPr>
      <w:b/>
      <w:sz w:val="32"/>
      <w:color w:val="171717"/>
    </w:rPr>
  </w:style>
</w:styles>"#;
