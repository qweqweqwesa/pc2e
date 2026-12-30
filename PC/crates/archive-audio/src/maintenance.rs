//! Read-only metadata refresh and FFmpeg ReplayGain result validation.
use base64::Engine;
use lofty::{file::{AudioFile, TaggedFileExt}, tag::ItemKey};
use serde_json::{json, Value};
use std::path::Path;

pub const ARTWORK_MAX_BYTES:usize=20*1024*1024;
pub fn artwork_mime(bytes:&[u8])->Option<&'static str> {
    if bytes.starts_with(&[0xff,0xd8,0xff]) {return Some("image/jpeg")}
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {return Some("image/png")}
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {return Some("image/gif")}
    if bytes.starts_with(b"BM") {return Some("image/bmp")}
    if bytes.starts_with(b"RIFF") && bytes.get(8..12)==Some(b"WEBP".as_slice()) {return Some("image/webp")}
    if bytes.get(4..8)==Some(b"ftyp".as_slice()) && bytes.get(8..bytes.len().min(64)).is_some_and(|brands|brands.chunks_exact(4).any(|brand|brand==b"avif" || brand==b"avis")) {return Some("image/avif")}
    None
}

pub fn replaygain_result(log: &str) -> Result<Value, String> {
    fn number(log: &str, key: &str) -> Option<f64> {
        log.lines().filter(|line| line.contains("replaygain") || line.contains("ReplayGain"))
            .filter_map(|line| line.split_once(key)?.1.split_whitespace().next()?.parse::<f64>().ok())
            .last().filter(|value| value.is_finite())
    }
    let gain=number(log,"track_gain =").ok_or("ReplayGain 계산 결과를 읽지 못했습니다.")?;
    let peak=number(log,"track_peak =").ok_or("ReplayGain 피크를 읽지 못했습니다.")?;
    if !(-60.0..=60.0).contains(&gain) || peak<=0.0 || peak>100.0 {
        return Err("무음이거나 지원 범위를 벗어난 음원입니다. 기존 보정값을 유지합니다.".into());
    }
    Ok(json!({"trackGainDb":gain,"trackPeak":peak}))
}

