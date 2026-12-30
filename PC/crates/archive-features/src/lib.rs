pub mod browse;
pub mod journal_csv;

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CompletionDate {
    Clear = 0,
    Keep = 1,
    Today = 2,
}

/// Days are YYYYMMDD, with zero for an unset start day.
pub fn journal_completion(
    was_completed: bool,
    is_completed: bool,
    has_date: bool,
    start_day: u32,
    today: u32,
) -> CompletionDate {
    if !is_completed {
        CompletionDate::Clear
    } else if !has_date && !was_completed && start_day <= today {
        CompletionDate::Today
    } else {
        CompletionDate::Keep
    }
}

pub fn note_pin_target(total: u32, pinned: u32) -> bool {
    pinned < total
}

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrashAction {
    Trash = 1,
    Restore = 2,
    Purge = 3,
}

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrashState {
    Active = 1,
    Trashed = 2,
    Purged = 3,
}

pub fn trash_transition(state: TrashState, action: TrashAction) -> Option<TrashState> {
    match (state, action) {
        (TrashState::Active, TrashAction::Trash) => Some(TrashState::Trashed),
        (TrashState::Trashed, TrashAction::Restore) => Some(TrashState::Active),
        (TrashState::Trashed, TrashAction::Purge) => Some(TrashState::Purged),
        _ => None,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UploadEvidence {
    None,
    Match,
    Mismatch,
}

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IncomingDecision {
    Apply = 0,
    Review = 1,
    ConfirmCurrent = 2,
    ConfirmPrevious = 3,
}

pub fn incoming_decision(
    pending: bool,
    has_conflict: bool,
    matches_current: bool,
    upload: UploadEvidence,
) -> IncomingDecision {
    if upload == UploadEvidence::Mismatch {
        IncomingDecision::Review
    } else if matches_current {
        IncomingDecision::ConfirmCurrent
    } else if upload == UploadEvidence::Match {
        IncomingDecision::ConfirmPrevious
    } else if pending || has_conflict {
        IncomingDecision::Review
    } else {
        IncomingDecision::Apply
    }
}

// Swift imports these primitive-only functions through ArchiveFeatures.h.
#[no_mangle]
pub extern "C" fn archive_journal_completion(
    was_completed: bool,
    is_completed: bool,
    has_date: bool,
    start_day: u32,
    today: u32,
) -> u8 {
    journal_completion(was_completed, is_completed, has_date, start_day, today) as u8
}

#[no_mangle]
pub extern "C" fn archive_note_pin_target(total: u32, pinned: u32) -> bool {
    note_pin_target(total, pinned)
}

#[no_mangle]
pub extern "C" fn archive_trash_transition(active: bool, trashed: bool, action: u8) -> u8 {
    let state = match (active, trashed) {
        (true, false) => TrashState::Active,
        (false, true) => TrashState::Trashed,
        _ => TrashState::Purged,
    };
    let action = match action {
        1 => TrashAction::Trash,
        2 => TrashAction::Restore,
        3 => TrashAction::Purge,
        _ => return 0,
    };
    trash_transition(state, action).map_or(0, |state| state as u8)
}

#[no_mangle]
pub extern "C" fn archive_incoming_decision(
    pending: bool,
    has_conflict: bool,
    matches_current: bool,
    upload: u8,
) -> u8 {
    let evidence = match upload {
        0 => UploadEvidence::None,
        1 => UploadEvidence::Match,
        _ => UploadEvidence::Mismatch,
    };
    incoming_decision(pending, has_conflict, matches_current, evidence) as u8
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn completion_preserves_existing_dates_and_respects_future_starts() {
        let today = 20261109;
        assert_eq!(journal_completion(false, true, false, 0, today), CompletionDate::Today);
        assert_eq!(journal_completion(false, true, false, today, today), CompletionDate::Today);
        assert_eq!(journal_completion(false, true, false, 20261110, today), CompletionDate::Keep);
        assert_eq!(journal_completion(true, true, false, 0, today), CompletionDate::Keep);
        assert_eq!(journal_completion(true, true, true, 0, today), CompletionDate::Keep);
        assert_eq!(journal_completion(true, false, true, 0, today), CompletionDate::Clear);
    }

    #[test]
    fn a_mixed_selection_is_pinned_and_an_all_pinned_selection_is_unpinned() {
        assert!(!note_pin_target(0, 0));
        assert!(note_pin_target(1, 0));
        assert!(!note_pin_target(1, 1));
        assert!(note_pin_target(3, 2));
        assert!(!note_pin_target(3, 3));
    }
    #[test]
    fn trash_requires_a_live_record_and_permanent_deletion_requires_trash() {
        use TrashAction::*;
        use TrashState::*;
        assert_eq!(trash_transition(Active, Trash), Some(Trashed));
        assert_eq!(trash_transition(Trashed, Restore), Some(Active));
        assert_eq!(trash_transition(Trashed, Purge), Some(Purged));
        assert_eq!(trash_transition(Active, Purge), None);
        assert_eq!(trash_transition(Purged, Restore), None);
        assert_eq!(trash_transition(Trashed, Trash), None);
    }

    #[test]
    fn incoming_writes_respect_pending_changes_and_verified_uploads() {
        use IncomingDecision::*;
        assert_eq!(incoming_decision(false, false, false, UploadEvidence::None), Apply);
        assert_eq!(incoming_decision(true, false, false, UploadEvidence::None), Review);
        assert_eq!(incoming_decision(false, true, false, UploadEvidence::None), Review);
        assert_eq!(incoming_decision(true, true, false, UploadEvidence::Match), ConfirmPrevious);
        assert_eq!(incoming_decision(true, false, true, UploadEvidence::None), ConfirmCurrent);
        assert_eq!(incoming_decision(true, false, true, UploadEvidence::Mismatch), Review);
    }

}
