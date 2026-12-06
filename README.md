# URL Shortener

A small TypeScript and Express URL shortener backed by SQLite3, with a plain HTML and Tailwind CSS interface. This is the Phase 1 application described in [phase-1.md](./phase-1.md).

## Requirements

- Node.js 20.17 or newer
- npm

## Run locally

```powershell
npm install
npm run build
npm start
```

Open [http://localhost:3000](http://localhost:3000). By default, SQLite stores data in `data/links.sqlite3`.

Configuration:

- `PORT` sets the HTTP port (default `3000`).
- `DATABASE_PATH` sets the SQLite database file path (default `data/links.sqlite3`).

## API

Create a link:

```http
POST /api/links
Content-Type: application/json

{"long_url":"https://example.com"}
```

On success, the API responds with `201 Created` and a JSON object containing `code` and `short_url`. The short link redirects with `302 Found`. Both `GET /{code}` and `GET /api/links/{code}` are supported; unknown codes return `404 Not Found`.

Codes are generated using a cryptographically secure random number encoded as seven Base62 characters. SQLite enforces code uniqueness, and collisions are retried up to three times.

## Tests

```powershell
npm test
```

## Project roadmap

1. **Phase 1 — Build the application.**
2. **Phase 2 — Deploy the application and add observability.**
3. **Phase 3 — Establish a baseline with a load test at 1 request per second (RPS).**
4. **Phase 4 — Load test at 100 RPS.**
5. **Phase 5 — Test at 1,000 RPS and increase the load until the system reaches its limits.**
6. **Phase 6 — Investigate bottlenecks, redesign, and rebuild the system.**
7. **Phase 7 — Repeat Phases 5–7: increase the load until the system reaches its limits, address bottlenecks, and test the redesigned system again.**
 