pub fn refresh(path:&Path, old:&Value, hash:&str)->Result<Value,String> {
    let audio=lofty::read_from_path(path).map_err(|e|e.to_string())?;
    let tag=audio.primary_tag().or_else(||audio.first_tag());
    let get=|key:ItemKey|tag.and_then(|t|t.get_string(key)).map(str::trim).filter(|v|!v.is_empty());
    let mut next=old.clone();
    let map=next.as_object_mut().ok_or("곡 정보 오류")?;
    for (key,field,max) in [
        (ItemKey::TrackTitle,"name",1000),(ItemKey::AlbumTitle,"album",1000),
        (ItemKey::TrackArtist,"artist",1000),(ItemKey::AlbumArtist,"albumArtist",1000),
        (ItemKey::Genre,"genre",200),(ItemKey::Lyrics,"lyrics",200000),
        (ItemKey::Comment,"comment",4000),(ItemKey::Composer,"composer",1000),
    ] {
        if let Some(value)=get(key) {map.insert(field.into(),json!(value.chars().take(max).collect::<String>()));}
        else if field!="name" && field!="album" {map.remove(field);}
    }
    for (key,field) in [(ItemKey::TrackNumber,"trackNumber"),(ItemKey::DiscNumber,"disc"),(ItemKey::RecordingDate,"year")] {
        let value=get(key).and_then(|s|if field=="year" {s.get(..4)} else {s.split('/').next()})
            .and_then(|s|s.parse::<u32>().ok()).filter(|n|*n>=1 && *n<=9999);
        if let Some(value)=value {map.insert(field.into(),json!(value));} else {map.remove(field);}
    }
    let duration=audio.properties().duration().as_secs_f64();
    if duration.is_finite() && duration>0.0 {map.insert("duration".into(),json!(duration));}
    if let Some(value)=get(ItemKey::FlagCompilation) {map.insert("compilation".into(),json!(value=="1" || value.eq_ignore_ascii_case("true")));}
    else {map.remove("compilation");}
    let has_pictures=audio.tags().iter().any(|t|!t.pictures().is_empty());
    let picture=audio.tags().iter().flat_map(|t|t.pictures()).filter(|p|p.data().len()<=ARTWORK_MAX_BYTES && artwork_mime(p.data()).is_some())
        .min_by_key(|p|if p.pic_type()==lofty::picture::PictureType::CoverFront {0}else{1});
    if has_pictures && picture.is_none() {return Err("표지를 해독할 수 없거나 20MB를 넘습니다. 기존 정보를 보존합니다.".into());}
    map.remove("artwork");map.remove("artworkFile");map.remove("cachedArtwork");
    if let Some(picture)=picture {
        let mime=artwork_mime(picture.data()).ok_or("표지 형식 오류")?;
        let encoded=base64::engine::general_purpose::STANDARD.encode(picture.data());
        map.insert("artwork".into(),json!(format!("data:{mime};base64,{encoded}")));
    }
    let mut rg=serde_json::Map::new();
    for (key,field,peak) in [(ItemKey::ReplayGainTrackGain,"trackGainDb",false),(ItemKey::ReplayGainAlbumGain,"albumGainDb",false),(ItemKey::ReplayGainTrackPeak,"trackPeak",true),(ItemKey::ReplayGainAlbumPeak,"albumPeak",true)] {
        if let Some(value)=get(key).and_then(|s|s.split_whitespace().next()).and_then(|s|s.parse::<f64>().ok())
            .filter(|n|n.is_finite() && if peak {*n>0.0 && *n<=100.0} else {(-60.0..=60.0).contains(n)}) {
            rg.insert(field.into(),json!(value));
        }
    }
    // A calculated value remains valid only for the same complete source bytes.
    if old["replayGainAnalysis"]["fileHash"].as_str()==Some(hash) {
        for field in ["trackGainDb","trackPeak"] {if !rg.contains_key(field) {if let Some(value)=old["replayGain"].get(field) {rg.insert(field.into(),value.clone());}}}
    } else {map.remove("replayGainAnalysis");}
    if rg.is_empty() {map.remove("replayGain");} else {map.insert("replayGain".into(),Value::Object(rg));}
    Ok(next)
}

#[cfg(test)] mod tests {
    use super::*;
    #[test] fn artwork_sniffs_bytes_without_trusting_tag_mime() {
        for (bytes,mime) in [(b"\xff\xd8\xff".as_slice(),"image/jpeg"),(b"\x89PNG\r\n\x1a\n".as_slice(),"image/png"),(b"GIF89a".as_slice(),"image/gif"),(b"BM".as_slice(),"image/bmp"),(b"RIFF0000WEBP".as_slice(),"image/webp"),(b"0000ftypavif".as_slice(),"image/avif")] {assert_eq!(artwork_mime(bytes),Some(mime));}
        assert_eq!(artwork_mime(b"<svg></svg>"),None);
        assert_eq!(artwork_mime(b""),None);
    }
    #[test] fn accepts_only_finite_complete_scanner_results() {
        let log="[Parsed_replaygain_0 @ 0x123] track_gain = -7.25 dB\n[Parsed_replaygain_0 @ 0x123] track_peak = 1.02\n";
        assert_eq!(replaygain_result(log).unwrap(),json!({"trackGainDb":-7.25,"trackPeak":1.02}));
        for log in ["track_gain = -7 dB\ntrack_peak = 1", "[replaygain] track_gain = NaN\n[replaygain] track_peak = 1", "[replaygain] track_gain = 0\n[replaygain] track_peak = 0", "[replaygain] track_gain = 61\n[replaygain] track_peak = 1"] {assert!(replaygain_result(log).is_err());}
    }
}
