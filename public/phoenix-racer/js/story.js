/** Radio messages before each race of the championship. Rusty is the player's mechanic. */
export const MESSAGES = {
  desert: "Rusty here, your mechanic. The season is eight races along the edge of night, and the champion gets a seat on the lift off Gamma Thetys-3. I have no spare parts for this car, so keep it out of the walls.",
  canyon: "Watch out for Greer, who drives for Gamma Corp and has won four seasons. Every title came with a seat on the lift, but Greer is still here. I asked about it in the pits and got no answer.",
  ice: "I stopped at the old weather station on the way here. The sun stands a finger higher than the mark from last year. Gamma Thetys-3 is not supposed to turn, so I measured it twice.",
  mire: "I grew up near here, and all of this was ice back then. Now the warm side is creeping over it. Gamma Corp sold its land here last month, every plot in one day.",
  forge: "My cousin works here. They run three shifts a day on lift cable, but nobody has ordered cabins for passengers. I think Gamma Corp is packing up to leave the planet.",
  bone: "Fenn found a Gamma Corp survey in a wrecked car and sent it to every driver. It says Gamma Thetys-3 has started to turn. Marshall Outpost gets full sun in nine years, and nobody can live in that.",
  orbit: "They let us race through the harbour today, right under the lift. I showed Greer the survey, and it was old news. Gamma Corp gave Greer those four seats to keep quiet about it.",
  zero: "This is the last race. The champion speaks live to every town on the line afterwards. I put a copy of the survey in your glovebox, so read it out if you win.",
};

/** The last card, told by your place in the final table. */
export function ending(place, winner) {
  if (place === 1) return "You read the survey out, and every town on the line heard it. By morning the lift crews were letting anyone aboard. You gave your own seat to Rusty, who took the toolbox along.";
  if (place <= 3) return `${winner} thanked Gamma Corp at the microphone, and the broadcast ended. The survey is still in your glovebox. Rusty has already signed you up for next season.`;
  return `${winner} got the microphone and thanked Gamma Corp. Rusty has your gearbox in pieces and wants to know what you did to it. You can enter again next season.`;
}
