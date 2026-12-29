# AI Assistant

## User guide

The assistant (Claude, with your key) knows the new areas: earthquake and wind loads with story drift, steel and concrete design, trucks and prestress, solids, stages and creep, moment–curvature, pushover, dampers and isolators. It says which analysis it used, what it assumed and what a check leaves out. It does not call a structure safe: a licensed engineer must check anything that may be built.

The basic modes (Gemini Nano and the free reader) still build plane beams, trusses and frames only. A request for one of the new areas gets a short answer that points to Claude and to an example or a component.

## Changelog

- The assistant has short recipes for the new components, and its instructions are a quarter shorter than before: seldom used components are only named, and it looks them up when needed.
- Results are given to the assistant with units, by member ID, with the governing case, and long lists by their extremes.
- Templates that the assistant inserts into a US project now come in US units. Before, a 6 m beam became a 6 ft beam with a section 300 in deep. (Templates inserted by hand are unchanged.)
- A support or load that misses the model is reported with the nearest node.

## Decisions

- Component defaults are plain numbers sized for SI. In US projects the assistant is warned about every one it leaves; the defaults themselves were not changed.
- A value that looks like another unit (a width of 0.3 mm, a strength of 4000 ksi) is pointed out to the assistant, not refused.
