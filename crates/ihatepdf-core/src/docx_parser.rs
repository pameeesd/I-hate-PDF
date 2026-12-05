use crate::{CoreError, DocumentBlock, TextRun};
use quick_xml::events::Event;
use quick_xml::Reader;
use std::io::{Cursor, Read};
use zip::ZipArchive;

/// Parse an OOXML `.docx` archive into a flat list of `DocumentBlock`s.
pub fn parse_docx(docx_bytes: &[u8]) -> Result<Vec<DocumentBlock>, CoreError> {
    if docx_bytes.is_empty() {
        return Err(CoreError::InvalidInput("El archivo DOCX está vacío.".into()));
    }

    let reader = Cursor::new(docx_bytes);
    let mut archive = ZipArchive::new(reader)
        .map_err(|e| CoreError::ZipError(format!("No se pudo abrir el archivo DOCX: {e}")))?;

    let mut document_xml = String::new();
    {
        let mut entry = archive
            .by_name("word/document.xml")
            .map_err(|_| CoreError::InvalidInput("El archivo no contiene word/document.xml válido.".into()))?;
        entry
            .read_to_string(&mut document_xml)
            .map_err(|e| CoreError::ZipError(format!("Error leyendo word/document.xml: {e}")))?;
    }

    parse_document_xml(&document_xml)
}

#[derive(Default)]
struct ParagraphState {
    heading_level: Option<u8>,
    is_list_item: bool,
    runs: Vec<TextRun>,
    has_page_break: bool,
}

#[derive(Default)]
struct RunStyle {
    bold: bool,
    italic: bool,
    underline: bool,
}

