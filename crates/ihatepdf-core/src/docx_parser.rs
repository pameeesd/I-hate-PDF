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

/// Estado del párrafo exterior mientras se lee un cuadro de texto anidado en él.
struct SavedContext {
    para: Option<ParagraphState>,
    run_style: RunStyle,
    run_text: String,
    in_run: bool,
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

    // Por cada `mc:AlternateContent` abierto: si su versión preferida trajo texto.
    let mut alternates: Vec<bool> = Vec::new();
    let mut text_boxes: Vec<SavedContext> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => {
                let qname = e.name();
                let name = local_name(qname.as_ref());
                match name {
                    // Control de cambios: lo borrado y el origen de lo movido no forman
                    // parte del documento. Se salta el elemento completo. Las marcas
                    // vacías (<w:del/>) llegan como Event::Empty y no pasan por aquí.
                    b"del" | b"moveFrom" => {
                        reader
                            .read_to_end(e.name())
                            .map_err(|err| CoreError::XmlError(err.to_string()))?;
                    }
                    // Word guarda los cuadros de texto dos veces: la versión preferida
                    // y una de respaldo para programas antiguos.
                    b"AlternateContent" => alternates.push(false),
                    b"Fallback" if alternates.last() == Some(&true) => {
                        reader
                            .read_to_end(e.name())
                            .map_err(|err| CoreError::XmlError(err.to_string()))?;
                    }
                    b"txbxContent" if !in_cell => {
                        text_boxes.push(SavedContext {
                            para: current_para.take(),
                            run_style: std::mem::take(&mut current_run_style),
                            run_text: std::mem::take(&mut current_run_text),
                            in_run,
                        });
                        in_run = false;
                    }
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
                    b"t" if in_run => {
                        in_text = true;
                        alternates.iter_mut().for_each(|has_text| *has_text = true);
                    }
                    // Texto de respaldo que cuelga directamente de un run.
                    b"t" => in_text = true,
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
                    b"t" => {
                        in_text = false;
                    }
                    b"AlternateContent" => {
                        alternates.pop();
                    }
                    b"txbxContent" if !in_cell => {
                        if let Some(saved) = text_boxes.pop() {
                            current_para = saved.para;
                            current_run_style = saved.run_style;
                            current_run_text = saved.run_text;
                            in_run = saved.in_run;
                        }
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn docx_with_body(body: &str) -> Vec<u8> {
        let xml = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>"#
        );
        let mut buffer = Cursor::new(Vec::new());
        let mut zip = ZipWriter::new(&mut buffer);
        zip.start_file("word/document.xml", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(xml.as_bytes()).unwrap();
        zip.finish().unwrap();
        buffer.into_inner()
    }

    #[test]
    fn tracked_deletions_and_move_sources_are_ignored() {
        let docx = docx_with_body(concat!(
            r#"<w:p><w:r><w:t xml:space="preserve">Visible </w:t></w:r>"#,
            r#"<w:del w:id="1"><w:r><w:delText>BORRADO</w:delText></w:r></w:del>"#,
            r#"<w:r><w:t>final</w:t></w:r></w:p>"#,
            r#"<w:p><w:moveFrom w:id="2"><w:r><w:t>ORIGEN</w:t></w:r></w:moveFrom></w:p>"#,
            r#"<w:p><w:moveTo w:id="3"><w:r><w:t>Destino</w:t></w:r></w:moveTo></w:p>"#,
            r#"<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Celda</w:t></w:r>"#,
            r#"<w:del w:id="4"><w:r><w:delText>OCULTO</w:delText></w:r></w:del></w:p></w:tc></w:tr></w:tbl>"#,
            r#"<w:p><w:pPr><w:rPr><w:del w:id="5"/></w:rPr></w:pPr><w:r><w:t>Conservado</w:t></w:r></w:p>"#,
            r#"<w:p><w:del w:id="6"><w:r><w:br w:type="page"/></w:r></w:del><w:r><w:t>Cierre</w:t></w:r></w:p>"#,
        ));

        let blocks = parse_docx(&docx).expect("parse docx");
        let dump = format!("{blocks:?}");

        for kept in ["Visible ", "final", "Destino", "Celda", "Conservado", "Cierre"] {
            assert!(dump.contains(kept), "falta {kept}: {dump}");
        }
        for gone in ["BORRADO", "ORIGEN", "OCULTO"] {
            assert!(!dump.contains(gone), "no debería aparecer {gone}: {dump}");
        }
        assert!(!blocks.contains(&DocumentBlock::PageBreak));
    }

    const TEXT_BOX: &str = concat!(
        r#"<w:p><w:r><w:t xml:space="preserve">Antes </w:t></w:r><w:r><mc:AlternateContent>"#,
        r#"<mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent>"#,
        r#"<w:p><w:r><w:t>EnLaCaja</w:t></w:r></w:p></w:txbxContent></wps:txbx></w:drawing></mc:Choice>"#,
        r#"<mc:Fallback><w:pict><v:textbox><w:txbxContent>"#,
        r#"<w:p><w:r><w:t>EnLaCaja</w:t></w:r></w:p></w:txbxContent></v:textbox></w:pict></mc:Fallback>"#,
        r#"</mc:AlternateContent></w:r><w:r><w:t>despues</w:t></w:r></w:p>"#,
    );

    fn paragraph_texts(blocks: &[DocumentBlock]) -> Vec<String> {
        blocks
            .iter()
            .filter_map(|b| match b {
                DocumentBlock::Paragraph { runs, .. } => {
                    Some(runs.iter().map(|r| r.text.as_str()).collect())
                }
                _ => None,
            })
            .collect()
    }

    #[test]
    fn text_box_content_appears_only_once() {
        let blocks = parse_docx(&docx_with_body(TEXT_BOX)).expect("parse docx");
        let all = paragraph_texts(&blocks).join("|");
        assert_eq!(all.matches("EnLaCaja").count(), 1, "{all}");
    }

    #[test]
    fn paragraph_around_a_text_box_is_kept_whole() {
        let blocks = parse_docx(&docx_with_body(TEXT_BOX)).expect("parse docx");
        let texts = paragraph_texts(&blocks);
        assert!(texts.contains(&"Antes despues".to_string()), "{texts:?}");
    }

    #[test]
    fn fallback_is_used_when_the_preferred_version_has_no_text() {
        let docx = docx_with_body(concat!(
            r#"<w:p><w:r><mc:AlternateContent><mc:Choice Requires="w16se"><w16se:symEx/></mc:Choice>"#,
            r#"<mc:Fallback><w:t>Respaldo</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p>"#,
        ));
        let texts = paragraph_texts(&parse_docx(&docx).expect("parse docx"));
        assert_eq!(texts, ["Respaldo"]);
    }
}
