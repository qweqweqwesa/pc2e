//! Tag editing and inspection of library copies; never edits external import sources.
use base64::Engine;
use lofty::{
    config::WriteOptions,
    file::{AudioFile, TaggedFileExt},
    tag::{ItemKey, ItemValue, Tag},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::Path};
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TagPatch {
    pub fields: BTreeMap<String, Option<String>>,
    pub artwork: Option<String>,
}
fn key(s: &str) -> Option<ItemKey> {
    Some(match s {
        "TITLE" => ItemKey::TrackTitle,
        "ARTIST" => ItemKey::TrackArtist,
        "ALBUM" => ItemKey::AlbumTitle,
        "ALBUMARTIST" => ItemKey::AlbumArtist,
        "GENRE" => ItemKey::Genre,
        "DATE" => ItemKey::RecordingDate,
        "TRACKNUMBER" => ItemKey::TrackNumber,
        "DISCNUMBER" => ItemKey::DiscNumber,
        "COMMENT" => ItemKey::Comment,
        "COMPOSER" => ItemKey::Composer,
        "LYRICS" => ItemKey::Lyrics,
        _ => return None,
    })
}
pub fn inspect(path: &Path) -> Result<Value, String> {
    let f = lofty::read_from_path(path).map_err(|e| e.to_string())?;
    let p = f.properties();
    let mut fields = serde_json::Map::new();
    let mut extended = vec![];
    for t in f.tags() {
        for i in t.items() {
            if let ItemValue::Text(text) = i.value() {
                extended.push(json!({"format":format!("{:?}",t.tag_type()),"key":format!("{:?}",i.key()),"value":text}));
            }
        }
    }
    if let Some(t) = f.primary_tag().or_else(|| f.first_tag()) {
        for s in [
            "TITLE",
            "ARTIST",
            "ALBUM",
            "ALBUMARTIST",
            "GENRE",
            "DATE",
            "TRACKNUMBER",
            "DISCNUMBER",
            "COMMENT",
            "COMPOSER",
            "LYRICS",
        ] {
            if let Some(v) = t.get_string(key(s).unwrap()) {
                fields.insert(s.into(), json!(v));
            }
        }
    }
    Ok(
        json!({"fields":fields,"extended":extended,"format":format!("{:?}",f.file_type()),"duration":p.duration().as_secs_f64(),"sampleRate":p.sample_rate(),"bitDepth":p.bit_depth(),"channels":p.channels(),"audioBitrate":p.audio_bitrate(),"overallBitrate":p.overall_bitrate()}),
    )
}
pub fn write_tags(path: &Path, patch: &TagPatch) -> Result<Value, String> {
    if patch.fields.len() > 12 {
        return Err("태그 필드가 너무 많습니다.".into());
    }
    for (k, v) in &patch.fields {
        if key(k).is_none()
            || v.as_ref()
                .is_some_and(|s| s.len() > if k == "LYRICS" { 100000 } else { 4000 })
        {
            return Err(format!("지원하지 않거나 너무 긴 태그: {k}"));
        }
    }
    let mut f = lofty::read_from_path(path).map_err(|e| e.to_string())?;
    let ty = f.primary_tag_type();
    if f.primary_tag().is_none() {
        f.insert_tag(Tag::new(ty));
    }
    let tag = f
        .primary_tag_mut()
        .ok_or("태그를 만들 수 없는 형식입니다.")?;
    for (k, v) in &patch.fields {
        let k = key(k).unwrap();
        tag.remove_key(k.clone());
        if let Some(s) = v {
            if !s.is_empty() {
                tag.insert_text(k, s.clone());
            }
        }
    }
    if let Some(art) = &patch.artwork {
        tag.remove_picture_type(lofty::picture::PictureType::CoverFront);
        if !art.is_empty() {
            let (prefix, data) = art.split_once(',').ok_or("표지 데이터 오류")?;
            if ![
                "data:image/jpeg;base64",
                "data:image/png;base64",
                "data:image/webp;base64",
            ]
            .contains(&prefix)
                || data.len() > 2800000
            {
                return Err("표지 형식/크기 오류".into());
            }
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data)
                .map_err(|e| e.to_string())?;
            let mut reader = std::io::Cursor::new(bytes);
            let mut picture =
                lofty::picture::Picture::from_reader(&mut reader).map_err(|e| e.to_string())?;
            picture.set_pic_type(lofty::picture::PictureType::CoverFront);
            tag.push_picture(picture);
        }
    }
    f.save_to_path(path, WriteOptions::default())
        .map_err(|e| e.to_string())?;
    inspect(path)
}

pub fn fingerprint(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let n = f.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

/// Make a durable verified local copy, without changing the source or replacing any file.
pub fn store_copy(
    source: &Path,
    directory: &Path,
    extension: &str,
) -> Result<(std::path::PathBuf, String, u64), String> {
    if !["mp3", "m4a", "wav", "ogg", "flac", "aac"].contains(&extension) {
        return Err("음악 형식 오류".into());
    }
    std::fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let expected = fingerprint(source)?;
    let size = std::fs::metadata(source).map_err(|e| e.to_string())?.len();
    let mut temp = tempfile::Builder::new()
        .prefix(".archive-offline-")
        .suffix(".part")
        .tempfile_in(directory)
        .map_err(|e| e.to_string())?;
    std::fs::copy(source, temp.path()).map_err(|e| e.to_string())?;
    temp.as_file_mut().sync_all().map_err(|e| e.to_string())?;
    if fingerprint(temp.path())? != expected || fingerprint(source)? != expected {
        return Err("복사 도중 원본이 변경되었습니다.".into());
    }
    let name = format!("{}.{}", sha2_name(), extension);
    let target = directory.join(name);
    temp.persist_noclobber(&target)
        .map_err(|e| e.error.to_string())?;
    Ok((target, expected, size))
}
fn sha2_name() -> String {
    use sha2::{Digest, Sha256};
    format!(
        "{:x}",
        Sha256::digest(
            format!(
                "{:?}-{:?}",
                std::time::SystemTime::now(),
                std::thread::current().id()
            )
            .as_bytes()
        )
    )
}

pub mod convert;

pub mod maintenance;
