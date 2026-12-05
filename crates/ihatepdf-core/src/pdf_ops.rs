use crate::{CoreError, PageText, PdfMetadata, PdfTextResult};
use lopdf::{Document, Object, ObjectId};
use std::collections::{BTreeMap, BTreeSet};

pub fn inspect_pdf(pdf_bytes: &[u8]) -> Result<PdfMetadata, CoreError> {
    let doc = load_pdf(pdf_bytes)?;
    let pages = doc.get_pages();

    let (title, author, creator) = read_info_dict(&doc);

    Ok(PdfMetadata {
        page_count: pages.len(),
        pdf_version: doc.version.clone(),
        title,
        author,
        creator,
        is_encrypted: doc.is_encrypted(),
        byte_size: pdf_bytes.len(),
    })
}

pub fn extract_pdf_text(pdf_bytes: &[u8]) -> Result<PdfTextResult, CoreError> {
    let doc = load_pdf(pdf_bytes)?;
    if doc.is_encrypted() {
        return Err(CoreError::EncryptedPdf);
    }

    let pages_map = doc.get_pages();
    let page_count = pages_map.len();
    let mut pages = Vec::with_capacity(page_count);
    let mut full_parts = Vec::with_capacity(page_count);

    for (&page_num, _) in &pages_map {
        let raw_text = doc.extract_text(&[page_num]).unwrap_or_default();
        let paragraphs: Vec<String> = raw_text
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();

        if !paragraphs.is_empty() {
            full_parts.push(paragraphs.join("\n"));
        }

        pages.push(PageText {
            page_number: page_num as usize,
            paragraphs,
        });
    }

    Ok(PdfTextResult {
        page_count,
        pages,
        full_text: full_parts.join("\n\n"),
    })
}

pub fn merge_pdfs(pdfs: &[&[u8]]) -> Result<Vec<u8>, CoreError> {
    if pdfs.len() < 2 {
        return Err(CoreError::InvalidInput(
            "Se requieren al menos 2 archivos PDF para unir.".into(),
        ));
    }

    let mut max_id = 1u32;
    let mut documents_pages: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut documents_objects: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut merged = Document::with_version("1.5");

    for bytes in pdfs {
        let mut doc = load_pdf(bytes)?;
        if doc.is_encrypted() {
            return Err(CoreError::EncryptedPdf);
        }
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;

        for (_, object_id) in doc.get_pages() {
            if let Ok(obj) = doc.get_object(object_id) {
                documents_pages.insert(object_id, obj.clone());
            }
        }
        documents_objects.extend(doc.objects);
    }

    let mut catalog_object: Option<(ObjectId, Object)> = None;
    let mut pages_object: Option<(ObjectId, Object)> = None;

    for (object_id, object) in documents_objects.iter() {
        match object.type_name().unwrap_or("") {
            "Catalog" => {
                if catalog_object.is_none() {
                    catalog_object = Some((*object_id, object.clone()));
                }
            }
            "Pages" => {
                if let Ok(dictionary) = object.as_dict() {
                    let mut dictionary = dictionary.clone();
                    if let Some((_, ref existing)) = pages_object {
                        if let Ok(old_dict) = existing.as_dict() {
                            for (k, v) in old_dict.iter() {
                                dictionary.set(k.clone(), v.clone());
                            }
                        }
                    }
                    pages_object = Some((
                        pages_object.as_ref().map(|(id, _)| *id).unwrap_or(*object_id),
                        Object::Dictionary(dictionary),
                    ));
                }
            }
            "Page" | "Outlines" | "Outline" => {}
            _ => {
                merged.objects.insert(*object_id, object.clone());
            }
        }
    }

    let (pages_id, pages_obj) = pages_object
        .ok_or_else(|| CoreError::PdfError("No se encontró raíz de páginas en los PDF.".into()))?;
    let (catalog_id, catalog_obj) = catalog_object
        .ok_or_else(|| CoreError::PdfError("No se encontró catálogo en los PDF.".into()))?;

    let mut page_kids: Vec<Object> = Vec::with_capacity(documents_pages.len());
    for (object_id, object) in documents_pages {
        if let Ok(mut dictionary) = object.as_dict().cloned() {
            dictionary.set("Parent", pages_id);
            merged
                .objects
                .insert(object_id, Object::Dictionary(dictionary));
            page_kids.push(object_id.into());
        }
    }

    if let Ok(mut pages_dict) = pages_obj.as_dict().cloned() {
        pages_dict.set("Count", page_kids.len() as i64);
        pages_dict.set("Kids", page_kids);
        merged.objects.insert(pages_id, Object::Dictionary(pages_dict));
    }

    if let Ok(mut catalog_dict) = catalog_obj.as_dict().cloned() {
        catalog_dict.set("Pages", pages_id);
        catalog_dict.remove(b"Outlines");
        merged
            .objects
            .insert(catalog_id, Object::Dictionary(catalog_dict));
    }

    merged.trailer.set("Root", catalog_id);
    merged.max_id = merged.objects.keys().map(|(id, _)| *id).max().unwrap_or(1);
    merged.renumber_objects();
    merged.compress();

    let mut out = Vec::new();
    merged
        .save_to(&mut out)
        .map_err(|e| CoreError::PdfError(format!("Error guardando PDF unido: {e}")))?;
    Ok(out)
}

