//! Player policies shared by the native host and its tests. No UI or decoder dependencies.
use serde::{Deserialize, Serialize};
use std::{cmp::Ordering, path::Path};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Preferences {
    pub resume: bool,
    pub auto_next: bool,
    pub folder_queue: bool,
    pub sub_scale: f64,
    pub sub_pos: f64,
    pub sub_codepage: String,
    pub force_style: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            resume: true,
            auto_next: true,
            folder_queue: true,
            sub_scale: 1.,
            sub_pos: 100.,
            sub_codepage: "auto".into(),
            force_style: false,
        }
    }
}
impl Preferences {
    pub fn validate(&self) -> Result<(), String> {
        if !self.sub_scale.is_finite()
            || !(0.5..=3.).contains(&self.sub_scale)
            || !self.sub_pos.is_finite()
            || !(0. ..=100.).contains(&self.sub_pos)
            || ![
                "auto",
                "utf-8",
                "+cp949",
                "+euc-kr",
                "+shift_jis",
                "+gb18030",
                "+big5",
            ]
            .contains(&self.sub_codepage.as_str())
        {
            return Err("재생 설정 값 오류".into());
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Progress {
    pub position: f64,
    pub duration: f64,
    pub fingerprint: String,
    pub completed: bool,
    pub sub_delay: f64,
    pub updated_at: u64,
}
impl Progress {
    pub fn validate(&self) -> Result<(), String> {
        if [self.position, self.duration, self.sub_delay]
            .iter()
            .any(|n| !n.is_finite())
            || self.position < 0.
            || self.position > 31536000.
            || self.duration < 0.
            || self.duration > 31536000.
            || self.sub_delay.abs() > 600.
            || self.fingerprint.len() > 128
        {
            return Err("이어보기 기록 오류".into());
        }
        Ok(())
    }
    pub fn start(&self, identity: &str, enabled: bool) -> f64 {
        if !enabled
            || self.completed
            || self.fingerprint != identity
            || self.position < 3.
            || self.duration <= 0.
            || self.position >= self.duration - (self.duration * 0.02).min(5.)
        {
            0.
        } else {
            self.position.min(self.duration)
        }
    }
}
pub fn is_remote(source: &str) -> bool {
    source.starts_with("http://") || source.starts_with("https://")
}
pub fn same_folder(a: &str, b: &str) -> bool {
    !is_remote(a) && !is_remote(b) && Path::new(a).parent() == Path::new(b).parent()
}
pub fn video_file(p: &Path) -> bool {
    p.extension().is_some_and(|s| {
        [
            "mp4", "mkv", "webm", "avi", "mov", "m4v", "ts", "wmv", "m2ts", "mts", "mpg", "mpeg",
            "vob", "flv", "f4v", "3gp", "3g2", "ogv", "mxf", "asf", "rm", "rmvb", "divx", "m2v",
            "m2t", "ivf", "h264", "hevc", "av1",
        ]
        .contains(&s.to_string_lossy().to_lowercase().as_str())
    })
}
/// Numeric runs are compared without integer parsing, including very long episode numbers.
pub fn natural(a: &str, b: &str) -> Ordering {
    let a = a.to_lowercase();
    let b = b.to_lowercase();
    let aa = a.as_bytes();
    let bb = b.as_bytes();
    let (mut i, mut j) = (0, 0);
    while i < aa.len() && j < bb.len() {
        if aa[i].is_ascii_digit() && bb[j].is_ascii_digit() {
            let (mut x, mut y) = (i, j);
            while x < aa.len() && aa[x].is_ascii_digit() {
                x += 1;
            }
            while y < bb.len() && bb[y].is_ascii_digit() {
                y += 1;
            }
            let mut na = &a[i..x];
            let mut nb = &b[j..y];
            na = na.trim_start_matches('0');
            nb = nb.trim_start_matches('0');
            let ord = na
                .len()
                .cmp(&nb.len())
                .then(na.cmp(nb))
                .then((x - i).cmp(&(y - j)));
            if ord != Ordering::Equal {
                return ord;
            }
            i = x;
            j = y;
        } else {
            let ord = aa[i].cmp(&bb[j]);
            if ord != Ordering::Equal {
                return ord;
            }
            i += 1;
            j += 1;
        }
    }
    aa.len().cmp(&bb.len()).then(a.cmp(&b))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resume_identity_end_and_unknown_duration() {
        let mut p = Progress {
            position: 40.,
            duration: 100.,
            fingerprint: "same".into(),
            ..Default::default()
        };
        assert_eq!(p.start("same", true), 40.);
        assert_eq!(p.start("other", true), 0.);
        assert_eq!(p.start("same", false), 0.);
        p.position = 99.;
        assert_eq!(p.start("same", true), 0.);
        p.position = 40.;
        p.completed = true;
        assert_eq!(p.start("same", true), 0.);
        p.completed = false;
        p.duration = 0.;
        assert_eq!(p.start("same", true), 0.);
    }
    #[test]
    fn invalid_preferences_and_progress_reject() {
        let mut p = Preferences::default();
        p.sub_codepage = "shell".into();
        assert!(p.validate().is_err());
        p = Preferences::default();
        p.sub_scale = f64::NAN;
        assert!(p.validate().is_err());
        assert!(Progress {
            position: f64::INFINITY,
            ..Default::default()
        }
        .validate()
        .is_err());
    }
    #[test]
    fn natural_episode_order_and_huge_runs() {
        let mut names = vec!["ep10.mkv", "ep2.mkv", "ep1.mkv", "ep02.mkv"];
        names.sort_by(|a, b| natural(a, b));
        assert_eq!(names, vec!["ep1.mkv", "ep2.mkv", "ep02.mkv", "ep10.mkv"]);
        assert_eq!(
            natural("e999999999999999999999", "e1000000000000000000000"),
            Ordering::Less
        );
    }
    #[test]
    fn folders_and_extension_filter() {
        assert!(same_folder("/a/1.mkv", "/a/2.mkv"));
        assert!(!same_folder("/a/1.mkv", "/b/2.mkv"));
        assert!(!same_folder("https://a/1", "https://a/2"));
        assert!(video_file(Path::new("1.MKV")));
        assert!(!video_file(Path::new("x.lnk")));
    }
}
