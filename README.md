# Carom

Carom is a neon top-down paddle duel for the browser. Two players ricochet a ball through fixed mid-field obstacles, with paddle movement adding spin that bends the ball's path.

## Install

```bash
npm ci
```

## Development

```bash
npm run dev
```

Open the local URL Vite prints.

## Production Build

```bash
npm run build
```

The static site is written to `dist/` and can be served from any static file server.

## Controls

- Menus: `Up`/`Down` or `W`/`S` to move, `Enter` or `Space` to select, `Esc` to go back.
- Solo: player one uses `W`/`S` or `Up`/`Down`; the AI controls player two.
- Versus: player one uses `W`/`S`; player two uses `Up`/`Down`.
- Match: `P` or `Esc` pauses.
