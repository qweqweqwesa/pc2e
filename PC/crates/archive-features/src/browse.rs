/// Search text and query are already normalized by the platform's Unicode library.
pub fn matches_search(text: &str, query: &str) -> bool {
    query.split(' ').filter(|word| !word.is_empty()).all(|word| text.contains(word))
}

#[repr(C)]
pub struct StatRow {
    pub day: u32,
    pub kind: i32,
    pub rating: f64,
    pub completed: bool,
}

pub fn journal_statistics(rows: &[StatRow], year: u32, counts: &mut [u32]) -> Option<f64> {
    if counts.len() < 12 { return None; }
    counts.fill(0);
    let mut sum = 0.0;
    let mut rated = 0;
    let (monthly, kinds) = counts.split_at_mut(12);
    for row in rows.iter().filter(|row| row.completed) {
        let y = row.day / 10000;
        let month = row.day / 100 % 100;
        let day = row.day % 100;
        if y != year || !(1900..=2199).contains(&y) || day == 0 {
            continue;
        }
        let days = match month {
            1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
            4 | 6 | 9 | 11 => 30,
            2 if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) => 29,
            2 => 28,
            _ => continue,
        };
        if day > days {
            continue;
        }
        monthly[month as usize - 1] += 1;
        if let Some(count) = kinds.get_mut(row.kind as usize) {
            *count += 1;
        }
        if (1.0..=5.0).contains(&row.rating) {
            sum += row.rating;
            rated += 1;
        }
    }
    (rated != 0).then(|| sum / f64::from(rated))
}

#[no_mangle]
pub unsafe extern "C" fn archive_matches_search(
    text: *const u8, text_len: usize, query: *const u8, query_len: usize,
) -> bool {
    if query_len == 0 { return true; }
    if (text_len != 0 && text.is_null()) || query.is_null() ||
        text_len > isize::MAX as usize || query_len > isize::MAX as usize {
        return false;
    }
    // The caller supplies borrowed buffers valid for the duration of the call.
    let text = if text_len == 0 { Ok("") } else {
        std::str::from_utf8(unsafe { std::slice::from_raw_parts(text, text_len) })
    };
    let query = std::str::from_utf8(unsafe { std::slice::from_raw_parts(query, query_len) });
    match (text, query) {
        (Ok(text), Ok(query)) => matches_search(text, query),
        _ => false,
    }
}

#[no_mangle]
pub unsafe extern "C" fn archive_journal_statistics(
    rows: *const StatRow, row_count: usize, year: u32, counts: *mut u32, count_len: usize,
) -> f64 {
    if counts.is_null() || count_len < 12 || count_len > isize::MAX as usize / std::mem::size_of::<u32>() ||
        row_count > isize::MAX as usize / std::mem::size_of::<StatRow>() || (row_count != 0 && rows.is_null()) {
        return -1.0;
    }
    // Arrays are owned by the caller, valid and non-overlapping during this call.
    let counts = unsafe { std::slice::from_raw_parts_mut(counts, count_len) };
    let rows = if row_count == 0 { &[] } else { unsafe { std::slice::from_raw_parts(rows, row_count) } };
    journal_statistics(rows, year, counts).unwrap_or(-1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matching_uses_all_words_and_treats_nul_as_data() {
        assert!(matches_search("가나다\0라 café", "나다 café"));
        assert!(!matches_search("가나다\0라 café", "나 마"));
        assert!(matches_search("", ""));
    }

    #[test]
    fn statistics_reject_impossible_dates_and_ignore_unrated_works() {
        let rows = [
            StatRow { day: 20240229, kind: 0, rating: 4.0, completed: true },
            StatRow { day: 20240230, kind: 0, rating: 1.0, completed: true },
            StatRow { day: 20240430, kind: 1, rating: 0.0, completed: true },
            StatRow { day: 20240430, kind: 1, rating: 2.0, completed: false },
        ];
        let mut counts = [0; 14];
        assert_eq!(journal_statistics(&rows, 2024, &mut counts), Some(4.0));
        assert_eq!(counts[1], 1);
        assert_eq!(counts[3], 1);
        assert_eq!(counts[12..], [1, 1]);
    }
}
