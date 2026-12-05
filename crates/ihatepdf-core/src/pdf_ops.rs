use crate::{CoreError, PageText, PdfMetadata, PdfTextResult};
use lopdf::{Dictionary, Document, Object, ObjectId};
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
            if let Ok(dictionary) = doc.get_dictionary(object_id) {
                let page = with_inherited_attributes(&doc, dictionary);
                documents_pages.insert(object_id, Object::Dictionary(page));
            }
        }
        documents_objects.extend(doc.objects);
    }

    let mut catalog_object: Option<(ObjectId, Object)> = None;

    for (object_id, object) in documents_objects.iter() {
        match object.type_name().unwrap_or("") {
            "Catalog" => {
                if catalog_object.is_none() {
                    catalog_object = Some((*object_id, object.clone()));
                }
            }
            // Los árboles de páginas originales se descartan: cada página ya lleva
            // sus atributos heredados y colgará de una raíz nueva.
            "Pages" | "Page" | "Outlines" | "Outline" => {}
            _ => {
                merged.objects.insert(*object_id, object.clone());
            }
        }
    }

    let (catalog_id, catalog_obj) = catalog_object
        .ok_or_else(|| CoreError::PdfError("No se encontró catálogo en los PDF.".into()))?;
    let pages_id: ObjectId = (max_id, 0);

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

    let mut pages_dict = Dictionary::new();
    pages_dict.set("Type", Object::Name(b"Pages".to_vec()));
    pages_dict.set("Count", page_kids.len() as i64);
    pages_dict.set("Kids", page_kids);
    merged.objects.insert(pages_id, Object::Dictionary(pages_dict));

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

