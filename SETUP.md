# Running Husky Wall

## First run

1. Install [Node.js 24](https://nodejs.org/en/download) with npm.
2. Download the repository from **Code → Download ZIP** and extract it, or clone it with Git.
3. Open a terminal in the folder containing `package.json`. Run `npm ci` and then `npm run dev`.
4. Visit [http://127.0.0.1:3000/](http://127.0.0.1:3000/). To use another port on macOS or Linux, run `PORT=3001 npm run dev`.

The server listens on your computer only. Sign-in codes and team invitations appear in the terminal. No email service, cloud account, or API keys are required.

## Try two players

Sign in with `student@example.test`. Use a private browser window to sign in with `friend@example.test`. Pick the same wall in both windows, draw an outline in one, and add to it in the other. Open **Team** to invite the second player and try sharing Ink.

For the local admin view, sign in as `owner@example.test`. These addresses and codes work only in your local copy.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build the page and start the local server. |
| `npm test` | Run the Node test suite. |
| `npm run build` | Build the local page without starting the server. |
| `npm start` | Serve the last local build. |

Stop the server with **Ctrl+C**. Restart after editing server or page code. The hidden `.husky-wall/` folder holds the built page and a local SQLite database with your test accounts, posts, and uploads. Git ignores it. To start fresh, stop the server and move that folder aside.

## Project structure

- [app](app) contains the React page and the hosted API entry point.
- [public](public) contains the wall editor, campus map, glass Ink Tank, and design studies.
- [lib/wall](lib/wall) handles posts, Ink, accounts, comments, and teams.
- [drizzle](drizzle) contains the database migrations, applied automatically at startup.
- [scripts](scripts) contains the local server, SQLite adapter, and optional bottle mesh generator.
- [tests](tests) covers the editor, API, Ink rules, and interactions.

The live site uses Cloudflare D1 and R2. This classroom copy runs the same wall UI and API with local storage and a terminal inbox. Keep this development server on your own computer. Production credentials, hosting configuration, and live account data are excluded.

## Credits

Husky Wall is a student project. The campus geometry comes from [Definition & Data of Play](https://zixiuzhong.com/tools-and-time/#where). The [Northeastern monogram](https://brand.northeastern.edu/logos/monogram/) belongs to Northeastern University. The [font licenses](public/fonts) and [PDF.js license](public/pdfjs/LICENSE) accompany the bundled assets.
