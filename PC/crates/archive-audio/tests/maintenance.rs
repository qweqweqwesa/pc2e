use archive_audio::maintenance::{refresh,replaygain_result};
use serde_json::json;
#[test]
fn refresh_preserves_identity_unknown_fields_and_same_source_analysis_without_writing_audio() {
    let temp=tempfile::tempdir().unwrap();let path=temp.path().join("test.wav");
    let samples=vec![0u8;44100*2];let mut wav=Vec::new();
    wav.extend(b"RIFF");wav.extend((36+samples.len() as u32).to_le_bytes());wav.extend(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());wav.extend(1u16.to_le_bytes());wav.extend(1u16.to_le_bytes());
    wav.extend(44100u32.to_le_bytes());wav.extend(88200u32.to_le_bytes());wav.extend(2u16.to_le_bytes());wav.extend(16u16.to_le_bytes());
    wav.extend(b"data");wav.extend((samples.len() as u32).to_le_bytes());wav.extend(samples);
    std::fs::write(&path,&wav).unwrap();
    let old=json!({"id":"track-1","name":"User title","album":"Album","favorite":true,"mediaFile":{"rootId":"main","relativePath":"test.wav"},"future":{"x":1},"replayGain":{"trackGainDb":-5.0,"trackPeak":0.9},"replayGainAnalysis":{"fileHash":"same"}});
    let saved=refresh(&path,&old,"same").unwrap();
    for field in ["id","name","album","favorite","mediaFile","future","replayGain"] {assert_eq!(saved[field],old[field]);}
    assert!(saved["duration"].as_f64().unwrap()>0.0);assert_eq!(std::fs::read(&path).unwrap(),wav);
    let changed=refresh(&path,&old,"changed").unwrap();assert!(changed.get("replayGain").is_none());assert!(changed.get("replayGainAnalysis").is_none());
}
#[test]fn invalid_analysis_never_becomes_playback_gain() {
    assert!(replaygain_result("[replaygain] track_gain = inf\n[replaygain] track_peak = 1").is_err());
    assert!(replaygain_result("[replaygain] track_gain = 64.82 dB\n[replaygain] track_peak = 0.000000").is_err());
}
