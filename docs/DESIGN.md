# The za-stats design system

One page of rules for the map, the text pages, the printed summary and every word and number on them. The values live in
`site/src/styles/system.css` (type, space, colour) and `site/src/lib/palette.ts` (map colours); `npm run check:design` fails when
anything steps outside them. This page says how to use them.

## Principles

1. **One frame.** The left column says where you are and what you can open; the right shows it. The map and the text pages share it.
2. **One row.** Every fact is the same line, on screen and on paper: what it is on the left, the figure on the right, where and when underneath.
   On a spot the rows stand in four groups (Crime, Nearby, Daily life, Ward and council): the heading says once what its rows share, and only what
   is a row's own goes under it. A line parts two groups; the rows inside have none.
3. **Two voices.** Ink for text, grey only for notes. Bold only for a title, a figure, and the thing that is chosen or open.
   In a figure only the number, or the word that answers, is bold; its unit and "SA rate" are small and grey. A part's heading is `--t3`, in every panel.
4. **Lines separate, they never enclose.** A hairline between two rows; none above the first, none below the last. No outlined boxes.
5. **Black is a choice made.** The pin, the view that is on, the one main action. Everything else you can press is a grey fill.

## Words

- Name the measure, the place and the year. Say it once: a sentence adds a cause, a limit or a definition, never the figure beside it.
- Plain word first, official term second. State, don't steer: no better, worse, improving, stands out, main.
- Missing is said in words, never as zero: "Not known", "None mapped", "Too few to compare".

| Thing                            | Say                                                                                                                                                           | Not                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| What the reader picked           | spot                                                                                                                                                          | place, pin, area                           |
| Police ground                    | police precinct, then precinct                                                                                                                                | area                                       |
| The country's cases per resident | the SA rate (in a figure: "1,9× SA rate")                                                                                                                     | national rate, nationally                  |
| All serious crime together       | serious crime                                                                                                                                                 | crime (as a label)                         |
| Home burglary; theft from cars   | two separate figures                                                                                                                                          | burglary and theft from cars               |
| Two spots together               | Compare                                                                                                                                                       | side by side                               |
| Map coloured by crime            | Crime map                                                                                                                                                     | Compare precincts                          |
| Any precinct colouring           | Precinct figures                                                                                                                                              | Compare precincts                          |
| Light raster and measure         | Night lights                                                                                                                                                  | lights at night, light at night            |
| Things mapped on OpenStreetMap   | Shops and other places (a row or layer), then places; per km²: mapped places                                                                                  | amenities, everyday places                 |
| Where the drive goes             | business centre                                                                                                                                               | economic node, city centre                 |
| Municipality's audit             | Council’s accounts; plain words on a row ("Reliable, with findings"), the official opinion in the topic and the paper note; both from `site/src/lib/audit.ts` | council audit, unqualified (as a headline) |
| Ten-year direction               | Rising, Falling, Steady, Mixed; Falling lately, Rising lately                                                                                                 | Improving, Worsening, Easing               |
| Everything on a precinct         | Full profile                                                                                                                                                  | every figure for                           |
| The two printed pages            | Printable summary                                                                                                                                             | report                                     |
| Waiting                          | Loading…                                                                                                                                                      | Reading…                                   |

- A note under a label, a caption and a table cell end without a full stop, even after two sentences; a paragraph ends with one.
- Above rows with bars, a sentence says only what the rows cannot show: the whole, the ten years, the visitors.

Patterns: _error_ "What didn't load. What still works, or what to do." _Unknown_ "Not known", then why. Apostrophes are curly.

## Numbers

Everything goes through `site/src/lib/format.ts`.

