# SingSong

A private family game: hear the first half second of an Israeli hit and guess it. Every wrong guess or skip plays a longer clip (0.5, 1, 3, 6, 10, 20 seconds). A first-try hit is worth 6 points, the last try 1.

Play: https://adhdudi.github.io/singsong/

## Editing the song list

Edit [`data/seeds.txt`](data/seeds.txt) right here on GitHub (the pencil icon), then commit. The site rebuilds by itself in about 10 minutes.

- `@ singer | English spelling | 12` takes that singer's 12 most popular songs.
- `+ title` always includes a song, `- title` removes one.

After each rebuild, [`data/report.md`](data/report.md) lists singers with fewer songs than asked and songs that could not be found.

## How it works

- Plain HTML, CSS and JavaScript. No build step.
- A GitHub Action (`.github/workflows/site.yml`) checks every song against Apple's iTunes Search API (Israel store), writes `songs.json`, and publishes the site to GitHub Pages. It also refreshes once a month.
- Audio is Apple's 30-second preview, streamed straight from Apple. Scores and play order are saved in the browser.
