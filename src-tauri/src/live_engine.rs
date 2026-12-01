//! Platform-independent scheduling and UTF-16 correction ranges.
use serde::Serialize;
use similar::{ChangeTag, TextDiff};
use std::time::{Duration, Instant};

pub struct Schedule {
    changed_at: Instant,
    checked: bool,
    busy: bool,
}

impl Default for Schedule {
    fn default() -> Self {
        Self {
            changed_at: Instant::now(),
            checked: false,
            busy: false,
        }
    }
}

impl Schedule {
    pub fn changed(&mut self, now: Instant) {
        self.changed_at = now;
        self.checked = false;
        // A previous request still occupies the slot even after disable/focus loss.
    }
    pub fn begin(&mut self, now: Instant) -> bool {
        if self.busy
            || self.checked
            || now.duration_since(self.changed_at) < Duration::from_millis(900)
        {
            return false;
        }
        self.busy = true;
        self.checked = true;
        true
    }
    pub fn finish(&mut self) {
        self.busy = false;
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Suggestion {
    pub start: u32,
    pub end: u32,
    pub original: String,
    pub replacement: String,
}

pub fn suggestions_for(before: &str, result: &str) -> Vec<Suggestion> {
    // The existing inference API trims output, which must not produce edits to
    // the user's leading/trailing whitespace. Offsets stay in UTF-16 throughout.
    let leading = &before[..before.len() - before.trim_start().len()];
    let trailing = &before[before.trim_end().len()..];
    let corrected = format!("{leading}{}{trailing}", result.trim());
    let diff = TextDiff::configure()
        .deadline(Instant::now() + Duration::from_millis(100))
        .diff_words(before, &corrected);
    let mut suggestions = Vec::new();
    let mut pending: Option<Suggestion> = None;
    let mut offset = 0;
    for change in diff.iter_all_changes() {
        match change.tag() {
            ChangeTag::Equal => {
                if let Some(s) = pending.take() {
                    suggestions.push(s);
                }
                offset += change.value().encode_utf16().count() as u32;
            }
            tag => {
                let suggestion = pending.get_or_insert_with(|| Suggestion {
                    start: offset,
                    end: offset,
                    original: String::new(),
                    replacement: String::new(),
                });
                if tag == ChangeTag::Delete {
                    suggestion.original.push_str(change.value());
                    offset += change.value().encode_utf16().count() as u32;
                    suggestion.end = offset;
                } else {
                    suggestion.replacement.push_str(change.value());
                }
            }
        }
    }
    if let Some(s) = pending {
        suggestions.push(s);
    }
    suggestions.truncate(20);
    suggestions
}

pub fn splice(text: &str, suggestion: &Suggestion) -> Result<String, String> {
    let units: Vec<u16> = text.encode_utf16().collect();
    let start = suggestion.start as usize;
    let end = suggestion.end as usize;
    if start > end || end > units.len() {
        return Err("Invalid suggestion range.".into());
    }
    let prefix = String::from_utf16(&units[..start]).map_err(|_| "Invalid character boundary.")?;
    let original =
        String::from_utf16(&units[start..end]).map_err(|_| "Invalid character boundary.")?;
    let suffix = String::from_utf16(&units[end..]).map_err(|_| "Invalid character boundary.")?;
    if original != suggestion.original {
        return Err("This suggestion is out of date.".into());
    }
    Ok(format!("{prefix}{}{suffix}", suggestion.replacement))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconstructs_corrections_with_unicode_insertions_deletions_and_whitespace() {
        for (before, result, expected) in [
            ("She go home.", "She goes home.", "She goes home."),
            ("Hello world", "Hello, world!", "Hello, world!"),
            (
                "I really really like it.",
                "I really like it.",
                "I really like it.",
            ),
            (
                "😀 He go.\n她很好。",
                "😀 He goes.\n她很好。",
                "😀 He goes.\n她很好。",
            ),
            (
                "It is blue. It are red.",
                "It is blue. It is red.",
                "It is blue. It is red.",
            ),
            ("  She go home.\n", "She goes home.", "  She goes home.\n"),
            ("Hello", "Hello!", "Hello!"),
            ("Remove", "", ""),
        ] {
            let suggestions = suggestions_for(before, result);
            let actual = suggestions
                .iter()
                .rev()
                .fold(before.to_string(), |text, s| splice(&text, s).unwrap());
            assert_eq!(actual, expected);
        }
    }

    #[test]
    fn unchanged_text_has_no_suggestions() {
        assert!(suggestions_for("Fine.", "Fine.").is_empty());
    }

    #[test]
    fn rejects_stale_ranges_and_split_surrogates() {
        let s = Suggestion {
            start: 3,
            end: 5,
            original: "is".into(),
            replacement: "are".into(),
        };
        assert_eq!(splice("😀 is here\n", &s).unwrap(), "😀 are here\n");
        assert!(splice("😀 was here\n", &s).is_err());
        let s = Suggestion {
            start: 1,
            end: 2,
            original: "".into(),
            replacement: "x".into(),
        };
        assert!(splice("😀", &s).is_err());
        let s = Suggestion {
            start: 3,
            end: 8,
            ..s
        };
        assert!(splice("abc", &s).is_err());
    }

    #[test]
    fn typing_resets_debounce() {
        let mut schedule = Schedule::default();
        let now = Instant::now();
        schedule.changed(now);
        assert!(!schedule.begin(now + Duration::from_millis(899)));
        schedule.changed(now + Duration::from_millis(800));
        assert!(!schedule.begin(now + Duration::from_millis(1000)));
        assert!(schedule.begin(now + Duration::from_millis(1700)));
    }

    #[test]
    fn changes_and_disable_do_not_start_overlapping_requests() {
        let mut schedule = Schedule::default();
        let now = Instant::now();
        schedule.changed(now);
        assert!(schedule.begin(now + Duration::from_secs(1)));
        schedule.changed(now + Duration::from_secs(2));
        assert!(!schedule.begin(now + Duration::from_secs(3)));
        schedule.finish();
        assert!(schedule.begin(now + Duration::from_secs(3)));
    }

    #[test]
    fn success_or_failure_does_not_retry_unchanged_text() {
        let mut schedule = Schedule::default();
        let now = Instant::now();
        schedule.changed(now);
        assert!(schedule.begin(now + Duration::from_secs(1)));
        schedule.finish();
        assert!(!schedule.begin(now + Duration::from_secs(5)));
    }
}
