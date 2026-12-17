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
