# The website's app photos

These take the photos from the real app (the Flutter web build at `game-night-web-test.vercel.app`) with sample players in a database on your own machine. Nothing reaches the live game, and no real player is ever in a photo.

```
export WORK=/tmp/site-shots
bash site/tools/shots/stack.sh                  # once: the database, every migration, eight sample players
node site/tools/shots/shots.cjs                 # every photo, or name some: shots.cjs ludo carrom
node site/build.mjs
docker rm -f gndb gnauth gnrest gnrt            # when done, and stop gateway.cjs and front.cjs
```

Needs Docker, Playwright and ffmpeg. Run `seed.cjs` again for a fresh start: a photo of a game leaves its result behind.
Look at each new photo before you commit it: one taken while a screen was still loading has to be taken again.
