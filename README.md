# Husky Wall

**[Play at huskywall.top](https://huskywall.top/)** · ARTG 3400 · Northeastern University

A shared graffiti wall for campus. Draw, type, or upload an image or PDF. Your post stays on the wall, even when someone paints over it.

| Place a message | Draw on the wall |
| --- | --- |
| ![Placing a text box by clicking on the wall](docs/first-click.gif) | ![Drawing directly on the campus wall](docs/draw.gif) |

## How it works

- Start on the Main Board or pick one of 15 building boards from the map.
- Your Ink Tank refills daily. Posting on the Main Board costs twice as much.
- Up to five people can share a tank. Anyone on the team can spend the Ink.

I got the idea from [Reddit’s r/place](https://www.youtube.com/watch?v=gO1UB2EPrY8). During playtesting, one person drew a Santa hat. Other students added snowflakes, Christmas trees, and presents.

## Run locally

Use Node.js 24 and npm. From the project folder, run

```sh
npm ci
npm run dev
```

Open [127.0.0.1:3000](http://127.0.0.1:3000/). Try `student@example.test` and enter the code printed in your terminal. This copy starts with empty walls, stores data on your computer, and sends no email.

See [Setup and project structure](SETUP.md) for testing, team play, and asset credits.
