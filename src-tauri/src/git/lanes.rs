//! Where each line of the graph goes.
//!
//! A row draws only what crosses it: the lines that come down to its commit, the ones that leave it
//! for its parents, and the ones that pass by. With that, a row can be drawn alone, so the lines are
//! always where their rows are while the list moves, and a page from the middle of a long history
//! needs nothing from the pages above.
//!
//! The lanes are handed out from the top, so the state at a row depends on every row before it. It is
//! kept every [`EVERY`] rows, and a page starts from the nearest one.

use serde::{Deserialize, Serialize};

pub const EVERY: usize = 256;

/// A lane doubled, plus one when the line is not parenthood: commits left out lie along it, or it
/// joins the uncommitted work or a stash to where they were made.
pub type Track = u16;

fn track(lane: usize, broken: bool) -> Track {
    (lane.min(0x7ff0) as u16) << 1 | u16::from(broken)
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Cell {
    pub lane: u16,
    /// Lines that end in this commit, from the row above.
    pub up: Vec<Track>,
    /// Lines that go on to the row below, from this commit to a parent.
    pub down: Vec<Track>,
    /// Lines that go straight through.
    pub pass: Vec<Track>,
}

/// The lanes open at some height, and the row each one goes to.
#[derive(Debug, Clone, Default)]
pub struct Lanes {
    slots: Vec<Option<(u32, bool)>>,
}

impl Lanes {
    /// Lane 0 is kept for `head` from the very top: the uncommitted work is drawn over everything and
    /// that is its line, and it makes the first lane always be the branch one is on.
    pub fn new(head: Option<u32>) -> Self {
        Lanes { slots: head.map(|row| Some((row, true))).into_iter().collect() }
    }

    fn free(&mut self) -> usize {
        self.slots.iter().position(Option::is_none).unwrap_or_else(|| {
            self.slots.push(None);
            self.slots.len() - 1
        })
    }

    pub fn width(&self) -> usize {
        self.slots.len()
    }

    /// Takes the next row, whose lines go on to `parents`: the row of each, and whether something was
    /// left out on the way there.
    pub fn step(&mut self, row: u32, parents: impl IntoIterator<Item = (u32, bool)>) -> Cell {
        let mut cell = Cell::default();
        let mut lane = None;
        for (at, slot) in self.slots.iter_mut().enumerate() {
            if let Some((to, broken)) = *slot {
                if to == row {
                    cell.up.push(track(at, broken));
                    lane.get_or_insert(at);
                    *slot = None;
                } else {
                    cell.pass.push(track(at, broken));
                }
            }
        }
        let lane = lane.unwrap_or_else(|| self.free());
        cell.lane = lane as u16;
        for (n, (parent, broken)) in parents.into_iter().enumerate() {
            let to = if n == 0 {
                lane
            } else if let Some(open) = self.slots.iter().position(|s| s.is_some_and(|(row, _)| row == parent)) {
                // Somebody's line goes there already: this one joins it.
                cell.down.push(track(open, broken));
                continue;
            } else {
                self.free()
            };
            self.slots[to] = Some((parent, broken));
            cell.down.push(track(to, broken));
        }
        while self.slots.last().is_some_and(Option::is_none) {
            self.slots.pop();
        }
        cell
    }
}

/// The cells of a whole short list, such as the result of a search.
pub fn cells(parents: &[Vec<(u32, bool)>]) -> (Vec<Cell>, usize) {
    let mut lanes = Lanes::default();
    let mut width = 1;
    let cells = parents.iter().enumerate().map(|(row, of)| {
        let cell = lanes.step(row as u32, of.iter().copied());
        width = width.max(lanes.width()).max(cell.lane as usize + 1);
        cell
    });
    (cells.collect(), width)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(rows: &[&[u32]]) -> Vec<Cell> {
        cells(&rows.iter().map(|r| r.iter().map(|p| (*p, false)).collect()).collect::<Vec<_>>()).0
    }

    /// Follows every line down to where it ends: the only thing that matters about a drawing.
    fn parenthood(cells: &[Cell]) -> Vec<(usize, usize)> {
        let mut found = Vec::new();
        for (row, cell) in cells.iter().enumerate() {
            for down in &cell.down {
                let lane = down >> 1;
                let end = (row + 1..cells.len()).find(|r| cells[*r].up.iter().any(|t| t >> 1 == lane));
                for between in &cells[row + 1..end.expect("a line that ends")] {
                    assert!(between.pass.iter().any(|t| t >> 1 == lane), "a line with a hole in it");
                }
                found.push((row, end.unwrap()));
            }
        }
        found
    }

    #[test]
    fn every_line_ends_in_the_parent_it_was_drawn_for() {
        // 0 merges 1 and 2; both from 4, 1 through 3; 5 is a branch of its own from 6.
        let rows: &[&[u32]] = &[&[1, 2], &[3], &[4], &[4], &[6], &[6], &[]];
        let drawn = solid(rows);
        let wanted: Vec<(usize, usize)> =
            rows.iter().enumerate().flat_map(|(r, ps)| ps.iter().map(move |p| (r, *p as usize))).collect();
        assert_eq!(parenthood(&drawn), wanted);
        assert_eq!(drawn[0].lane, 0);
        assert!(drawn[6].down.is_empty());
    }

    #[test]
    fn an_octopus_and_a_crossed_merge_keep_their_lines() {
        let rows: &[&[u32]] = &[&[2, 3, 4], &[3, 2], &[5], &[5], &[5], &[]];
        let wanted: Vec<(usize, usize)> =
            rows.iter().enumerate().flat_map(|(r, ps)| ps.iter().map(move |p| (r, *p as usize))).collect();
        assert_eq!(parenthood(&solid(rows)), wanted);
    }

    #[test]
    fn the_first_lane_is_the_branch_one_is_on_wherever_it_begins() {
        // HEAD is row 2; rows 0 and 1 belong to a newer branch.
        let mut lanes = Lanes::new(Some(2));
        let rows: [&[u32]; 4] = [&[1], &[3], &[3], &[]];
        let drawn: Vec<Cell> =
            rows.iter().enumerate().map(|(r, ps)| lanes.step(r as u32, ps.iter().map(|p| (*p, false)))).collect();
        assert_eq!(drawn.iter().map(|c| c.lane).collect::<Vec<_>>(), [1, 1, 0, 0]);
        // The line of the uncommitted work, broken, down to it.
        assert_eq!((&drawn[0].pass[..], &drawn[2].up[..]), (&[1u16][..], &[1u16][..]));
        assert_eq!(drawn[3].up, [0, 2]);
    }

    #[test]
    fn a_lane_is_given_back_when_its_line_ends() {
        let drawn = solid(&[&[2], &[2], &[4], &[4], &[]]);
        assert_eq!(drawn.iter().map(|c| c.lane).collect::<Vec<_>>(), [0, 1, 0, 1, 0]);
    }

    #[test]
    fn a_page_started_from_the_middle_is_the_same() {
        let parents: Vec<Vec<(u32, bool)>> = (0..600u32)
            .map(|r| match r {
                599 => vec![],
                r if r % 7 == 0 && r + 5 < 600 => vec![(r + 1, false), (r + 5, false)],
                r => vec![(r + 1, false)],
            })
            .collect();
        let (all, _) = cells(&parents);
        let mut lanes = Lanes::default();
        for (r, of) in parents.iter().enumerate().take(300) {
            lanes.step(r as u32, of.iter().copied());
        }
        let kept = lanes.clone();
        let mut from = kept;
        let rest: Vec<Cell> =
            parents.iter().enumerate().skip(300).map(|(r, of)| from.step(r as u32, of.iter().copied())).collect();
        assert_eq!(all[300..], rest[..]);
    }
}
