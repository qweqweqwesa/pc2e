use std::{ffi::OsString, path::Path};
/// Explicit encoder settings; arguments are never interpreted by a shell.
pub fn arguments(
    source: &Path,
    dest: &Path,
    format: &str,
    bitrate: u32,
    rate: u32,
    channels: u8,
    depth: u8,
) -> Result<Vec<OsString>, String> {
    if !["mp3", "m4a", "ogg", "flac", "wav"].contains(&format)
        || ![64, 96, 128, 192, 256, 320].contains(&bitrate)
        || rate == 0
        || rate > 384000
        || channels > 2
        || ![16, 24, 32].contains(&depth)
        || format == "mp3" && rate > 48000
        || format == "flac" && depth == 32
    {
        return Err("오디오 변환 설정 오류".into());
    }
    let mut a: Vec<OsString> = [
        "-hide_banner",
        "-nostdin",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-i",
    ]
    .map(Into::into)
    .to_vec();
    a.push(source.as_os_str().to_owned());
    a.extend(
        [
            "-map",
            "0:a:0",
            "-vn",
            "-map_metadata",
            "0",
            "-ar",
            &rate.to_string(),
            "-metadata",
            "replaygain_track_gain=",
            "-metadata",
            "replaygain_album_gain=",
            "-metadata",
            "replaygain_track_peak=",
            "-metadata",
            "replaygain_album_peak=",
        ]
        .map(OsString::from),
    );
    if channels > 0 {
        a.extend(["-ac".into(), channels.to_string().into()]);
    }
    let codec = match format {
        "mp3" => "libmp3lame",
        "m4a" => "aac",
        "ogg" => "libvorbis",
        "flac" => "flac",
        "wav" => match depth {
            16 => "pcm_s16le",
            24 => "pcm_s24le",
            _ => "pcm_s32le",
        },
        _ => unreachable!(),
    };
    a.extend(["-c:a".into(), codec.into()]);
    if ["mp3", "m4a", "ogg"].contains(&format) {
        a.extend(["-b:a".into(), format!("{bitrate}k").into()]);
    }
    if format == "flac" {
        a.extend(
            [
                "-sample_fmt",
                if depth == 16 { "s16" } else { "s32" },
                "-compression_level",
                "8",
            ]
            .map(OsString::from),
        );
    }
    a.extend(["-progress", "pipe:1", "-y"].map(OsString::from));
    a.push(dest.as_os_str().to_owned());
    Ok(a)
}
