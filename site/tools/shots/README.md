# The website's app photos

These take the photos from the real app (the Flutter web build at `game-night-web-test.vercel.app`) with sample players in a database on your own machine. Nothing reaches the live game, and no real player is ever in a photo.

**On GitHub, with nothing to install:** push a branch called `site-shots/<anything>` whose commit message says `shots: all`, or names some,
`shots: ludo carrom`. `.github/workflows/site-shots.yml` adds the photos to that branch, and pictures of every page before and after in
`site/review/`. Take that folder out before you merge.

**On your own machine:**

```
export WORK=/tmp/site-shots
bash site/tools/shots/stack.sh                  # once: the database, every migration, eight sample players
node site/tools/shots/shots.cjs                 # every photo, or name some: shots.cjs ludo carrom
node site/build.mjs
docker rm -f gndb gnauth gnrest gnrt            # when done, and stop gateway.cjs and front.cjs
```

Needs Docker, Playwright and ffmpeg. Run `seed.cjs` again for a fresh start: a photo of a game leaves its result behind.
Look at each new photo before you commit it: one taken while a screen was still loading has to be taken again.
