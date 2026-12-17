# tosu-data-grabber

A lightweight browser overlay for collecting osu! gameplay judgements from tosu.

## Run it

1. Copy this repository folder into tosu's `static` directory, e.g. `static/tosu-data-grabber/`.
2. Start tosu and open the overlay manually in your browser:
   `http://127.0.0.1:24050/static/tosu-data-grabber/index.html`
3. Start a map. The overlay connects to `/websocket/v2` and `/websocket/v2/precise`.
4. Press **Copy events** to copy the JSON array to the clipboard.

If tosu runs on another host/port, open the page with `?tosu=127.0.0.1:PORT`.

## Event format

Each row is exported as JSON with:
- `type`: `100`, `50`, `miss`, or `sliderBreak`
- `offset`: hit error in milliseconds from tosu's precise websocket, or `null` if no new hit error was available
- `object`: 1-based hitobject index from the current .osu file
- `objectTime`: object's start time on the beatmap timeline
- `time`: tosu's current beatmap time when the counter change was observed
- `x`, `y`: object position when available

## Notes / limitations

tosu's standard v2 socket exposes cumulative judgement counters, not a discrete judgement event with its object ID. The precise socket exposes a `hitErrors` array. This overlay diffs the counters between websocket messages and consumes newly appended hit errors. Object association is therefore inferred from the order of counter changes and beatmap hitobjects; a frame containing multiple simultaneous counter increments can make exact judgement-to-object pairing ambiguous. Slider breaks are tracked from `play.hits.sliderBreaks`. A judgement offset is left null when a corresponding precise error is not observed; it is not fabricated from the websocket frame time.

The overlay is plain HTML/CSS/JS and has no build step.

## Continuous stream (CSV)

Besides the event log, every websocket packet (main `/websocket/v2` and precise `/websocket/v2/precise`) is recorded as one row. Press **Download stream (CSV)** to save it (cleared on a new map / **Clear**).

Columns:
- `w`: browser wall clock (`performance.now()`, ms); the same for both sockets, use it to align them
- `src`: `m` (main packet) or `p` (precise packet)
- `pt`: precise socket `currentTime`; `mt`: main socket `beatmap.time.live` (tosu ms; compare the two to calibrate clocks)
- `combo`, `maxCombo`, `h300`, `h100`, `h50`, `h0`, `sb`: play counters from the latest main packet
- `keys`: bitmask of pressed keys, `m1=1, m2=2, k1=4, k2=8`; `n_m1..n_k2`: cumulative press counters
- `hitErrs`: length of `hitErrorArray`
- `playing`: tosu state name

Cursor x/y is not exposed by tosu v2 sockets, so it is not recorded; the replay file has it.
