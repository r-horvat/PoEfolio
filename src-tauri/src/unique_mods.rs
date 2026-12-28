//! The mods of every unique item before corruption. Build codes only hold the values of one copy.

use std::{collections::HashMap, sync::LazyLock};

use crate::{
    item::{Number, RolledText},
    tiers::contains,
};

/// By the name of the unique.
static MODS: LazyLock<HashMap<String, Vec<RolledText>>> = LazyLock::new(|| {
    let uniques: Vec<(String, Vec<String>)> =
        serde_json::from_str(include_str!("../data/unique-mods.json")).expect("bundled unique-mods.json is valid");
    uniques
        .into_iter()
        .map(|(name, lines)| {
            let lines = lines.iter().map(|line| RolledText::new(line, &[])).collect();
            (name.to_lowercase(), lines)
        })
        .collect()
});

/// Codes write "2 Charm Slots" for a standard line with "(1-2) Charm Slot".
fn key(line: &RolledText) -> String {
    let words = line.key();
    let words: Vec<&str> = words.split(' ').map(|word| word.trim_end_matches('s')).collect();
    words.join(" ")
}

/// A unique can have the same line several times, and with different values.
fn standard_lines(unique: &str, line: &RolledText) -> Vec<&'static RolledText> {
    let wanted = key(line);
    let lines = MODS.get(&unique.to_lowercase()).map_or(&[][..], Vec::as_slice);
    lines.iter().filter(|l| key(l) == wanted).collect()
}

/// Whether other copies of the unique can have other values in a line that the code shows without a range.
pub fn can_differ(unique: &str, line: &RolledText, corrupted: bool) -> bool {
    let standard = standard_lines(unique, line);
    let mut matching = standard
        .iter()
        .filter(|s| contains(&s.numbers, &line.numbers))
        .peekable();
    if matching.peek().is_some() {
        return matching.any(|s| s.varies());
    }
    // Corruption can change values, even those that are the same on all other copies.
    !standard.is_empty() && (corrupted || standard.iter().any(|s| s.varies()))
}

/// Lowest and highest value of every number before corruption, if there is only one possibility.
pub fn standard_ranges(unique: &str, line: &RolledText) -> Option<Vec<(f64, f64)>> {
    if line.varies() {
        return None;
    }
    let mut standard = standard_lines(unique, line);
    if standard.len() > 1 {
        standard.retain(|s| contains(&s.numbers, &line.numbers));
    }
    match standard[..] {
        [only] => Some(only.numbers.iter().map(Number::range).collect()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_which_lines_can_differ() {
        let differs = |unique, line, corrupted| can_differ(unique, &RolledText::new(line, &[]), corrupted);
        // Codes leave out the ranges of these.
        assert!(differs("Benevolence", "Adds 75 to 271 Chaos damage", false));
        assert!(differs("Coward's Legacy", "-19 to Strength", false));
        assert!(differs("Coward's Legacy", "-24 to Strength", true));
        assert!(differs("Coward's Legacy", "Has 2 Charm Slots", false));

        let speed = "5% increased Movement Speed";
        assert!(!differs("Coward's Legacy", speed, false));
        assert!(!differs("Coward's Legacy", speed, true));
        assert!(differs("Coward's Legacy", "6% increased Movement Speed", true));
        // Without corruption it is an old version of the item.
        assert!(!differs("Coward's Legacy", "6% increased Movement Speed", false));

        assert!(!differs("Coward's Legacy", "+19 to Intelligence", true));
        assert!(!differs("New Unique", speed, true));
    }

    #[test]
    fn finds_ranges_that_codes_leave_out() {
        let ranges = |unique, line| standard_ranges(unique, &RolledText::new(line, &[]));
        assert_eq!(ranges("Coward's Legacy", "-19 to Strength"), Some(vec![(-20.0, -10.0)]));
        assert_eq!(
            ranges("Benevolence", "Adds 75 to 271 Chaos damage"),
            Some(vec![(73.0, 157.0), (271.0, 367.0)])
        );
        assert_eq!(ranges("New Unique", "-19 to Strength"), None);
    }
}
