# Ticket reels

Short vertical (1080×1920) reels, 20–22 seconds each, for socials and the ticket-office screen.
Each one opens on the school crest and ends on Mamma Mia!

- `disco.html`: **Disco Ball Drop**. A mirror ball drops in and a glitter countdown runs from 10 to 1. Then the ball smashes and the pieces fly together into MAMMA MIA!
- `flapboard.html`: **Ticket Office Flip-Board**. A crest ticket leads into a split-flap departures board that counts down to Kalokairi. The board flips to MAMMA MIA! / NOW BOARDING. The ticket turns over, tears off its stub and shows the booking QR code.
- `gift.html`: **The perfect Christmas present**. The reel opens close on the crest printed on wrapping paper, then pulls back to a present under the tree. The tag turns over to "To: Mam, From: Me x". The bow comes off, the lid pops, and a Mamma Mia! ticket rises out of the box. It ends with "Give them a night to remember" and "Book before Christmas". Use `?to=Dad`, or any name, to change the tag.

Show details and the call to action are in `common.js` (`SHOW`, `CTA`). Add `?cta=sale` to the page address for "on sale 11am Tue 1 Dec", or `?cta=now` for "on sale now".

## Render

Needs Node with Playwright, ffmpeg, and Python with numpy and scipy.

```bash
cd tools/reels && mkdir -p out
python3 music-disco.py out/disco.wav
node render.cjs disco.html out/disco-on-sale-now.mp4 now out/disco.wav

# the flip-board sound effects follow the page's own flap timings
node render.cjs flapboard.html out/probe.mp4 now "" 0 0.04
python3 mix-flapboard.py out/probe.sfx.json ../../audio/aegean-breeze.mp3 out/fb-raw.wav
ffmpeg -i out/fb-raw.wav -af loudnorm=I=-14:TP=-1.5 -ar 44100 out/flapboard.wav
node render.cjs flapboard.html out/flipboard-on-sale-now.mp4 now out/flapboard.wav
```

```bash
python3 music-gift.py out/gift-raw.wav
ffmpeg -i out/gift-raw.wav -af loudnorm=I=-14:TP=-1.5 -ar 44100 out/gift.wav
node render.cjs gift.html out/christmas-gift-to-mam.mp4 "sale&to=Mam" out/gift.wav
```

To preview single frames, run `node still.cjs disco.html /tmp 4.5 14.2 19`.

All the music and sound is original. The disco track is synthesised in `music-disco.py` and the Christmas track in `music-gift.py`. The flip-board uses the site's own `aegean-breeze.mp3` with synthesised flaps and chimes.