| Kind                    | Rule                                                                            | Example                    |
| ----------------------- | ------------------------------------------------------------------------------- | -------------------------- |
| Count                   | whole, thin groups                                                              | 1 002                      |
| Residents, census       | nearest 100                                                                     | 24 300                     |
| People, estimate        | "About", nearest 100 (under 1 000: nearest 10)                                  | About 4 900                |
| Multiple                | one decimal below 10, whole above                                               | 1,9× · 35×                 |
| Share                   | whole %; under 1 is "<1%"                                                       | 81%                        |
| Change on a year        | words and whole %; under 10 cases either side, the two counts; 0 is "no change" | up 20% on 2024/25          |
| Rate                    | per 100 000 residents                                                           | 394 · 5,0                  |
| Distance, time          | metres under 1 km; h and min from 60 min                                        | 480 m · 1,6 km · 2 h 5 min |
| Unit                    | always with the value                                                           | 9,7 µg/m³ · 3,3 months     |
| Financial or crime year | slash                                                                           | 2025/26                    |
| Range                   | en dash; true minus for negatives                                               | Apr–Sep 2026 · −0,13       |

Two comparisons, and no third:

- **Against the country:** "1,9× SA rate" for one crime. "Violent crime" (five crimes together) is a word, never a multiple: Well below, Below, About, Above, Well above SA rate.
- **Among precincts:** "Higher than 80% of precincts", 1 to 99. In a group under 50: "2nd lowest of 17 metros and provinces".
- **Under 10 cases** nothing is compared: the count takes the figure's place and the note says "Too few to compare". One constant, `MIN_CASES_FOR_RATIO`.
- No green or red on a figure, a word or a bar.

## Charts

- Text `--t1` grey, values ink. Axis 1px `--line-2`, at most four grid lines 1px `--line`, one direction only.
- Bars `--bar` high, square ends, `--ink-2`. Lines 2px, no point markers. Names at the end of the line, not in a legend.
- **Ratio bar**, wherever crimes are listed against the SA rate: log scale 1/8 to 8, centre line is the SA rate, right is higher, cut at 45° beyond 8×.
- **Five steps**, for the crimes on a spot: well below, below, about, above, well above the SA rate, with the edges of `XSA_EDGES`. One step is ink, the
  tick marks the middle. Under 10 cases there is no scale and the reason stands in its place. The topic has the ratio bars.
- Right and up always mean more. A crime keeps its colour in every chart.

**Two spots compared** are one table. What the rows of a part share (measure, base, year) is its small heading, once; row labels stay short; the unit
is in the cell. What holds for the whole table (ground, limits, traffic) is the note at its foot.

## The map

Back to front: land; one colouring (crime, people or lights) under the water and relief; roads; official borders; the veil outside what a figure
covers; the one outline a figure covers; the route; names; places; the pin.

| Meaning                                                                      | Drawn as                                                                                |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| The spot, 500 m around it                                                    | ink, solid                                                                              |
| What the open figure covers: precinct, ward, municipality, metro or province | ochre, solid, on a white casing; one at a time                                          |
| The way there                                                                | navy, solid                                                                             |
| A distance that is only a straight line                                      | red, dashed                                                                             |
| Country, province, district                                                  | grey, solid, thinner each step                                                          |
| Kinds of place                                                               | six colours, on icons and on counts that hold one kind; mixed counts are white with ink |
| Recorded crime                                                               | red, five equal fifths, on screen, on paper and on the share card                       |
| People; night lights                                                         | blue-green ramp; orange ramp                                                            |

The base map is the drawn one or an aerial photo (the switch at the foot of the map, under the zoom; every control of the map is on its right, away from the panel). What the base map is made of is not a layer and is not listed. On the photo the sea and the land outside South Africa stay drawn, borders
are white, the veil is dark, and relief, buildings and roads go: the photo shows them. A colouring and the photo take turns, or the colours would
not match their key.

One key for every layer: title with unit and year, colour bar, end labels, "No figure" swatch, source.

## Paper

The printable summary is two A4 pages: 15 mm side margins, 9 pt text, 7,5 pt notes, 11 pt headings, 26 pt name, two columns of 86 mm. Page 1 is the
answer, page 2 the detail, in the site's own order of topics. The same row, table, map and words as the screen. Black and white printers lose nothing.