pub fn split_pdf(pdf_bytes: &[u8], page_spec: &str) -> Result<Vec<u8>, CoreError> {
    let mut doc = load_pdf(pdf_bytes)?;
    if doc.is_encrypted() {
        return Err(CoreError::EncryptedPdf);
    }

    let pages_map = doc.get_pages();
    let total_pages = pages_map.len();
    let keep_pages = parse_page_spec(page_spec, total_pages)?;

    let to_delete: Vec<u32> = (1..=total_pages as u32)
        .filter(|p| !keep_pages.contains(p))
        .collect();

    if !to_delete.is_empty() {
        doc.delete_pages(&to_delete);
    }
    doc.prune_objects();

    let mut out = Vec::new();
    doc.save_to(&mut out)
        .map_err(|e| CoreError::PdfError(format!("Error guardando PDF dividido: {e}")))?;
    Ok(out)
}

/// Parse a 1-based page specification like `"1-3, 5, 7-8"` into a sorted set of page numbers.
pub fn parse_page_spec(spec: &str, max_pages: usize) -> Result<BTreeSet<u32>, CoreError> {
    if max_pages == 0 {
        return Err(CoreError::InvalidPageRange("El PDF no tiene páginas.".into()));
    }
    let trimmed = spec.trim();
    if trimmed.is_empty() {
        return Err(CoreError::InvalidPageRange(
            "Especifica al menos una página (ej. 1-3, 5).".into(),
        ));
    }

    let mut pages = BTreeSet::new();
    for part in trimmed.split(',') {
        let token = part.trim();
        if token.is_empty() {
            continue;
        }
        if let Some((start_s, end_s)) = token.split_once('-') {
            let start: u32 = start_s
                .trim()
                .parse()
                .map_err(|_| CoreError::InvalidPageRange(token.into()))?;
            let end: u32 = end_s
                .trim()
                .parse()
                .map_err(|_| CoreError::InvalidPageRange(token.into()))?;
            if start == 0 || end < start || end as usize > max_pages {
                return Err(CoreError::InvalidPageRange(format!(
                    "{token} está fuera del rango 1..={max_pages}"
                )));
            }
            for p in start..=end {
                pages.insert(p);
            }
        } else {
            let p: u32 = token
                .parse()
                .map_err(|_| CoreError::InvalidPageRange(token.into()))?;
            if p == 0 || p as usize > max_pages {
                return Err(CoreError::InvalidPageRange(format!(
                    "{p} está fuera del rango 1..={max_pages}"
                )));
            }
            pages.insert(p);
        }
    }

    if pages.is_empty() {
        return Err(CoreError::InvalidPageRange(
            "No se seleccionó ninguna página válida.".into(),
        ));
    }

    Ok(pages)
}

fn load_pdf(pdf_bytes: &[u8]) -> Result<Document, CoreError> {
    if pdf_bytes.is_empty() {
        return Err(CoreError::InvalidInput("El archivo PDF está vacío.".into()));
    }
    Document::load_mem(pdf_bytes)
        .map_err(|e| CoreError::PdfError(format!("No se pudo leer el PDF: {e}")))
}

fn read_info_dict(doc: &Document) -> (Option<String>, Option<String>, Option<String>) {
    let Ok(info_ref) = doc.trailer.get(b"Info") else {
        return (None, None, None);
    };
    let Ok(info_id) = info_ref.as_reference() else {
        return (None, None, None);
    };
    let Ok(dict) = doc.get_dictionary(info_id) else {
        return (None, None, None);
    };

    let get_str = |key: &[u8]| -> Option<String> {
        dict.get(key)
            .ok()
            .and_then(|o| o.as_str().ok())
            .map(|b| String::from_utf8_lossy(b).trim().to_string())
            .filter(|s| !s.is_empty())
    };

    (
        get_str(b"Title"),
        get_str(b"Author"),
        get_str(b"Creator"),
    )
}