/// Copia en la página los atributos que hereda de sus nodos `Pages` (PDF 32000-1,
/// tabla 30), para que no dependa del árbol original. Gana el ancestro más cercano.
fn with_inherited_attributes(doc: &Document, page: &Dictionary) -> Dictionary {
    const INHERITABLE: [&[u8]; 4] = [b"Resources", b"MediaBox", b"CropBox", b"Rotate"];

    let mut result = page.clone();
    let mut visited = BTreeSet::new();
    let mut parent = page.get(b"Parent").and_then(Object::as_reference);
    while let Ok(parent_id) = parent {
        // Un PDF dañado podría tener un ciclo de padres.
        if !visited.insert(parent_id) {
            break;
        }
        let Ok(node) = doc.get_dictionary(parent_id) else {
            break;
        };
        for key in INHERITABLE {
            if !result.has(key) {
                if let Ok(value) = node.get(key) {
                    result.set(key.to_vec(), value.clone());
                }
            }
        }
        parent = node.get(b"Parent").and_then(Object::as_reference);
    }
    result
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

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{dictionary, Dictionary, Stream};

    fn page_with_text(doc: &mut Document, parent: ObjectId, label: &str) -> Dictionary {
        let content = doc.add_object(Stream::new(
            Dictionary::new(),
            format!("% {label}").into_bytes(),
        ));
        dictionary! { "Type" => "Page", "Parent" => parent, "Contents" => content }
    }

    fn save_with_root(mut doc: Document, pages_id: ObjectId) -> Vec<u8> {
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    /// PDF cuyas páginas se crearon (y numeraron) en orden inverso al que se muestran,
    /// como ocurre en archivos editados o reordenados.
    fn pdf_with_reordered_pages(first: &str, second: &str) -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let second_page = page_with_text(&mut doc, pages_id, second);
        let second_id = doc.add_object(second_page);
        let first_page = page_with_text(&mut doc, pages_id, first);
        let first_id = doc.add_object(first_page);
        doc.objects.insert(
            pages_id,
            dictionary! {
                "Type" => "Pages",
                "Kids" => vec![first_id.into(), second_id.into()],
                "Count" => 2,
                "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            }
            .into(),
        );
        save_with_root(doc, pages_id)
    }

    /// PDF de una página que no define tamaño, rotación ni fuentes: los hereda de
    /// dos niveles de nodos `Pages`.
    fn pdf_with_inherited_attributes(label: &str, width: i64, rotate: i64) -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let root_id = doc.new_object_id();
        let branch_id = doc.new_object_id();
        let font = doc.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type1", "BaseFont" => label,
        });
        let page = page_with_text(&mut doc, branch_id, label);
        let page_id = doc.add_object(page);
        doc.objects.insert(
            branch_id,
            dictionary! {
                "Type" => "Pages", "Parent" => root_id,
                "Kids" => vec![page_id.into()], "Count" => 1,
                "Rotate" => rotate,
            }
            .into(),
        );
        doc.objects.insert(
            root_id,
            dictionary! {
                "Type" => "Pages", "Kids" => vec![branch_id.into()], "Count" => 1,
                "MediaBox" => vec![0.into(), 0.into(), width.into(), 800.into()],
                "CropBox" => vec![0.into(), 0.into(), (width - 10).into(), 790.into()],
                "Resources" => dictionary! { "Font" => dictionary! { "F1" => font } },
            }
            .into(),
        );
        save_with_root(doc, root_id)
    }

    fn page_labels(doc: &Document) -> Vec<String> {
        doc.get_pages()
            .values()
            .map(|id| {
                let content = doc.get_page_content(*id).unwrap();
                String::from_utf8_lossy(&content)
                    .trim()
                    .trim_start_matches("% ")
                    .to_string()
            })
            .collect()
    }

    fn resolve<'a>(doc: &'a Document, object: &'a Object) -> &'a Object {
        match object {
            Object::Reference(id) => doc.get_object(*id).unwrap(),
            other => other,
        }
    }

    /// Valor efectivo de un atributo de página, siguiendo la herencia por `Parent`.
    fn effective<'a>(doc: &'a Document, page: ObjectId, key: &[u8]) -> &'a Object {
        let mut dict = doc.get_dictionary(page).unwrap();
        loop {
            if let Ok(value) = dict.get(key) {
                return resolve(doc, value);
            }
            let parent = dict.get(b"Parent").unwrap().as_reference().unwrap();
            dict = doc.get_dictionary(parent).unwrap();
        }
    }

    fn box_width(doc: &Document, page: ObjectId, key: &[u8]) -> i64 {
        effective(doc, page, key).as_array().unwrap()[2].as_i64().unwrap()
    }

    fn font_name(doc: &Document, page: ObjectId) -> String {
        let resources = effective(doc, page, b"Resources").as_dict().unwrap();
        let fonts = resolve(doc, resources.get(b"Font").unwrap()).as_dict().unwrap();
        let font = resolve(doc, fonts.get(b"F1").unwrap()).as_dict().unwrap();
        String::from_utf8_lossy(font.get(b"BaseFont").unwrap().as_name().unwrap()).to_string()
    }

    #[test]
    fn merge_keeps_the_page_order_of_each_document() {
        let a = pdf_with_reordered_pages("A1", "A2");
        let b = pdf_with_reordered_pages("B1", "B2");

        let merged = Document::load_mem(&merge_pdfs(&[&a, &b]).unwrap()).unwrap();

        assert_eq!(page_labels(&merged), ["A1", "A2", "B1", "B2"]);
    }

    #[test]
    fn merge_keeps_the_inherited_attributes_of_each_document() {
        let a = pdf_with_inherited_attributes("FontA", 500, 0);
        let b = pdf_with_inherited_attributes("FontB", 900, 90);

        let merged = Document::load_mem(&merge_pdfs(&[&a, &b]).unwrap()).unwrap();
        let pages: Vec<ObjectId> = merged.get_pages().values().copied().collect();
        assert_eq!(pages.len(), 2);

        for (page, (font, width, rotate)) in pages
            .into_iter()
            .zip([("FontA", 500, 0), ("FontB", 900, 90)])
        {
            assert_eq!(box_width(&merged, page, b"MediaBox"), width);
            assert_eq!(box_width(&merged, page, b"CropBox"), width - 10);
            assert_eq!(effective(&merged, page, b"Rotate").as_i64().unwrap(), rotate);
            assert_eq!(font_name(&merged, page), font);
        }
    }
}
