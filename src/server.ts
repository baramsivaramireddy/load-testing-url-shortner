import { randomInt } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { join, dirname, resolve } from 'node:path';
import express from 'express';
import type { Application, ErrorRequestHandler, RequestHandler } from 'express';
import sqlite3 = require('sqlite3');

const BASE62_CHARACTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const CODE_LENGTH = 7;
const MAX_CODE = BASE62_CHARACTERS.length ** CODE_LENGTH;
const MAX_REQUEST_BYTES = 1024 * 1024;
const INDEX_HTML = readFileSync(join(__dirname, '..', 'public', 'index.html'));

interface Link {
  id: number;
  long_url: string;
  code: string;
}

class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export class CodeGeneratorService {
  encode(number: number): string {
    let remainder = number;
    let code = '';

    do {
      code = BASE62_CHARACTERS[remainder % BASE62_CHARACTERS.length] + code;
      remainder = Math.floor(remainder / BASE62_CHARACTERS.length);
    } while (remainder > 0);

    return code.padStart(CODE_LENGTH, BASE62_CHARACTERS[0]);
  }

  generateCode(): string {
    return this.encode(randomInt(MAX_CODE));
  }
}

export class RepositoryService {
  constructor(private readonly database: sqlite3.Database) {}

  initialize(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.database.exec(
        `CREATE TABLE IF NOT EXISTS links (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          long_url TEXT NOT NULL,
          code TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );
        CREATE INDEX IF NOT EXISTS idx_links_code ON links(code);`,
        (error) => (error ? reject(error) : resolve())
      );
    });
  }

  saveLink(longUrl: string, code: string): Promise<Link> {
    return new Promise((resolve, reject) => {
      this.database.run(
        'INSERT INTO links (long_url, code) VALUES (?, ?)',
        [longUrl, code],
        function onInsert(error) {
          if (error) {
            reject(error);
            return;
          }
          resolve({ id: this.lastID, long_url: longUrl, code });
        }
      );
    });
  }

  findLink(code: string): Promise<Pick<Link, 'long_url' | 'code'> | undefined> {
    return new Promise((resolve, reject) => {
      this.database.get<Pick<Link, 'long_url' | 'code'>>(
        'SELECT long_url, code FROM links WHERE code = ?',
        [code],
        (error, row) => {
          if (error) {
            reject(error);
            return;
          }
          resolve(row);
        }
      );
    });
  }

  close(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.database.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function isValidLongUrl(longUrl: unknown): longUrl is string {
  if (typeof longUrl !== 'string' || longUrl.length === 0 || longUrl !== longUrl.trim()) {
    return false;
  }

  try {
    const url = new URL(longUrl);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function isCodeCollision(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === 'SQLITE_CONSTRAINT' &&
    error.message.includes('UNIQUE constraint failed: links.code')
  );
}

export class LinkService {
  constructor(
    private readonly repository: RepositoryService,
    private readonly codeGenerator: Pick<CodeGeneratorService, 'generateCode'> = new CodeGeneratorService()
  ) {}

  async createLink(longUrl: unknown): Promise<Link> {
    if (!isValidLongUrl(longUrl)) {
      throw new HttpError(400, 'A valid http or https long_url is required.');
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.repository.saveLink(longUrl, this.codeGenerator.generateCode());
      } catch (error) {
        if (!isCodeCollision(error)) {
          throw error;
        }
        if (attempt === 2) {
          throw new HttpError(409, 'Could not generate a unique short code.');
        }
      }
    }

    throw new Error('Code generation ended unexpectedly.');
  }

  getLongUrl(code: string): Promise<Pick<Link, 'long_url' | 'code'> | undefined> {
    return this.repository.findLink(code);
  }
}

export class LinkController {
  constructor(private readonly linkService: LinkService) {}

  createApp(): Application {
    const app = express();
    app.disable('x-powered-by');
    app.use(express.json({ limit: MAX_REQUEST_BYTES }));

    app.get('/', (_request, response) => {
      response.type('html').send(INDEX_HTML);
    });

    app.post('/api/links', (request, response, next) => {
      const body: unknown = request.body;
      const longUrl =
        typeof body === 'object' && body !== null && 'long_url' in body
          ? body.long_url
          : undefined;

      void this.linkService
        .createLink(longUrl)
        .then((link) => {
          const origin = `${request.protocol}://${request.get('host') || 'localhost'}`;
          response.status(201).json({ code: link.code, short_url: `${origin}/${link.code}` });
        })
        .catch(next);
    });

    const redirectToLongUrl: RequestHandler<{ code: string }> = (request, response, next) => {
      if (request.params.code === 'favicon.ico') {
        response.status(404).json({ error: 'Not found.' });
        return;
      }

      void this.linkService
        .getLongUrl(request.params.code)
        .then((link) => {
          if (!link) {
            response.status(404).json({ error: 'Short link not found.' });
            return;
          }
          response.redirect(302, link.long_url);
        })
        .catch(next);
    };
    app.get('/api/links/:code', redirectToLongUrl);
    app.get('/:code', redirectToLongUrl);

    app.use((_request, response) => {
      response.status(404).json({ error: 'Not found.' });
    });

    const handleError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
      if (response.headersSent) {
        next(error);
        return;
      }
      if (error instanceof HttpError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      if (isBodyParserError(error)) {
        const statusCode = error.type === 'entity.too.large' ? 413 : 400;
        const message =
          statusCode === 413 ? 'Request body is too large.' : 'Request body must be valid JSON.';
        response.status(statusCode).json({ error: message });
        return;
      }
      console.error('Request failed:', error);
      response.status(500).json({ error: 'An unexpected server error occurred.' });
    };
    app.use(handleError);

    return app;
  }
}

function isBodyParserError(error: unknown): error is Error & { type: string } {
  return (
    error instanceof Error &&
    'type' in error &&
    (error.type === 'entity.parse.failed' || error.type === 'entity.too.large')
  );
}

export function createAppServer(
  database: sqlite3.Database,
  codeGenerator: Pick<CodeGeneratorService, 'generateCode'> = new CodeGeneratorService()
): Application {
  const repository = new RepositoryService(database);
  const linkService = new LinkService(repository, codeGenerator);
  return new LinkController(linkService).createApp();
}

async function start(): Promise<void> {
  const port = Number(process.env.PORT || 3000);
  const databasePath = resolve(
    process.env.DATABASE_PATH || join(__dirname, '..', 'data', 'links.sqlite3')
  );
  mkdirSync(dirname(databasePath), { recursive: true });

  const repository = new RepositoryService(new sqlite3.Database(databasePath));
  await repository.initialize();

  const app = new LinkController(new LinkService(repository)).createApp();
  const server = app.listen(port, () => {
    console.log(`URL shortener listening on http://localhost:${port}`);
    console.log(`SQLite database: ${databasePath}`);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(() => {
        void repository.close().catch((error: unknown) => {
          console.error('Failed to close SQLite database:', error);
          process.exitCode = 1;
        });
      });
    });
  }
}

if (require.main === module) {
  start().catch((error: unknown) => {
    console.error('Failed to start URL shortener:', error);
    process.exitCode = 1;
  });
}
