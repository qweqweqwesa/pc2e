pub const COLUMN_COUNT: usize = 10;
const HEADER: [&str; COLUMN_COUNT] = [
    "제목", "분류", "제작자", "상태", "별점", "시작일", "감상일", "태그", "메모", "리뷰",
];

fn write_row(out: &mut String, row: &[&str]) {
    for (index, cell) in row.iter().enumerate() {
        if index != 0 {
            out.push(',');
        }
        out.push('"');
        let trimmed = cell.trim_start_matches(|ch: char| ch.is_whitespace() || ch == '\u{feff}');
        if matches!(trimmed.chars().next(), Some('=' | '+' | '@' | '-'))
            || matches!(cell.chars().next(), Some('\t' | '\r' | '\n'))
        {
            out.push('\'');
        }
        for ch in cell.chars() {
            if ch == '"' {
                out.push('"');
            }
            out.push(ch);
        }
        out.push('"');
    }
    out.push_str("\r\n");
}

pub fn export<'a>(rows: impl IntoIterator<Item = [&'a str; COLUMN_COUNT]>) -> String {
    let mut out = String::from("\u{feff}");
    write_row(&mut out, &HEADER);
    for row in rows {
        write_row(&mut out, &row);
    }
    out
}

fn export_packed(mut input: &[u8]) -> Option<String> {
    let mut out = String::from("\u{feff}");
    write_row(&mut out, &HEADER);
    while !input.is_empty() {
        let mut row = [""; COLUMN_COUNT];
        for cell in &mut row {
            let length = u32::from_le_bytes(input.get(..4)?.try_into().ok()?) as usize;
            input = input.get(4..)?;
            *cell = std::str::from_utf8(input.get(..length)?).ok()?;
            input = input.get(length..)?;
        }
        write_row(&mut out, &row);
    }
    Some(out)
}

// The caller owns the packed input and the length slot for the duration of the call.
#[no_mangle]
pub unsafe extern "C" fn archive_journal_csv(
    bytes: *const u8, len: usize, out_len: *mut usize,
) -> *mut u8 {
    if out_len.is_null() {
        return std::ptr::null_mut();
    }
    unsafe { *out_len = 0 };
    if len > isize::MAX as usize || (len != 0 && bytes.is_null()) {
        return std::ptr::null_mut();
    }
    let input = if len == 0 { &[] } else { unsafe { std::slice::from_raw_parts(bytes, len) } };
    let Some(csv) = export_packed(input) else { return std::ptr::null_mut() };
    let buffer = csv.into_bytes().into_boxed_slice();
    unsafe { *out_len = buffer.len() };
    Box::into_raw(buffer) as *mut u8
}

// The pointer and length must be returned by archive_journal_csv and freed once.
#[no_mangle]
pub unsafe extern "C" fn archive_journal_csv_free(bytes: *mut u8, len: usize) {
    if !bytes.is_null() {
        unsafe { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(bytes, len))) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packed_and_direct_exports_are_identical_and_safe_for_spreadsheets() {
        let row = ["\u{85}=1", "영화", "김\"감독", "감상 완료", "4", "", "", "태그", "\r\n본문", "NULL\0"];
        let packed: Vec<u8> = row.iter().flat_map(|cell| {
            (cell.len() as u32).to_le_bytes().into_iter().chain(cell.bytes())
        }).collect();
        let csv = export([row]);
        assert_eq!(export_packed(&packed).as_deref(), Some(csv.as_str()));
        assert!(csv.contains("\"'\u{85}=1\""));
        assert!(csv.contains("\"김\"\"감독\""));
        assert!(csv.contains("\"'\r\n본문\""));
        assert!(csv.contains("NULL\0"));
        assert!(csv.ends_with("\r\n"));
        assert!(export_packed(&packed[..packed.len()-1]).is_none());
    }
}
