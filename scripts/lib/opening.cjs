// Note: single source of the fresh-start timing that probes and checks assert; change it here when the opening moves.
// Attention: the same numbers live in public/endurance/index.html (OPENING events, placeStart advance, clock epoch), so keep both in step.
const INCIDENT_T = 1; // Note: world time of the debris impact.
const START_T = 2; // Note: world time of the first controllable frame; the fresh-start advance runs from 0 to this.
const EPOCH_HOUR = 10 + 299 / 3600; // Note: ship hour at world t=0, D214 10:04:59.
const START_CLOCK = 'D214 10:05:01'; // Note: ship clock text at control.
const IMPACT_CLOCK = 'D214 10:05:00'; // Note: ship clock text of the impact and trip history rows.
const VIEW_LINK_T = 0; // Note: ?pos= and ?place= worlds start at t=0 with no advance.

module.exports = { INCIDENT_T, START_T, EPOCH_HOUR, START_CLOCK, IMPACT_CLOCK, VIEW_LINK_T };