fn parse_document_xml(xml: &str) -> Result<Vec<DocumentBlock>, CoreError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut blocks: Vec<DocumentBlock> = Vec::new();
    let mut current_para: Option<ParagraphState> = None;
    let mut current_run_style = RunStyle::default();
    let mut current_run_text = String::new();
    let mut in_run = false;
    let mut in_text = false;
    let mut in_p_pr = false;
    let mut in_r_pr = false;

    // Simple table capture state
    let mut in_table = false;
    let mut current_table: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut in_cell = false;
    let mut current_cell_text = String::new();

    let mut list_counter: usize = 0;

    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => {
                let qname = e.name();
                let name = local_name(qname.as_ref());
                match name {
                    b"tbl" => {
                        in_table = true;
                        current_table.clear();
                    }
                    b"tr" if in_table => {
                        current_row.clear();
                    }
                    b"tc" if in_table => {
                        in_cell = true;
                        current_cell_text.clear();
                    }
                    b"p" => {
                        if in_cell {
                            if !current_cell_text.is_empty() {
                                current_cell_text.push(' ');
                            }
                        } else {
                            current_para = Some(ParagraphState::default());
                        }
                    }
                    b"pPr" if current_para.is_some() => {
                        in_p_pr = true;
                    }
                    b"numPr" if in_p_pr => {
                        if let Some(p) = current_para.as_mut() {
                            p.is_list_item = true;
                        }
                    }
                    b"r" => {
                        in_run = true;
                        current_run_style = RunStyle::default();
                        current_run_text.clear();
                    }
                    b"rPr" if in_run => {
                        in_r_pr = true;
                    }
                    b"t" | b"delText" if in_run => {
                        in_text = true;
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                let qname = e.name();
                let name = local_name(qname.as_ref());
                match name {
                    b"pStyle" if in_p_pr => {
                        if let Some(val) = attr_val(e, b"val") {
                            if let Some(p) = current_para.as_mut() {
                                p.heading_level = parse_heading_level(&val);
                            }
                        }
                    }
                    b"b" if in_r_pr => {
                        current_run_style.bold = attr_val(e, b"val").as_deref() != Some("0")
                            && attr_val(e, b"val").as_deref() != Some("false");
                    }
                    b"i" if in_r_pr => {
                        current_run_style.italic = attr_val(e, b"val").as_deref() != Some("0")
                            && attr_val(e, b"val").as_deref() != Some("false");
                    }
                    b"u" if in_r_pr => {
                        current_run_style.underline = attr_val(e, b"val").as_deref() != Some("none");
                    }
                    b"br" if in_run => {
                        let br_type = attr_val(e, b"type");
                        if br_type.as_deref() == Some("page") {
                            if let Some(p) = current_para.as_mut() {
                                p.has_page_break = true;
                            }
                        } else {
                            current_run_text.push('\n');
                        }
                    }
                    b"tab" if in_run => {
                        current_run_text.push_str("    ");
                    }
                    _ => {}
                }
            }
            Ok(Event::Text(ref e)) if in_text => {
                let decoded = e
                    .unescape()
                    .map_err(|err| CoreError::XmlError(err.to_string()))?;
                if in_cell {
                    current_cell_text.push_str(&decoded);
                } else {
                    current_run_text.push_str(&decoded);
                }
            }
            Ok(Event::End(ref e)) => {
                let qname = e.name();
                let name = local_name(qname.as_ref());
                match name {
                    b"t" | b"delText" => {
                        in_text = false;
                    }
                    b"rPr" => {
                        in_r_pr = false;
                    }
                    b"r" => {
                        if !in_cell && !current_run_text.is_empty() {
                            if let Some(p) = current_para.as_mut() {
                                p.runs.push(TextRun {
                                    text: std::mem::take(&mut current_run_text),
                                    bold: current_run_style.bold,
                                    italic: current_run_style.italic,
                                    underline: current_run_style.underline,
                                });
                            }
                        }
                        in_run = false;
                    }
                    b"pPr" => {
                        in_p_pr = false;
                    }
                    b"p" if !in_cell => {
                        if let Some(p) = current_para.take() {
                            if let Some(level) = p.heading_level {
                                list_counter = 0;
                                if !p.runs.is_empty() {
                                    blocks.push(DocumentBlock::Heading {
                                        level,
                                        runs: p.runs,
                                    });
                                }
                            } else if p.is_list_item {
                                list_counter += 1;
                                blocks.push(DocumentBlock::Paragraph {
                                    runs: p.runs,
                                    is_list_item: true,
                                    list_index: Some(list_counter),
                                });
                            } else {
                                list_counter = 0;
                                blocks.push(DocumentBlock::Paragraph {
                                    runs: p.runs,
                                    is_list_item: false,
                                    list_index: None,
                                });
                            }

                            if p.has_page_break {
                                blocks.push(DocumentBlock::PageBreak);
                            }
                        }
                    }
                    b"tc" if in_table => {
                        in_cell = false;
                        current_row.push(current_cell_text.trim().to_string());
                    }
                    b"tr" if in_table => {
                        if !current_row.is_empty() {
                            current_table.push(std::mem::take(&mut current_row));
                        }
                    }
                    b"tbl" => {
                        in_table = false;
                        if !current_table.is_empty() {
                            blocks.push(DocumentBlock::Table {
                                rows: std::mem::take(&mut current_table),
                            });
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(CoreError::XmlError(format!(
                    "Error leyendo XML en posición {}: {e}",
                    reader.error_position()
                )))
            }
            _ => {}
        }
    }

    Ok(blocks)
}

fn local_name(full: &[u8]) -> &[u8] {
    match full.iter().position(|&b| b == b':') {
        Some(idx) => &full[idx + 1..],
        None => full,
    }
}

fn attr_val(e: &quick_xml::events::BytesStart<'_>, target: &[u8]) -> Option<String> {
    for attr in e.attributes().flatten() {
        if local_name(attr.key.as_ref()) == target {
            if let Ok(val) = attr.unescape_value() {
                return Some(val.into_owned());
            }
        }
    }
    None
}

fn parse_heading_level(style: &str) -> Option<u8> {
    let lower = style.to_ascii_lowercase();
    if lower == "title" || lower == "titulo" || lower == "título" {
        return Some(1);
    }
    if lower == "subtitle" || lower == "subtitulo" || lower == "subtítulo" {
        return Some(2);
    }
    if lower.starts_with("heading") || lower.starts_with("titulo") || lower.starts_with("título") {
        let digits: String = lower.chars().filter(|c| c.is_ascii_digit()).collect();
        if let Ok(n) = digits.parse::<u8>() {
            return Some(n.clamp(1, 3));
        }
    }
    None
}
